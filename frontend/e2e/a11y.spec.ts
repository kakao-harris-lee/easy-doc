/**
 * E14–E18 — 화면을 관통하는 접근성 검증 (DESIGN.md §10·§11·§12·§14).
 *
 * 여기서 재는 것은 **브라우저가 있어야만 잴 수 있는 것들**이다: 실제 탭 순서, 실제
 * 레이아웃 폭, 실제 요소 크기, 실제 계산된 CSS. 랜드마크·라벨 연결·중복 낭독처럼
 * DOM 만으로 판정되는 것은 `src/a11y.test.tsx` 가 훨씬 싸게 재므로 여기서 되풀이하지
 * 않는다.
 *
 * 자동 검사 도구(axe 등)를 들이지 않는다 — 새 의존성이고, §11 이 요구하는 항목은
 * 대부분 그런 도구가 «판정 불가»로 흘려보내는 것들(탭 경로가 실제로 끝까지 닿는가,
 * 같은 문장이 두 번 낭독되지 않는가)이다.
 *
 * 이 스위트의 다른 파일과 같은 규약을 지킨다: 스텁·목·MSW 를 쓰지 않고 실 브라우저 ↔
 * 실 Kotlin API ↔ 실 PostgreSQL ↔ 실 worker 를 상대한다.
 */

import { expect, test, type Page } from '@playwright/test'

import {
  newAccount,
  scrollThroughReveals,
  signUpAndLand,
  verifyEmail,
  workspaceSelect,
} from './support/app'

/** 모바일 최소 폭(DESIGN.md §14). `body { min-width: 320px }` 와 같은 값이다. */
const MOBILE = { width: 320, height: 800 } as const

/** §10 이 정한 터치 대상 최소 크기. */
const TOUCH_TARGET_PX = 44

/** §11 이 요구하는 포커스 링 두께. */
const FOCUS_RING_PX = 3

const SOURCE_TEXT = '국민건강보험료를 납부하려면 가까운 지사를 방문하세요.'
const REVIEWED_TEXT = '키보드로만 고친 검수본입니다.'

/**
 * 지금 초점을 가진 요소를 사람이 읽을 수 있게 적은 것.
 *
 * 이름 계산을 브라우저 안에서 직접 한다 — Playwright 의 로케이터를 쓰면 «찾아서 누르는»
 * 것이 되어 키보드 경로를 재는 의미가 사라진다. 여기서 필요한 것은 «Tab 을 눌렀더니
 * 무엇에 닿았는가»이지 «무엇을 찾을 수 있는가»가 아니다.
 */
async function focusedStop(page: Page): Promise<string> {
  return page.evaluate(() => {
    const element = document.activeElement as HTMLElement | null
    if (element === null || element === document.body) {
      return 'body'
    }
    const labelledBy = element.getAttribute('aria-labelledby')
    const fromLabelledBy =
      labelledBy === null
        ? ''
        : labelledBy
            .split(/\s+/)
            .map((id) => document.getElementById(id)?.textContent ?? '')
            .join(' ')
            .trim()
    const label =
      element.id === ''
        ? null
        : document.querySelector<HTMLElement>(`label[for="${CSS.escape(element.id)}"]`)
    const name = (
      fromLabelledBy ||
      element.getAttribute('aria-label') ||
      label?.textContent ||
      element.closest('label')?.textContent ||
      element.textContent ||
      ''
    )
      .replace(/\s+/g, ' ')
      .trim()
    return `${element.tagName.toLowerCase()}:${name}`
  })
}

/**
 * 이름이 `name` 에 걸리는 곳에 닿을 때까지 Tab 만 누른다. 문자열이면 부분 일치, 정규식이면
 * `test()`로 판정한다 — 결과 패널이 단위 목록(`SegmentedResultEditor`)인지 단일 편집기인지에
 * 따라 이름이 둘로 갈리는 경우(E14) 하나의 패턴으로 함께 받기 위해서다.
 *
 * 못 찾으면 지나온 정거장을 전부 적어 던진다 — «키보드로 닿지 않는다»는 실패는 어디까지
 * 갔다가 어디서 끊겼는지를 알려주지 않으면 고칠 수가 없다.
 */
async function tabTo(page: Page, name: string | RegExp, limit = 60): Promise<void> {
  const visited: string[] = []
  for (let step = 0; step < limit; step += 1) {
    await page.keyboard.press('Tab')
    const stop = await focusedStop(page)
    visited.push(stop)
    const matched = typeof name === 'string' ? stop.includes(name) : name.test(stop)
    if (matched) {
      return
    }
  }
  throw new Error(
    `Tab ${limit}번 안에 ‘${name}’ 에 닿지 못했다.\n지나온 정거장:\n  ${visited.join('\n  ')}`,
  )
}

/**
 * Tab 이동이 실제로 밟는 초점 가능 요소 선택자 — `TermLookupPopover.tsx`의
 * `FOCUSABLE_SELECTOR`와 같은 정의다(포커스 가둠·탭 예산 모두 같은 집합을 봐야 한다).
 */
const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ')

/**
 * 지금 초점 위치에서, 이름이 `patternSource`(정규식 소스)에 걸리는 다음 초점 가능 요소까지
 * 몇 번 Tab 해야 하는지 DOM에서 직접 센다.
 *
 * 예전에는 고정 상한(60)을 썼다. 결과 패널이 단위 목록으로 바뀐 뒤(#30) 원본 패널도 문단마다
 * 읽기 전용 단위(최대 `MAX_SEGMENTED_UNITS`=200개)를 두므로, 문서가 길어지면 고정 상한이
 * «실패해야 할 것도 통과시키거나, 통과해야 할 것도 실패시키는» 값이 된다. 대신 지금 DOM에
 * 실제로 있는 초점 가능 요소 수에서 예산을 뽑아 쓴다 — 원본 패널이 읽기 전용 단위를
 * Tab 순서에서 빼도록 고쳤으므로(§ 아래 결정) 이 저장소에서는 이미 작은 값이 나오지만, 그
 * 고침이 없었어도 이 예산은 문단 수를 따라갔을 것이다.
 *
 * 못 찾으면(패턴이 잘못됐거나 화면이 안 그려졌으면) 남은 초점 가능 요소 수 그대로 돌려줘
 * `tabTo`가 있는 그대로 실패하고 지나온 정거장을 보여주게 한다 — 무한정 큰 값으로 실패를
 * 감추지 않는다.
 */
async function tabBudgetTo(page: Page, patternSource: string): Promise<number> {
  return page.evaluate(
    ({ selector, patternSource: source }) => {
      function accessibleName(element: Element): string {
        const el = element as HTMLElement
        const labelledBy = el.getAttribute('aria-labelledby')
        const fromLabelledBy =
          labelledBy === null
            ? ''
            : labelledBy
                .split(/\s+/)
                .map((id) => document.getElementById(id)?.textContent ?? '')
                .join(' ')
                .trim()
        const label =
          el.id === ''
            ? null
            : document.querySelector<HTMLElement>(`label[for="${CSS.escape(el.id)}"]`)
        return (
          fromLabelledBy ||
          el.getAttribute('aria-label') ||
          label?.textContent ||
          el.closest('label')?.textContent ||
          el.textContent ||
          ''
        )
          .replace(/\s+/g, ' ')
          .trim()
      }
      const pattern = new RegExp(source)
      const all = Array.from(document.querySelectorAll<HTMLElement>(selector))
      const currentIndex = all.indexOf(document.activeElement as HTMLElement)
      // activeElement가 이 선택자에 없으면(예: tabIndex=-1로 초점을 받은 제목) 문서
      // 맨 앞부터 센다 — 과대평가만 낳으므로 예산이 부족해질 일은 없다.
      const from = currentIndex === -1 ? 0 : currentIndex + 1
      for (let index = from; index < all.length; index += 1) {
        const element = all[index]
        if (element !== undefined && pattern.test(accessibleName(element))) {
          return index - from + 1
        }
      }
      return all.length - from + 1
    },
    { selector: FOCUSABLE_SELECTOR, patternSource },
  )
}

/**
 * 탭 순서를 문서 맨 앞에서 다시 밟는다.
 *
 * `blur()` 만으로는 부족하다 — 크롬은 «다음 Tab 이 출발할 지점»을 초점과 별개로 들고
 * 있어서, 초점만 떼면 Tab 은 방금 있던 자리에서 이어진다. `<body>` 에 초점을 줘야 그
 * 출발점까지 문서 맨 앞으로 돌아온다. 준 tabindex 는 곧바로 걷어낸다 — 남겨 두면
 * 이 도우미가 재려던 탭 순서에 body 자신이 끼어든다.
 */
async function restartTabbing(page: Page): Promise<void> {
  await page.evaluate(() => {
    document.body.setAttribute('tabindex', '-1')
    document.body.focus()
    document.body.removeAttribute('tabindex')
    window.scrollTo(0, 0)
  })
}

/** 문서가 가로로 넘치는지. 넘친다면 어느 요소가 범인인지까지 같이 가져온다. */
async function horizontalOverflow(page: Page) {
  return page.evaluate(() => {
    const root = document.documentElement
    const culprits: string[] = []
    if (root.scrollWidth > root.clientWidth) {
      for (const element of document.querySelectorAll<HTMLElement>('body *')) {
        const rect = element.getBoundingClientRect()
        if (rect.width === 0 || rect.height === 0) {
          continue
        }
        if (rect.right > root.clientWidth + 1) {
          culprits.push(
            `${element.tagName.toLowerCase()}.${element.className.toString().split(' ')[0] ?? ''} ` +
              `right=${Math.round(rect.right)} width=${Math.round(rect.width)}`,
          )
        }
      }
    }
    return { scrollWidth: root.scrollWidth, clientWidth: root.clientWidth, culprits }
  })
}

/**
 * 화면 안 조작 대상의 실제 크기.
 *
 * 두 가지를 따로 다룬다.
 *
 * - **라디오·체크박스**는 네이티브 상자 자체가 13px 남짓이다. 실제로 누를 수 있는 넓이는
 *   «상자 ∪ 그 라벨»이므로 두 사각형의 합집합을 잰다. 상자만 재면 실제보다 좁게 나오고,
 *   상자를 감싼 카드를 재면 (그 카드가 클릭을 받지 않는 경우) 실제보다 넓게 나온다.
 * - **문장 안에 섞인 링크**(`display: inline`)는 뺀다. §10 의 «터치 대상»은 버튼·입력처럼
 *   따로 서 있는 조작 대상을 말하고, 본문 문장 속 링크에 44px 을 요구하면 줄 간격이
 *   무너진다(WCAG 2.2 SC 2.5.8 도 인라인 링크를 같은 이유로 제외한다).
 */
async function touchTargets(page: Page) {
  return page.evaluate(() => {
    const selector = 'button, a[href], select, textarea, input, [role="tab"]'
    const results: { name: string; width: number; height: number }[] = []
    for (const element of document.querySelectorAll<HTMLElement>(selector)) {
      const style = window.getComputedStyle(element)
      if (style.display === 'none' || style.visibility === 'hidden') {
        continue
      }
      if (element.hasAttribute('disabled') || element.closest('[hidden]') !== null) {
        continue
      }
      if (element.tagName === 'A' && style.display === 'inline') {
        continue
      }
      let rect = element.getBoundingClientRect()
      if (rect.width === 0 || rect.height === 0) {
        continue
      }
      const input = element as HTMLInputElement
      if (element.tagName === 'INPUT' && (input.type === 'radio' || input.type === 'checkbox')) {
        const label =
          element.closest('label') ??
          (element.id === ''
            ? null
            : document.querySelector<HTMLElement>(`label[for="${CSS.escape(element.id)}"]`))
        if (label !== null) {
          const labelRect = label.getBoundingClientRect()
          rect = new DOMRect(
            Math.min(rect.left, labelRect.left),
            Math.min(rect.top, labelRect.top),
            Math.max(rect.right, labelRect.right) - Math.min(rect.left, labelRect.left),
            Math.max(rect.bottom, labelRect.bottom) - Math.min(rect.top, labelRect.top),
          )
        }
      }
      const name = (
        element.getAttribute('aria-label') ||
        element.textContent ||
        (element.id === ''
          ? ''
          : (document.querySelector<HTMLElement>(`label[for="${CSS.escape(element.id)}"]`)
              ?.textContent ?? '')) ||
        element.tagName.toLowerCase()
      )
        .replace(/\s+/g, ' ')
        .trim()
      results.push({
        name: `${element.tagName.toLowerCase()}:${name.slice(0, 40)}`,
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      })
    }
    return results
  })
}

/** 지금 초점을 가진 요소의 포커스 링 두께. */
async function focusedOutlineWidth(page: Page): Promise<string> {
  return page.evaluate(
    () => window.getComputedStyle(document.activeElement as HTMLElement).outlineWidth,
  )
}

/** 44px 에 못 미치는 대상만. */
function undersized(targets: { name: string; width: number; height: number }[]) {
  return targets.filter(
    (target) => target.width < TOUCH_TARGET_PX || target.height < TOUCH_TARGET_PX,
  )
}

test.describe('접근성 — 키보드', () => {
  test('E14 마우스 없이 가입 → 로그아웃 → 로그인 → 새 변환 → 검수 저장 → 내려받기', async ({
    page,
  }) => {
    test.setTimeout(120_000)
    const account = newAccount()

    // --- 가입 (자격증명 폼은 로그인과 같은 컴포넌트다) ---------------------------
    await page.goto('/signup')
    await tabTo(page, '이메일')
    await page.keyboard.type(account.email)
    await tabTo(page, '비밀번호')
    await page.keyboard.type(account.password)
    await tabTo(page, '가입하기')
    await page.keyboard.press('Enter')
    await expect(workspaceSelect(page)).toBeVisible()

    // 이메일/비밀번호 계정은 인증을 마쳐야 문서 등록(`POST /documents`)이 열린다
    // (계약 2.9.0) — 이 케이스가 재는 것은 그 뒤의 키보드 경로이지 인증 화면 자체가
    // 아니므로 마우스·라벨 기반 도우미로 처리한다.
    await verifyEmail(page, account)

    // --- 계정 메뉴를 키보드로 펼쳐 로그아웃 --------------------------------------
    // 아이콘 하나뿐인 트리거라 이름이 없으면 여기서 길이 끊긴다.
    await restartTabbing(page)
    await tabTo(page, '계정 메뉴')
    await page.keyboard.press('Enter')
    // 펼치면 초점이 첫 행동으로 옮겨 간다 — Tab 을 더 누르지 않아도 닿아야 한다.
    expect(await focusedStop(page)).toContain('로그아웃')
    await page.keyboard.press('Enter')

    // 홈에서 로그아웃하면 공개 랜딩으로 돌아간다. 마우스를 쓰지 않고 머리말의 로그인
    // 링크까지 이동해 자격증명 화면으로 들어간다.
    await expect(
      page.getByRole('heading', { name: '어려운 글을 누구나 읽기 쉬운 글로' }),
    ).toBeVisible()
    await restartTabbing(page)
    await tabTo(page, '로그인')
    await page.keyboard.press('Enter')
    await expect(page.getByRole('heading', { name: '로그인', level: 1 })).toBeVisible()

    // --- 로그인 ------------------------------------------------------------------
    await restartTabbing(page)
    await tabTo(page, '이메일')
    await page.keyboard.type(account.email)
    await tabTo(page, '비밀번호')
    await page.keyboard.type(account.password)
    await tabTo(page, '로그인')
    await page.keyboard.press('Enter')
    await expect(page.getByRole('heading', { name: '문서 변환하기' })).toBeVisible()

    // --- 새 변환 -----------------------------------------------------------------
    await restartTabbing(page)
    await tabTo(page, '문서 제목')
    await page.keyboard.type('키보드 전용 경로 확인')
    await tabTo(page, '바꿀 글')
    await page.keyboard.type(SOURCE_TEXT)
    await tabTo(page, '쉬운 글로 바꾸기')

    // 포커스 링은 제거되지 않고 §11 이 요구한 3px 로 보인다.
    expect(await focusedOutlineWidth(page)).toBe(`${FOCUS_RING_PX}px`)

    await page.keyboard.press('Enter')
    await expect(page.getByRole('heading', { name: '쉬운 글 확인' })).toBeVisible({
      timeout: 90_000,
    })

    // --- 검수 --------------------------------------------------------------------
    // 에디터가 나타나면 초점은 새 화면의 제목으로 옮겨 온다 — 거기서 이어서 Tab 한다.
    expect(await focusedStop(page)).toContain('쉬운 글 확인')

    // #30 이후 결과 패널은 `role="group"`(그 자체는 Tab 정거장이 아니다)이고, 실제로
    // 초점을 받는 것은 단위마다 하나씩인 textarea다(`aria-label`이 "쉬운 글 단위 1, …"로
    // 시작한다). 문단이 상한(`MAX_SEGMENTED_UNITS`=200)을 넘거나 `segment_map`이
    // `null`이면 옛 단일 편집기로 내려앉고 그 라벨은 그대로 "쉬운 글 결과 (고칠 수
    // 있습니다)"다 — 이 케이스는 짧은 한 문단짜리 원문이라 보통 단위 목록을 타지만,
    // 어느 쪽이 실제로 그려지든 같은 시나리오 의도(결과 편집기에 닿는다)를 지키도록 두
    // 이름을 한 정규식으로 함께 받는다.
    // `focusedStop`이 돌려주는 문자열은 `태그:이름`(예: `textarea:쉬운 글 단위 1, …`)이라
    // 이름 앞에 `^`를 붙이면 늘 어긋난다 — `tabBudgetTo`가 재는 순수 이름과 같은 패턴을
    // 쓰기 위해 시작 앵커 없이 부분 일치로 둔다. 두 단위 번호를 헷갈릴 일은 없다
    // (`단위 1,`은 `단위 10,`의 부분 문자열이 아니다).
    const resultEditorPattern = /쉬운 글 단위 1,|쉬운 글 결과 \(고칠 수 있습니다\)$/

    // 고정 상한(60) 대신 지금 DOM의 초점 가능 요소 수에서 예산을 뽑는다 — 원본 패널의
    // 문단 수(=원본 단위 textarea 수)가 늘어도 이 예산이 따라간다. 원본 패널의 읽기
    // 전용 단위 textarea는 Tab 정거장에서 뺐다(`SourceTextPanel.tsx` `tabIndex={-1}` —
    // 읽기 전용 내용을 넘어가려고 문단 수만큼 Tab을 누르게 하는 것은 그 자체로 접근성
    // 결함이다, WCAG 2.4.3). 그래서 여기 예산은 이미 작지만, 그 고침이 없었어도 이
    // 헬퍼는 문단 수를 따라가는 값을 냈을 것이다 — 안전 여유로 2를 더한다.
    const resultEditorBudget = (await tabBudgetTo(page, resultEditorPattern.source)) + 2
    await tabTo(page, resultEditorPattern, resultEditorBudget)
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.type(REVIEWED_TEXT)

    await tabTo(page, '검수 내용 저장')
    // 버튼·링크·탭이 각자 포커스 링을 다시 정하던 시절에는 이 값이 컨트롤마다 달랐다.
    expect(await focusedOutlineWidth(page)).toBe(`${FOCUS_RING_PX}px`)
    await page.keyboard.press('Enter')
    await expect(page.getByText('검수 내용을 저장했습니다.')).toBeVisible()

    // 저장하는 동안 버튼이 잠기지만, 끝나면 초점은 방금 누른 버튼으로 돌아와야 한다.
    // 초점이 <body> 로 떨어지면 키보드 사용자는 여기까지 온 길을 처음부터 다시 밟는다.
    expect(await focusedStop(page)).toContain('검수 내용 저장')

    // --- 내려받기 ----------------------------------------------------------------
    await tabTo(page, '내려받기')
    const download = page.waitForEvent('download')
    await page.keyboard.press('Enter')
    expect(await (await download).path()).not.toBeNull()
    await expect(page.getByText('TXT 파일을 내려받았습니다.')).toBeVisible()
  })

  test('E15 건너뛰기 링크가 첫 Tab 에서 나오고 실제로 본문으로 건너뛴다', async ({ page }) => {
    await signUpAndLand(page, newAccount())
    // 갓 불러온 문서에서 잰다 — 조작을 거친 뒤에는 크롬이 «다음 Tab 출발점»을 그 자리에
    // 들고 있어서, 첫 Tab 이 무엇에 닿는지가 화면이 아니라 직전 조작에 좌우된다.
    await page.goto('/')
    await expect(page.getByRole('heading', { name: '문서 변환하기' })).toBeVisible()

    await page.keyboard.press('Tab')
    expect(await focusedStop(page)).toContain('본문으로 건너뛰기')

    await page.keyboard.press('Enter')
    // 크롬은 조각 링크를 따라가면 «다음 Tab 의 출발점»을 대상으로 옮긴다. 그래서
    // activeElement 가 아니라 «다음에 닿는 곳»으로 건너뛰기 성립 여부를 판정한다.
    await page.keyboard.press('Tab')
    const insideMain = await page.evaluate(
      () => document.querySelector('main')?.contains(document.activeElement) ?? false,
    )
    expect(insideMain).toBe(true)
  })

  test('E16 실제 접근성 트리에서 랜드마크와 h1 은 화면마다 하나씩이다', async ({ page }) => {
    // 익명 화면 하나와 로그인 뒤 화면들을 함께 본다 — 머리말이 갈리는 지점이다.
    await page.goto('/login')
    await expect(page.getByRole('banner')).toHaveCount(1)
    await expect(page.getByRole('main')).toHaveCount(1)
    await expect(page.locator('h1')).toHaveCount(1)

    await signUpAndLand(page, newAccount())

    for (const path of ['/', '/history']) {
      await page.goto(path)
      await expect(page.getByRole('banner')).toHaveCount(1)
      await expect(page.getByRole('main')).toHaveCount(1)
      await expect(page.locator('h1')).toHaveCount(1)
    }
  })
})

/**
 * 변환 조회(`GET /conversions/:id`) 첫 응답 하나만 `status` 를 `processing`으로 강제한다.
 * (계약 `ConversionStatus` enum: pending·processing·done·failed. `ConversionPage.tsx`는
 * done·failed에서만 다른 화면으로 갈리고 `ConversionStages`의 `stageStatus`도 `status`
 * 하나만 읽으므로, 이 필드 하나면 진행 화면을 결정적으로 붙잡아 둘 수 있다.)
 *
 * fake LLM(`LocalLlmProvider`)으로 도는 worker가 첫 폴링보다 먼저 변환을 끝내면 진행
 * 화면(`쉬운 글로 바꾸는 중`)이 한 번도 뜨지 않고 곧장 검수 화면으로 넘어가, 그 화면을
 * 재는 어서션이 잡을 기회조차 없다 — 결함이 아니라 경합이다(worker가 실제로 끝났다는
 * **사실**은 참이므로 응답 status를 위조하는 것이 이상해 보일 수 있지만, 이 화면이
 * 검증하는 것은 "진행 화면 자체가 요구를 지키는가"이지 "이 변환이 실제로 몇 초 걸리는가"가
 * 아니다 — 진행 화면을 뜨게 만드는 것과 진행 화면을 가짜로 그리는 것은 다르다, 아래
 * "왜 지연 방식이 아닌가" 참고).
 *
 * 강제하는 것은 **첫 응답 하나뿐**이다. 두 번째 조회부터는 실제 상태를 그대로
 * 통과시켜야 검수 전환이 밀리지 않는다. 강제한 뒤에는 다음 폴링(`useConversionPolling.ts`의
 * `POLL_INTERVAL_MS`, 2초)까지는 최소 2초가 남으므로 그 사이 진행 화면을 결정적으로 잡을
 * 수 있다.
 *
 * ## 왜 지연 방식이 아닌가 (되돌리지 마라)
 *
 * 이전 버전은 **응답이 나가는 시각**만 `POLL_DELAY_MS`(1초)만큼 늦추고 내용은 그대로
 * `route.continue()`했다. 응답 내용을 위조하지 않는다는 점은 깔끔했지만 실패로 판명됐다
 * — CI 아티팩트(run 35071515294)를 받아 보니, 10초 타임아웃 시점에 화면은 이미 검수
 * 화면이었다(진행 헤딩은 **한 번도 잡히지 않았다**, 늦게 뜬 것이 아니다). 원인은 React
 * `StrictMode`(`main.tsx`)가 개발 모드에서 마운트 직후 effect를 정리(cleanup)하고 다시
 * 실행하는 것과 겹친 경합이다 — 이 e2e가 상대하는 프런트는 `playwright.config.ts:28-29`
 * 의 `webServer`가 `npm run dev`(Vite 개발 서버)로 띄운 것이라(`run-local.sh`도 같다),
 * StrictMode 이중 마운트가 실제로 일어난다: `useConversionPolling`의 첫 마운트가 쏜 조회가 그 지연
 * 동안 cleanup의 `AbortController.abort()`에 취소되고, 1ms 뒤 두 번째(진짜) 마운트가
 * 새 요청을 쏘는데, "첫 응답만 지연" 플래그는 이미 취소된 첫 요청에서 소비돼 버려
 * 진짜 요청은 지연 없이 그대로 통과했다(트레이스 실측: 같은 URL로 1ms 간격의 두 요청,
 * 첫 번째 `net::ERR_ABORTED`, 두 번째 지연 없이 16.74ms 만에 200). worker가 그 사이
 * 이미 끝내 놓았다면 진행 화면은 그 16ms짜리 창이 되고 만다 — **응답이 오는 시각을
 * 아무리 늦춰도, 그 응답의 내용이 이미 `done`이면 화면은 진행 화면을 그리지 않고 곧장
 * 검수로 간다.** 그래서 시각이 아니라 **내용**을 고정한다: 첫 응답의 `status`를
 * `processing`으로 강제하면 실제로 몇 번 요청이 오갔든(취소된 유령 요청 포함) 화면에
 * 닿는 첫 완결 응답은 항상 진행 중 상태다.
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
        // 위조하지 않는다 — 실제 오류(예: 서버 500)는 그대로 내보내 테스트가 그
        // 오류로 실패하게 한다. forced도 켜지 않는다 — 다음 요청이 다시 시도한다.
        await route.fulfill({ response })
        return
      }
      const body = await response.json()
      await route.fulfill({ response, json: { ...body, status: 'processing' } })
      forced = true
    } catch (caught) {
      // 취소된 요청만 삼긴다 — 실측(로컬): 취소는 route.fetch() 자체가 아니라 뒤이은
      // response.json() 에서 "apiResponse.json: Response has been disposed"로
      // 던진다(취소된 요청의 응답은 라우트가 정리되며 폐기된다). 그래서 예외 발생
      // 지점이 아니라 문구로 가른다 — 취소성이 아닌 오류(예: JSON 파싱 실패)는 실제
      // 결함일 수 있으므로 다시 던져 테스트가 그대로 실패하게 둔다.
      const message = caught instanceof Error ? caught.message : String(caught)
      if (!/disposed|aborted/i.test(message)) {
        throw caught
      }
      await route.abort().catch(() => {})
    }
  })
}

// E17/E18의 변환 폴링이 종료 시점에도 진행 중일 수 있다. 페이지가 닫히기 전에
// 라우트를 해제해 취소된 route.fetch()가 스위트 밖 오류로 보고되지 않게 한다.
// 테스트 실행 중의 비취소 오류는 위 콜백에서 그대로 던진다.
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

test.describe('접근성 — 320px', () => {
  test('E17 320px 에서 어느 화면도 가로로 넘치지 않고 터치 대상이 44px 이상이다', async ({
    page,
  }) => {
    test.setTimeout(120_000)
    await page.setViewportSize(MOBILE)

    const account = newAccount()

    // 익명 화면 두 개.
    for (const path of ['/login', '/signup']) {
      await page.goto(path)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      const overflow = await horizontalOverflow(page)
      expect(overflow.culprits.join('\n'), `${path} 가 가로로 넘친다`).toBe('')
      expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth)
      expect(undersized(await touchTargets(page)), `${path} 의 작은 터치 대상`).toEqual([])
    }

    await signUpAndLand(page, account)
    // 이메일/비밀번호 계정은 인증을 마쳐야 문서 등록(`POST /documents`)이 열린다(계약 2.9.0).
    await verifyEmail(page, account)

    // 새 변환.
    await expect(page.getByRole('heading', { name: '문서 변환하기' })).toBeVisible()
    let overflow = await horizontalOverflow(page)
    expect(overflow.culprits.join('\n'), '새 변환이 가로로 넘친다').toBe('')
    expect(undersized(await touchTargets(page)), '새 변환의 작은 터치 대상').toEqual([])

    // 변환 진행 — 첫 조회 응답의 status만 processing으로 강제해 진행 화면을 결정적으로
    // 잡는다(경합, 결함 아님 — 위 forceFirstConversionReadToProcessing KDoc 참고).
    await forceFirstConversionReadToProcessing(page)
    await page.getByLabel('문서 제목').fill('320px 확인')
    await page.getByLabel('바꿀 글').fill(SOURCE_TEXT)
    await page.getByRole('button', { name: '쉬운 글로 바꾸기', exact: true }).click()
    await expect(page.getByRole('heading', { name: '쉬운 글로 바꾸는 중' })).toBeVisible()
    // 진행 화면에도 선택한 레벨(기본 레벨 2)이 요약 배지로 이어진다.
    await expect(page.getByText('변환 레벨 · 레벨 2 · 초등 5~6학년')).toBeVisible()
    overflow = await horizontalOverflow(page)
    expect(overflow.culprits.join('\n'), '변환 진행이 가로로 넘친다').toBe('')

    // 검수 — 좁은 화면에서는 원문/쉬운 글이 탭으로 갈린다.
    await expect(page.getByRole('heading', { name: '쉬운 글 확인' })).toBeVisible({
      timeout: 90_000,
    })
    // 결과 머리 요약 행에도 같은 레벨이 남는다.
    await expect(page.getByText('변환 레벨 · 레벨 2 · 초등 5~6학년')).toBeVisible()
    // 그림 기능은 관리자 허용 계정에서만 노출한다. 이 일반 계정에는 검수 화면의
    // 그림 진입 버튼도 없어야 한다.
    await expect(
      page.getByRole('button', { name: '그림 제안 보기 (선택)', exact: true }),
    ).toHaveCount(0)
    overflow = await horizontalOverflow(page)
    expect(overflow.culprits.join('\n'), '검수가 가로로 넘친다').toBe('')
    expect(undersized(await touchTargets(page)), '검수의 작은 터치 대상').toEqual([])

    // 검수 2열의 읽기 순서는 탭으로 갈린 화면에서도 원문 다음 결과다(§11).
    const tabs = await page
      .getByRole('tablist', { name: '검수 화면' })
      .getByRole('tab')
      .allInnerTexts()
    expect(tabs).toEqual(['원문', '쉬운 글'])

    // 변환 기록 — 767px 이하에서는 표가 아니라 카드 목록이다.
    await page.goto('/history')
    await expect(page.getByRole('heading', { name: '변환한 문서를 확인합니다' })).toBeVisible()
    await expect(page.getByText('320px 확인')).toBeVisible()
    expect(await page.getByRole('table').count(), '320px 에서 표를 가로로 밀지 않는다').toBe(0)
    overflow = await horizontalOverflow(page)
    expect(overflow.culprits.join('\n'), '변환 기록이 가로로 넘친다').toBe('')
    expect(undersized(await touchTargets(page)), '변환 기록의 작은 터치 대상').toEqual([])
  })
})

test.describe('접근성 — 모션', () => {
  test('E18 prefers-reduced-motion 에서는 어떤 요소도 애니메이션을 돌리지 않는다', async ({
    page,
  }) => {
    test.setTimeout(120_000)
    // 프로젝트 설정(`test.use`)이 아니라 이 테스트 안에서만 켠다 — 나머지 케이스는
    // 기본 설정 그대로 돌아야 «평소에도 통과하는가»를 함께 재게 된다.
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const account = newAccount()
    await signUpAndLand(page, account)
    // 이메일/비밀번호 계정은 인증을 마쳐야 문서 등록(`POST /documents`)이 열린다(계약 2.9.0).
    // 인증 확인 버튼도 로딩 스피너를 쓰므로, 이 단계 역시 reduced motion 아래에서 지나간다.
    await verifyEmail(page, account)

    // 이 앱에서 반복 모션이 도는 유일한 화면은 변환 진행이다(§12).
    // 첫 조회 응답의 status만 processing으로 강제해 진행 화면을 결정적으로 잡는다
    // (E17과 같은 경합, 결함 아님).
    await forceFirstConversionReadToProcessing(page)
    await page.getByLabel('문서 제목').fill('모션 확인')
    await page.getByLabel('바꿀 글').fill(SOURCE_TEXT)
    await page.getByRole('button', { name: '쉬운 글로 바꾸기', exact: true }).click()
    // 기본 타임아웃(10초)이면 충분하다 — status 강제가 진행 화면을 결정적으로 붙잡아
    // 두므로(위 KDoc), f50ac643이 두던 POLL_DELAY_MS 여유는 더 이상 필요 없다.
    await expect(page.getByRole('heading', { name: '쉬운 글로 바꾸는 중' })).toBeVisible()

    const moving = await page.evaluate(() => {
      const running: string[] = []
      for (const element of document.querySelectorAll<HTMLElement>('body *')) {
        const style = window.getComputedStyle(element)
        const durations = style.animationDuration
          .split(',')
          .map((value) => Number.parseFloat(value) * (value.includes('ms') ? 1 : 1000))
        if (style.animationName !== 'none' && durations.some((duration) => duration > 1)) {
          running.push(
            `${element.tagName.toLowerCase()}.${element.className.toString().split(' ')[0] ?? ''} ` +
              `${style.animationName} ${style.animationDuration}`,
          )
        }
      }
      return running
    })

    expect(moving.join('\n'), 'reduced motion 에서 도는 애니메이션이 남아 있다').toBe('')

    // 결과 화면의 진입 전환(opacity 200ms)도 reduced motion 에서는 돌지 않는다 —
    // worker 완료까지 기다려 검수 화면에서도 같은 검사를 반복한다.
    await expect(page.getByRole('heading', { name: '쉬운 글 확인' })).toBeVisible({
      timeout: 90_000,
    })
    const movingOnReview = await page.evaluate(() => {
      const running: string[] = []
      for (const element of document.querySelectorAll<HTMLElement>('body *')) {
        const style = window.getComputedStyle(element)
        const durations = style.animationDuration
          .split(',')
          .map((value) => Number.parseFloat(value) * (value.includes('ms') ? 1 : 1000))
        if (style.animationName !== 'none' && durations.some((duration) => duration > 1)) {
          running.push(
            `${element.tagName.toLowerCase()}.${element.className.toString().split(' ')[0] ?? ''} ` +
              `${style.animationName} ${style.animationDuration}`,
          )
        }
      }
      return running
    })

    expect(movingOnReview.join('\n'), 'reduced motion 에서 결과 진입 애니메이션이 남아 있다').toBe(
      '',
    )
  })
})

async function expectNoPageOverflow(page: Page): Promise<void> {
  const widths = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    content: document.documentElement.scrollWidth,
  }))
  expect(widths.content, JSON.stringify(widths)).toBeLessThanOrEqual(widths.viewport)
}

for (const width of [320, 375, 768, 1024, 1440]) {
  test(`공개 화면은 ${width}px에서 페이지 가로 넘침이 없다`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    for (const path of ['/', '/guide', '/examples']) {
      await page.goto(path)
      await expectNoPageOverflow(page)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    }
  })
}

test('공개 화면은 200%에 해당하는 좁은 CSS 폭에서도 본문을 유지한다', async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 900 })
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expectNoPageOverflow(page)
  await page.setViewportSize({ width: 320, height: 900 })
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expectNoPageOverflow(page)
})

/**
 * 등장 효과(`src/components/Reveal.tsx`)는 실제 IntersectionObserver·계산된 CSS가 있어야
 * 재진다 — jsdom에는 관찰자가 없어 `Reveal.test.tsx`는 상태 전이만 고정한다. 여기서는
 * «숨은 블록이 정말 다시 보이는가»를 브라우저에서 확인한다. 등장을 못 끝내면 본문이
 * 영구히 투명해지므로 접근성 결함이다.
 */
const pendingBlocks = (page: Page) => page.locator('[data-reveal="pending"]')

/** 등장 대상 요소의 계산된 opacity 중 1이 아닌 것의 개수. */
function hiddenRevealCount(page: Page): Promise<number> {
  return page.evaluate(() => {
    const targets = [
      ...document.querySelectorAll('.reveal'),
      ...document.querySelectorAll('.reveal-stagger > *'),
    ]
    return targets.filter((element) => getComputedStyle(element).opacity !== '1').length
  })
}

test('랜딩의 숨은 블록은 스크롤하면 모두 나타난다', async ({ page }) => {
  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(viewport)
    await page.goto('/')
    // 먼저 정말 숨었는지 확인한다 — 숨지 않았다면 이 테스트는 아무것도 재지 못한다.
    await expect.poll(() => pendingBlocks(page).count()).toBeGreaterThan(0)

    await scrollThroughReveals(page)

    await expect.poll(() => pendingBlocks(page).count()).toBe(0)
    await expect.poll(() => hiddenRevealCount(page)).toBe(0)
  }
})

test('랜딩은 움직임 줄이기에서 아무것도 숨기지 않는다', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await scrollThroughReveals(page)

  expect(await page.locator('[data-reveal]').count()).toBe(0)
  expect(await hiddenRevealCount(page)).toBe(0)
})

test('랜딩의 숨은 블록은 링크에 포커스가 가면 바로 보인다', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  await expect.poll(() => pendingBlocks(page).count()).toBeGreaterThan(0)

  const link = page.getByRole('link', { name: '예시 모두 보기' })
  await expect(link.locator('xpath=ancestor::*[contains(@class,"reveal")][1]')).toHaveAttribute(
    'data-reveal',
    'pending',
  )

  // 스크롤로 등장한 것과 섞이지 않게 preventScroll 로 포커스만 준다.
  await link.evaluate((element) => {
    ;(element as HTMLElement).focus({ preventScroll: true })
  })

  // 200ms 상한이 「전이 없이 즉시」를 함께 보증한다 — 520ms 페이드를 타면 시간 안에
  // opacity 가 1 이 되지 못해 실패한다. 단일 스냅샷 대신 폴링인 이유: 네이티브 focusin
  // 에서 부른 setState 가 다음 프레임 안에 플러시된다는 보장이 없어 느린 CI 에서 흔들린다.
  await expect
    .poll(
      () =>
        link.evaluate((element) => {
          const block = element.closest('.reveal')
          return {
            hasState: block?.hasAttribute('data-reveal') ?? null,
            opacity: block === null ? null : getComputedStyle(block).opacity,
          }
        }),
      { timeout: 200 },
    )
    .toEqual({ hasState: false, opacity: '1' })
  await expect(link).toBeFocused()
})

test('랜딩 데스크톱 첫 화면은 히어로가 혼자 쓴다', async ({ page }) => {
  // 숨은 블록의 translateY(16px)가 측정에 섞이지 않게 등장 효과를 끄고 레이아웃 값을 잰다.
  await page.emulateMedia({ reducedMotion: 'reduce' })

  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 1280, height: 720 },
    { width: 1024, height: 768 },
  ]) {
    await page.setViewportSize(viewport)
    await page.goto('/')
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()

    const measured = await page.evaluate(() => {
      const heading = document.querySelector('#landing-document-examples-heading')
      return {
        headingTop: Math.round(heading?.getBoundingClientRect().top ?? -1),
        viewportHeight: window.innerHeight,
      }
    })

    // 아래 구역이 첫 화면에 걸쳐 보이면 "더 있다"가 아니라 잘린 화면으로 읽힌다.
    expect(
      measured.headingTop,
      JSON.stringify({ ...viewport, ...measured }),
    ).toBeGreaterThanOrEqual(measured.viewportHeight)
  }
})
