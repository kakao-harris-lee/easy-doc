/**
 * E13 — 문서 등록 → worker 변환 → 검수 저장 → 피드백 제출 → 내보내기 수직 흐름.
 *
 * Kotlin `ConversionWorkerFlowTest` 가 DB·워커 상태 전이를 고정하고, React 단위
 * 테스트가 폴링·에디터·다운로드 UI를 고정한다. 여기서는 **실 브라우저·실 API·실
 * PostgreSQL·실 worker** 를 한 줄로 잇는다 — Sprint K1 완료 정의의 마지막 항목이다.
 *
 * worker 가 fake LLM(`LocalLlmProvider`) 으로 돌아가야 한다. Compose CI 는
 * `EASYDOC_LLM_PROVIDER=fake` 로 스택을 띄우고, `run-local.sh` 는 worker 를 같은
 * 설정으로 기동한다.
 */

import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'

import { ROUTES } from './contract'
import { API_BASE_URL, api, newAccount, signUpAndLand, verifyEmail } from './support/app'
import { NetworkLog, signature } from './support/network'

/** fake LLM 이 돌려주는 고정 문장 — `LocalLlmProvider.CLEAN_REPLY`. */
const FAKE_EASY_TEXT = '오늘 서류를 내세요.'

/** 붙여넣기 원문. 짧게 — E13 흐름에는 이 정도면 충분하다. */
const SOURCE_TEXT = '국민건강보험료를 납부하려면 가까운 지사를 방문하세요.'

/** 검수 저장 후 내려받기에 실릴 수정본. */
const REVIEWED_TEXT = 'E2E 검수본입니다. 가까운 지사에 방문하세요.'

/** 피드백 값. 자유 의견에는 문서 본문을 옮기지 않는다(폼 안내와 같은 규칙). */
const FEEDBACK_MINUTES = '25'
const FEEDBACK_COMMENT = 'E2E 확인용 의견입니다.'

type ConversionStatus = 'pending' | 'processing' | 'done' | 'failed'

interface DocumentCreatedBody {
  document_id: string
  conversion_id: string
  status: ConversionStatus
}

interface ConversionBody {
  id: string
  status: ConversionStatus
  easy_text: string | null
  edited_text: string | null
}

/** GET /conversions/{id} 응답에서 status 를 모은다 — worker 상태 전이 관측용. */
function trackConversionStatuses(page: import('@playwright/test').Page) {
  const statuses: ConversionStatus[] = []
  page.on('response', (response) => {
    const url = response.url()
    if (response.request().method() !== ROUTES.conversionRead.method) {
      return
    }
    const path = url.startsWith(API_BASE_URL) ? url.slice(API_BASE_URL.length) : url
    if (!/^\/conversions\/[^/?]+$/.test(path)) {
      return
    }
    void response
      .json()
      .then((body) => {
        const status = (body as ConversionBody).status
        if (statuses.at(-1) !== status) {
          statuses.push(status)
        }
      })
      .catch(() => {
        // 페이지가 닫히는 중이면 본문을 못 읽을 수 있다 — 관측 실패를 통과로 바꾸지 않는다.
      })
  })
  return statuses
}

/**
 * 첫 변환 조회 응답의 `status`만 `processing`으로 바꿔 진행 화면을 결정적으로 붙잡는다.
 *
 * fake worker는 첫 폴링보다 먼저 끝날 수 있어, 그대로 두면 진행 화면(선택 레벨 배지가
 * 이어지는지를 재는 자리)이 16ms짜리 창이 될 수 있다. `a11y.spec.ts`의
 * `forceFirstConversionReadToProcessing`과 같은 트릭이다 — 강제는 첫 응답 하나뿐이고,
 * 두 번째 조회부터는 실제 상태를 그대로 통과시켜 검수 전환이 밀리지 않는다.
 */
async function forceFirstConversionReadToProcessing(page: Page): Promise<void> {
  let forced = false
  await page.route(/\/conversions\/[^/?]+$/, async (route) => {
    if (forced) {
      await route.continue()
      return
    }
    try {
      const response = await route.fetch()
      if (!response.ok()) {
        await route.fulfill({ response })
        return
      }
      const body = await response.json()
      await route.fulfill({ response, json: { ...body, status: 'processing' } })
      forced = true
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : String(caught)
      if (!/disposed|aborted/i.test(message)) {
        throw caught
      }
      await route.abort().catch(() => {})
    }
  })
}

test.describe('변환 수직 흐름', () => {
  test('E13 붙여넣기 등록 → worker 완료 → 검수 저장 → 피드백 제출 → txt 내려받기', async ({
    page,
  }) => {
    test.setTimeout(120_000)

    const log = new NetworkLog(page, API_BASE_URL)
    const observedStatuses = trackConversionStatuses(page)
    const account = newAccount()
    await signUpAndLand(page, account)
    // 이메일/비밀번호 계정은 인증을 마쳐야 문서 등록(`POST /documents`)이 열린다(계약 2.9.0).
    await verifyEmail(page, account)

    await page.getByLabel('문서 제목').fill('E2E 건강보험료 안내')
    await page.getByLabel('바꿀 글').fill(SOURCE_TEXT)
    // 비기본 레벨을 골라 선택 → 진행 → 결과까지 같은 레벨이 이어지는지 함께 잰다.
    await page.getByRole('radio', { name: '레벨 1 중등' }).check()
    // fake worker가 첫 폴링 전에 끝날 수 있어, 첫 조회 응답의 status만 processing으로
    // 고정해 진행 화면을 결정적으로 잡는다(위 forceFirstConversionReadToProcessing 참고).
    await forceFirstConversionReadToProcessing(page)

    const [createdResponse] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url() === api(ROUTES.documentCreate.path) &&
          response.request().method() === ROUTES.documentCreate.method,
      ),
      // 대표 버튼은 AI가 아니라 결과와 작업을 말한다(DESIGN.md §6.2) — `쉬운 글로 바꾸기`에서
      // 바뀐 문구다. 이 화면의 제출 버튼은 하나뿐이라 `exact`로 좁혀 둔다.
      page.getByRole('button', { name: '쉬운 글로 바꾸기', exact: true }).click(),
    ])
    expect(createdResponse.status()).toBe(ROUTES.documentCreate.accepted)

    const created = (await createdResponse.json()) as DocumentCreatedBody
    expect(created.status).toBe('pending')
    expect(created.conversion_id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    )

    const conversionPath = `/conversions/${created.conversion_id}`
    expect(new URL(page.url()).pathname).toBe(conversionPath)

    // 진행 화면에서 선택한 레벨이 그대로 보인다 — 입력 화면에서 사라지지 않는다.
    await expect(page.getByRole('heading', { name: '쉬운 글로 바꾸는 중' })).toBeVisible()
    await expect(page.getByText('변환 레벨 · 레벨 1 · 중등')).toBeVisible()

    // worker 가 fake LLM 으로 끝낼 때까지 기다린다 — 폴링 UI 가 검수 화면으로 바뀐다.
    await expect(page.getByRole('heading', { name: '쉬운 글 확인' })).toBeVisible({
      timeout: 90_000,
    })
    // 결과 머리의 요약 행에도 같은 레벨이 남는다.
    await expect(page.getByText('변환 레벨 · 레벨 1 · 중등')).toBeVisible()

    // segment_map이 있으면 문단별 편집기, 없으면 단일 편집기가 열린다. E13의 책임은
    // 등록부터 내보내기까지의 수직 흐름이므로 두 정상 표시 방식에서 같은 결과 입력을
    // 이어서 사용한다. 문단 대응 자체는 Kotlin 계약 테스트와 React 단위 테스트가 잰다.
    const editor = page.getByLabel(/^(쉬운 글 단위 1, .+|쉬운 글 결과 \(고칠 수 있습니다\))$/)
    await expect(editor).toHaveValue(FAKE_EASY_TEXT)
    await expect(page.getByLabel(/^(원본 1번째 문단|원본 \(읽기 전용\))$/)).toHaveValue(SOURCE_TEXT)
    await expect(page.getByRole('note')).toHaveText(/AI가 만든 초안입니다/)

    // 폴링이 관측한 상태는 `pending → processing → done` 순서를 거슬러 가지 않아야 한다.
    // 「pending 을 반드시 봤다」는 단언은 두지 않는다 — fake worker 가 첫 폴링보다 먼저 끝나면
    // 관측 배열이 `['done']` 하나뿐이어도 정상이고, 그 경우가 CI 에서 실제로 두 번 났다
    // 검증 대상은 순서와 실패 부재이지 중간 상태의 목격이 아니다.
    const statusOrder = ['pending', 'processing', 'done']
    const ranks = observedStatuses.map((status) => statusOrder.indexOf(status))
    expect(observedStatuses.at(-1)).toBe('done')
    expect(ranks.every((rank) => rank >= 0)).toBe(true) // 'failed' 포함 알 수 없는 상태 없음
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b))

    // 검수 지원은 결과 화면을 연 것만으로 실행하지 않는다. 사용자가 패널을 펼친
    // 첫 순간 현재 content_revision으로 분석하고, 고정한 다섯 관계를 모두 보여 준다.
    const reviewSupportPath = `${conversionPath}/review-support`
    const [analysisResponse] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url() === api(reviewSupportPath) &&
          response.request().method() === ROUTES.reviewSupportAnalyze.method,
      ),
      page.getByRole('button', { name: /검수할 내용/ }).click(),
    ])
    expect(analysisResponse.status()).toBe(ROUTES.reviewSupportAnalyze.ok)
    await expect(page.getByText('대상 확인', { exact: true })).toBeVisible()
    await expect(page.getByText('모두·하나 확인', { exact: true })).toBeVisible()
    await expect(page.getByText('예외 확인', { exact: true })).toBeVisible()
    await expect(page.getByText('기한·행동 확인', { exact: true })).toBeVisible()
    await expect(page.getByText('금액·적용 대상 확인', { exact: true })).toBeVisible()
    await expect(page.getByText(/모든 의미가 보존됐다는 뜻은 아닙니다/)).toBeVisible()

    // 첫 항목을 확인하면 assessment/content/review revision을 포함한 CAS 요청으로 저장된다.
    const itemUpdatePattern = new RegExp(
      `${reviewSupportPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/items/[^/?]+$`,
    )
    const [itemResponse] = await Promise.all([
      page.waitForResponse(
        (response) =>
          itemUpdatePattern.test(response.url()) &&
          response.request().method() === ROUTES.reviewSupportItemUpdate.method,
      ),
      page.getByRole('button', { name: '확인했어요', exact: true }).first().click(),
    ])
    expect(itemResponse.status()).toBe(ROUTES.reviewSupportItemUpdate.ok)
    await expect(page.getByText('검수 표시를 저장했습니다.')).toBeVisible()

    await editor.fill(REVIEWED_TEXT)

    const [savedResponse] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url() === api(conversionPath) &&
          response.request().method() === ROUTES.conversionReview.method,
      ),
      page.getByRole('button', { name: '검수 내용 저장', exact: true }).click(),
    ])
    expect(savedResponse.status()).toBe(ROUTES.conversionReview.ok)
    await expect(page.getByText('검수 내용을 저장했습니다.')).toBeVisible()

    // 본문 revision이 바뀌면 앞서 확인한 항목은 그대로 유효한 것으로 보이지 않아야 한다.
    await expect(
      page.getByText('본문이 바뀌었습니다. 확인할 내용을 다시 불러와 주세요.'),
    ).toBeVisible()
    const [reanalyzeResponse] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url() === api(reviewSupportPath) &&
          response.request().method() === ROUTES.reviewSupportAnalyze.method,
      ),
      page.getByRole('button', { name: '다시 분석', exact: true }).click(),
    ])
    expect(reanalyzeResponse.status()).toBe(ROUTES.reviewSupportAnalyze.ok)
    await expect(
      page.getByText('본문이 바뀌었습니다. 확인할 내용을 다시 불러와 주세요.'),
    ).not.toBeVisible()

    // 검수 기록은 기존 변환·검수 흐름 위에 얹힌다. 기능 플래그를 켠 E2E 실행에서만
    // 수정 기록을 펼쳐 서버 cursor 목록, 본문 revision 불일치, TXT 내려받기를 함께 잰다.
    if (process.env.EASYDOC_REVIEW_HISTORY_ENABLED === 'true') {
      const historyPath = `${conversionPath}/review-history`
      const [historyResponse] = await Promise.all([
        page.waitForResponse(
          (response) =>
            response.url() === api(`${historyPath}?limit=20`) &&
            response.request().method() === 'GET',
        ),
        page.getByRole('button', { name: '수정 기록 보기', exact: true }).click(),
      ])
      expect(historyResponse.status()).toBe(200)
      await expect(page.getByText('검수 항목 확인', { exact: true })).toBeVisible()
      await expect(page.getByText('현재 본문과 다름', { exact: true }).first()).toBeVisible()
      await expect(page.getByText('확인한 사람:').first()).toBeVisible()

      const historyExportPath = `${historyPath}/export`
      const historyDownloadPromise = page.waitForEvent('download')
      const [historyExportResponse, historyDownload] = await Promise.all([
        page.waitForResponse(
          (response) =>
            response.url() === api(historyExportPath) && response.request().method() === 'GET',
        ),
        historyDownloadPromise,
        page
          .getByRole('region', { name: '검수 기록', exact: true })
          .getByRole('button', { name: 'TXT로 내려받기', exact: true })
          .click(),
      ])
      expect(historyExportResponse.status()).toBe(200)
      expect(historyDownload.suggestedFilename()).toBe('review-history.txt')
      expect(await historyDownload.path()).not.toBeNull()
      await page.getByRole('button', { name: '수정 기록 접기', exact: true }).click()
    }

    // 검수를 마친 자리에서 피드백을 남긴다 — 백엔드는 done 이 아닌 변환에
    // 대해 409 로 막으므로, 이 단계는 검수 저장 뒤에 와야 한다.
    await page.getByRole('button', { name: '의견 보내기 (선택)', exact: true }).click()
    await page.getByLabel('조금 고쳐서 쓰겠다').check()
    await page.getByLabel('4점').check()
    await page.getByLabel('이번 건 소요 시간(분)').fill(FEEDBACK_MINUTES)
    await page.getByLabel('의견 (선택)').fill(FEEDBACK_COMMENT)

    const feedbackPath = `${conversionPath}/feedback`
    const [feedbackResponse] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url() === api(feedbackPath) &&
          response.request().method() === ROUTES.conversionFeedback.method,
      ),
      page.getByRole('button', { name: '의견 보내기', exact: true }).click(),
    ])
    expect(feedbackResponse.status()).toBe(ROUTES.conversionFeedback.ok)
    await expect(page.getByText('의견을 보냈습니다. 감사합니다.')).toBeVisible()

    const exportPath = `${conversionPath}/export?format=txt`
    const downloadPromise = page.waitForEvent('download')
    const [exportResponse, download] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url() === api(exportPath) &&
          response.request().method() === ROUTES.conversionExport.method,
      ),
      downloadPromise,
      // §6.5 «한 번의 명확한 행동» — 저장하지 않은 수정이 있으면 이 버튼이 저장까지
      // 한다. 여기서는 바로 위에서 이미 저장했으므로 한 걸음짜리 이름이다.
      page.getByRole('button', { name: 'TXT로 내려받기', exact: true }).click(),
    ])
    expect(exportResponse.status()).toBe(ROUTES.conversionExport.ok)

    // §6.5 — 내려받은 파일명은 원본 제목에 `-쉬운글` 이 붙어 원본 파일과 구분된다. 서버가
    // `Content-Disposition` 의 `filename*` 으로 주고, 화면은 그것을 그대로 anchor 의
    // 내려받기 이름으로 쓴다 — 그 두 걸음이 실제로 이어지는지는 여기서만 잴 수 있다.
    expect(download.suggestedFilename()).toBe('E2E 건강보험료 안내-쉬운글.txt')

    const savedPath = await download.path()
    expect(savedPath).not.toBeNull()
    const fileText = await readFile(savedPath as string, 'utf8')
    expect(fileText).toContain(REVIEWED_TEXT)

    await expect(page.getByText('TXT 파일을 내려받았습니다.')).toBeVisible()

    const calls = await log.apiCalls()
    const callSignatures = calls.map(signature)
    expect(callSignatures).toContain(
      `${ROUTES.documentCreate.method} ${ROUTES.documentCreate.path} ${ROUTES.documentCreate.accepted}`,
    )
    expect(
      callSignatures.filter(
        (entry) =>
          entry === `${ROUTES.conversionRead.method} ${conversionPath} ${ROUTES.conversionRead.ok}`,
      ).length,
    ).toBeGreaterThan(0)
    expect(callSignatures).toContain(
      `${ROUTES.conversionReview.method} ${conversionPath} ${ROUTES.conversionReview.ok}`,
    )
    expect(callSignatures).toContain(
      `${ROUTES.reviewSupportAnalyze.method} ${reviewSupportPath} ${ROUTES.reviewSupportAnalyze.ok}`,
    )
    expect(
      calls.some(
        (call) =>
          itemUpdatePattern.test(call.path) &&
          call.method === ROUTES.reviewSupportItemUpdate.method &&
          call.status === ROUTES.reviewSupportItemUpdate.ok,
      ),
    ).toBe(true)
    expect(callSignatures).toContain(
      `${ROUTES.conversionFeedback.method} ${feedbackPath} ${ROUTES.conversionFeedback.ok}`,
    )
    expect(callSignatures).toContain(
      `${ROUTES.conversionExport.method} ${exportPath} ${ROUTES.conversionExport.ok}`,
    )
  })
})
