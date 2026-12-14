import { ThemeProvider } from './theme/ThemeProvider'
/**
 * 화면을 관통하는 접근성 검증 (DESIGN.md §11·§14).
 *
 * 각 조각이 자기 범위의 접근성만 지켰는지가 아니라, **한 화면을 통째로 그려 놓고**
 * 랜드마크·제목 순서·라벨 연결·낭독 중복을 한 번에 재는 곳이다. 화면마다 흩어져 있던
 * 단언과 달리 여기서는 «모든 화면이 같은 규칙을 지키는가»를 묻는다 — 새 화면이 늘어도
 * 이 파일의 `SCREENS` 에 한 줄만 더하면 같은 규칙이 그대로 적용된다.
 *
 * 브라우저가 있어야 재는 것(키보드 전 경로, 320px 가로 스크롤, 터치 대상 크기, 포커스
 * 링 두께, reduced motion)은 여기서 재지 않는다 — jsdom 에는 레이아웃도 CSS 도 없다.
 * 그쪽은 `e2e/a11y.spec.ts` 가 실제 크롬에서 잰다.
 */

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  ApiError,
  getConversion,
  getDocumentSource,
  listDocuments,
  reconvertUnit,
} from './api/client'
import { lookupTerm } from './api/dictionary'
import { getWorkspaceCredits } from './api/credits'
import { listInvoiceRequests } from './api/invoices'
import { getSubscription } from './api/subscriptions'
import { getWorkspaceUsage } from './api/usage'
import { listActiveAnnouncements } from './api/announcements'
import {
  listAdminOperations,
  listAdminErrorEvents,
  listAdminAnnouncements,
  listAdminInvoiceRequests,
  listAdminWorkspaces,
  listAdminFeedback,
  listAdminNotifications,
  listAdminRetainedTransactions,
  readAdminErrors,
  readAdminMetrics,
} from './api/admin'
import { computeEasyTextFingerprint } from './review/fingerprint'
import { AuthContext, type AuthContextValue } from './auth/context'
import { AppLayout } from './components/AppLayout'
import { AppRoutes } from './routes/AppRoutes'
import {
  adminWorkspaceListResponse,
  adminWorkspaceSummary,
  conversion,
  documentItem,
  documentSource,
  segmentMap,
  segmentMapUnit,
  workspaceContext,
  workspaceCredits,
  workspaceUsage,
} from './test/factories'
import { WorkspaceContext } from './workspace/context'

vi.mock('./api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api/client')>()),
  listDocuments: vi.fn(),
  getConversion: vi.fn(),
  getDocumentSource: vi.fn(),
  reconvertUnit: vi.fn(),
}))

vi.mock('./api/dictionary', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api/dictionary')>()),
  lookupTerm: vi.fn(),
}))

vi.mock('./api/usage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api/usage')>()),
  getWorkspaceUsage: vi.fn(),
}))

vi.mock('./api/credits', () => ({
  getWorkspaceCredits: vi.fn(),
}))

vi.mock('./api/subscriptions', () => ({
  getSubscription: vi.fn(),
}))

vi.mock('./api/invoices', () => ({
  createInvoiceRequest: vi.fn(),
  listInvoiceRequests: vi.fn(),
}))

// 인증된 사용자로 그릴 때마다 AppLayout이 활성 공지를 조회한다 — 이 파일의 관심사가
// 아니지만 모킹하지 않으면 진짜 요청이 나간다(test/setup.ts).
vi.mock('./api/announcements', () => ({
  listActiveAnnouncements: vi.fn(),
}))

vi.mock('./api/admin', () => ({
  listAdminWorkspaces: vi.fn(),
  listAdminInvoiceRequests: vi.fn(),
  readAdminErrors: vi.fn(),
  listAdminOperations: vi.fn(),
  listAdminErrorEvents: vi.fn(),
  listAdminAnnouncements: vi.fn(),
  listAdminFeedback: vi.fn(),
  listAdminNotifications: vi.fn(),
  listAdminRetainedTransactions: vi.fn(),
  readAdminMetrics: vi.fn<typeof readAdminMetrics>(async ({ month, workspace_id, page, size }) => ({
    items: [],
    page: page ?? 1,
    size: size ?? 20,
    total: 0,
    month,
    timezone: 'Asia/Seoul',
    as_of: '2026-12-14T00:00:00Z',
    workspace_id: workspace_id ?? null,
    months: [],
    unknown_date_paid_krw: 0,
    unknown_date_refund_krw: 0,
    test_unknown_date_paid_krw: 0,
    test_unknown_date_refund_krw: 0,
    unknown_environment_unknown_date_paid_krw: 0,
    unknown_environment_unknown_date_refund_krw: 0,
  })),
}))

const USER = {
  id: 'u1',
  email: 'gongmuwon@example.test',
  email_verified: true,
  phone_verified: true,
  has_password: true,
  identities: [],
  is_admin: false,
}

/** 관리자 화면(`/admin`) 스윕에만 쓴다 — 다른 화면은 일반 사용자로 재는 편이 맞다. */
const ADMIN_USER = { ...USER, is_admin: true }

function authValue(
  status: AuthContextValue['status'],
  user: AuthContextValue['user'] = USER,
): AuthContextValue {
  return {
    status,
    user: status === 'authenticated' ? user : null,
    signIn: () => Promise.resolve(),
    signUp: () => Promise.resolve(),
    signInWithSocialProvider: () => Promise.resolve(user ?? USER),
    completePasswordReset: () => Promise.resolve(),
    signOut: () => undefined,
    refreshMe: () => Promise.resolve(),
  }
}

type Entry = string | { pathname: string; state?: unknown }

function renderAt(
  entry: Entry,
  status: AuthContextValue['status'] = 'authenticated',
  user: AuthContextValue['user'] = USER,
) {
  return render(
    <AuthContext.Provider value={authValue(status, user)}>
      <WorkspaceContext.Provider value={workspaceContext()}>
        <MemoryRouter initialEntries={[entry]}>
          <ThemeProvider>
            <AppLayout>
              <AppRoutes />
            </AppLayout>
          </ThemeProvider>
        </MemoryRouter>
      </WorkspaceContext.Provider>
    </AuthContext.Provider>,
  )
}

/**
 * 검수 화면이 원문을 라우터 state 로 함께 받는 경로(붙여넣기 직후).
 *
 * 이 값이 없어도 화면은 서버에서 원문을 가져온다 — 여기서 굳이 실어 보내는 것은
 * «첫 화면부터 왼쪽이 차 있는» 경로도 접근성 규칙을 똑같이 지키는지 재기 위해서다.
 */
const REVIEW_WITH_SOURCE = {
  pathname: '/conversions/c1',
  state: { sourceText: '신청은 3월 2일부터 가능합니다.' },
}

/**
 * 이 저장소가 가진 모든 업무 화면.
 *
 * `settle` 은 그 화면이 «다 그려졌다»고 볼 수 있는 지점이다 — 폴링이나 목록 조회가
 * 끝나기 전에 재면 로딩 화면의 접근성만 재고 넘어간다.
 */
const SCREENS: readonly {
  readonly name: string
  readonly open: () => void
  readonly settle: () => Promise<unknown>
}[] = [
  {
    name: '로그인',
    open: () => renderAt('/login', 'anonymous'),
    settle: () => screen.findByRole('heading', { name: '로그인' }),
  },
  {
    name: '가입',
    open: () => renderAt('/signup', 'anonymous'),
    settle: () => screen.findByRole('heading', { name: '가입하기', level: 1 }),
  },
  {
    name: '이용 가이드',
    open: () => renderAt('/guide', 'anonymous'),
    settle: () => screen.findByRole('heading', { name: '이용 가이드', level: 1 }),
  },
  {
    name: '랜딩',
    open: () => renderAt('/', 'anonymous'),
    settle: () =>
      screen.findByRole('heading', {
        name: '어려운 글을 누구나 읽기 쉬운 글로',
        level: 1,
      }),
  },
  {
    name: '새 변환',
    open: () => renderAt('/'),
    settle: () => screen.findByRole('heading', { name: '문서 변환하기' }),
  },
  {
    name: '변환 진행',
    open: () => {
      vi.mocked(getConversion).mockResolvedValue(
        conversion({ status: 'processing', easy_text: null }),
      )
      renderAt('/conversions/c1')
    },
    settle: () => screen.findByRole('heading', { name: '쉬운 글로 바꾸는 중' }),
  },
  {
    name: '변환 실패',
    open: () => {
      vi.mocked(getConversion).mockResolvedValue(
        conversion({ status: 'failed', easy_text: null, failure_code: 'llm_error' }),
      )
      renderAt('/conversions/c1')
    },
    settle: () => screen.findByRole('heading', { name: '변환하지 못했습니다' }),
  },
  {
    // 404 로 닫힌 변환(없는 것·남의 것·보관 기간이 지나 파기된 것)은 기다리는 화면이
    // 아니라 **끝난 화면**이다 — §9 가 요구하는 대로 로딩과 다른 상태로 잰다.
    name: '변환 없음',
    open: () => {
      vi.mocked(getConversion).mockRejectedValue(new ApiError(404, '변환을 찾을 수 없습니다.'))
      renderAt('/conversions/c1')
    },
    settle: () => screen.findByRole('heading', { name: '이 변환을 열 수 없습니다' }),
  },
  {
    name: '검수',
    open: () => {
      vi.mocked(getConversion).mockResolvedValue(conversion({ status: 'done' }))
      renderAt(REVIEW_WITH_SOURCE)
    },
    settle: () => screen.findByRole('heading', { name: '쉬운 글 확인' }),
  },
  {
    // 위 「검수」 픽스처는 `segment_map: null`이라 옛 단일 textarea 경로만 훑는다 —
    // `SegmentedResultEditor`와 목록 모드 `SourceTextPanel`은 이 스윕에 한 번도
    // 들어오지 않았다(MEDIUM 리뷰). 대응표가 있는 검수 화면을 따로 둬서 단위별
    // 접근 가능한 이름·aria 참조·라이브 영역 규칙이 이 DOM에도 똑같이 적용되는지 잰다.
    name: '검수 (문단 대응표)',
    open: () => {
      vi.mocked(getConversion).mockResolvedValue(
        conversion({
          easy_text: '3월 2일부터 신청할 수 있어요.\n주민센터로 가세요.\n자세한 안내가 이어집니다.',
          segment_map: segmentMap({
            source_unit_count: 4,
            units: [
              segmentMapUnit({ easy_unit_index: 0, source_unit_indexes: [0], confidence: 'high' }),
              segmentMapUnit({ easy_unit_index: 1, source_unit_indexes: [3], confidence: 'high' }),
              segmentMapUnit({ easy_unit_index: 2, source_unit_indexes: [], confidence: 'low' }),
            ],
            // 「이미 통과」 배지·경고(계획 §11)의 aria-describedby 참조도 이 스윕이
            // 훑도록 원본 단위 하나를 통과 목록에 둔다.
            compliant_source_units: [0],
            // P0-4 S8 — 표 칸 run 하나(1·2번째 줄)를 넣어 구조 배지·그룹(role="group")·
            // 구조 aria-describedby 노트도 이 스윕이 훑게 한다.
            source_unit_kinds: ['body', 'table_cell', 'table_cell', 'body'],
          }),
        }),
      )
      renderAt({
        pathname: '/conversions/c1',
        state: {
          sourceText: '3월 2일부터 신청할 수 있습니다.\n구분\n금액\n주민센터를 방문해 주세요.',
        },
      })
    },
    // 대응표 화면이 다 그려진 뒤 사전 팝업(TermLookupPopover)도 한 번 띄운다 —
    // 그래야 이 스윕(랜드마크·제목 순서·aria 참조·라이브 영역 중복)이 그 DOM도 함께
    // 훑는다(MEDIUM 리뷰). 결과 단위 textarea에서 두 글자를 선택하고 디바운스가
    // 끝날 때까지 기다린다(이 파일은 가짜 타이머를 쓰지 않으므로 실제 250ms를 기다린다).
    settle: async () => {
      const heading = await screen.findByRole('heading', { name: '쉬운 글 확인' })
      vi.mocked(lookupTerm).mockResolvedValue({
        query: '3월',
        candidates: [
          {
            term: '3월',
            easy_term: '3월',
            strategy: 'keep',
            risk: 'none',
            definition: '월을 가리키는 말',
            caution: null,
            tags: [],
            examples: [],
            match_kind: 'exact',
            applicable: false,
          },
        ],
        dictionary: { name: '쉬운 말 사전', license: 'CC-BY', schema_version: '1.0.0' },
      })
      fireEvent.click(screen.getByRole('button', { name: '문단별 상세 비교' }))
      const textarea = screen.getByLabelText(
        '쉬운 글 단위 1, 원본 1번째 문단에 대응',
      ) as HTMLTextAreaElement
      textarea.focus()
      textarea.setSelectionRange(0, 2)
      fireEvent.mouseUp(textarea)
      // 이 파일은 axe 실측을 위해 실제 타이머를 쓴다(가짜 타이머로 바꾸지 않는다).
      // 250ms 디바운스 + 조회 왕복이 기본 1000ms 타임아웃 안에 못 들어가 부하가 걸린
      // CI 러너에서 한 번 실패했다(PR #49, 2026-09-06) — 타임아웃만 5s로 늘려 흡수한다.
      await screen.findByRole('dialog', { name: '쉬운 말 후보' }, { timeout: 5000 })
      return heading
    },
  },
  {
    // 재변환 후보 카드(계획 §4 결정 3, §6 S5) — 원문 패널의 「다시 변환」 버튼을 눌러
    // 카드를 한 번 띄운 채로 스윕한다. 이 카드는 조건에 따라 그 자리에서 나타나고
    // 사라지는 DOM이라(팝업이 아니다) 다른 화면과 같은 규칙(랜드마크·제목 순서·라이브
    // 영역 중복)을 지키는지 여기서만 잰다.
    name: '검수 (재변환 후보 카드)',
    open: () => {
      vi.mocked(getConversion).mockResolvedValue(
        conversion({
          easy_text: '3월 2일부터 신청할 수 있어요.\n주민센터로 가세요.',
          segment_map: segmentMap({
            source_unit_count: 2,
            units: [
              segmentMapUnit({ easy_unit_index: 0, source_unit_indexes: [0], confidence: 'high' }),
              segmentMapUnit({ easy_unit_index: 1, source_unit_indexes: [1], confidence: 'high' }),
            ],
          }),
        }),
      )
      renderAt({
        pathname: '/conversions/c1',
        state: {
          sourceText: '3월 2일부터 신청할 수 있습니다.\n주민센터를 방문해 주세요.',
        },
      })
    },
    settle: async () => {
      const heading = await screen.findByRole('heading', { name: '쉬운 글 확인' })
      const fingerprint = await computeEasyTextFingerprint(
        '3월 2일부터 신청할 수 있어요.\n주민센터로 가세요.',
      )
      vi.mocked(reconvertUnit).mockResolvedValue({
        candidate_text: '3월 2일부터 신청할 수 있습니다.',
        source_unit_index: 0,
        easy_unit_indexes: [0],
        easy_text_fingerprint: fingerprint,
        llm_calls_used: 1,
        remaining_call_budget: 19,
      })
      fireEvent.click(screen.getByRole('button', { name: '문단별 상세 비교' }))
      fireEvent.click(screen.getByLabelText('원본 1번째 문단 다시 변환'))
      await screen.findByRole('button', { name: '바꾸기' })
      return heading
    },
  },
  {
    // §9 «원문을 불러오지 못함»은 로딩·빈 상태와 다른 화면이다 — 접근성도 따로 재야 한다.
    name: '검수 (원문 불러오기 실패)',
    open: () => {
      vi.mocked(getConversion).mockResolvedValue(conversion({ status: 'done' }))
      vi.mocked(getDocumentSource).mockRejectedValue(new ApiError(404, '문서를 찾을 수 없습니다.'))
      renderAt('/conversions/c1')
    },
    settle: () => screen.findByRole('heading', { name: '원문을 불러오지 못함' }),
  },
  {
    name: '변환 기록',
    open: () => renderAt('/history'),
    settle: () => screen.findByText('재난지원금 안내'),
  },
  {
    name: '플랜·사용량',
    open: () => {
      vi.mocked(getWorkspaceUsage).mockResolvedValue(workspaceUsage())
      renderAt('/usage')
    },
    settle: () => screen.findByText('2크레딧 사용'),
  },
  {
    // 카드 등록이 실패해 결제 콜백이 돌려보낸 자리 — 안내가 초점을 가져가는 화면도 함께 잰다.
    name: '플랜·사용량 (카드 등록 실패 안내)',
    open: () => {
      vi.mocked(getWorkspaceUsage).mockResolvedValue(workspaceUsage())
      renderAt({
        pathname: '/usage',
        state: { notice: '카드 등록이 완료되지 않았습니다. 다시 시도해 주세요.' },
      })
    },
    settle: () => screen.findByRole('alert'),
  },
  {
    name: '찾을 수 없는 화면',
    open: () => renderAt('/없는-주소'),
    settle: () => screen.findByRole('heading', { name: '찾을 수 없는 화면입니다' }),
  },
  // 화면별로 처음 조회를 늦추므로 직접 링크로 모든 관리자 화면의 DOM을 따로 검사한다.
  ...[
    ['', '관리 개요'],
    ['metrics', '월별 지표'],
    ['operations', '처리할 일'],
    ['notifications', '메일'],
    ['invoices', '세금계산서'],
    ['workspaces', '워크스페이스'],
    ['retained-transactions', '보존 거래'],
    ['feedback', '사용자 의견'],
    ['errors', '오류'],
    ['announcements', '공지'],
  ].map(([tab, title]) => ({
    name: `관리자 (${title})`,
    open: () => {
      const entry = tab ? `/admin?tab=${tab}` : '/admin'
      window.history.replaceState({}, '', entry)
      renderAt(entry, 'authenticated', ADMIN_USER)
    },
    settle: async () => {
      await screen.findByRole('heading', { name: title, level: 1 })
      if (tab === '' || tab === 'metrics') {
        await screen.findByText('집계 기준 시각')
      }
      if (tab === '') {
        await screen.findByText('확인이 필요한 작업이 없습니다.')
      }
    },
  })),
]

/** 화면을 열고 다 그려질 때까지 기다린다. */
async function openScreen(screenName: string): Promise<void> {
  const target = SCREENS.find((entry) => entry.name === screenName)
  if (target === undefined) {
    throw new Error(`모르는 화면이다: ${screenName}`)
  }
  target.open()
  await target.settle()
}

/**
 * 문서 전체의 머리말(`banner`)인 `<header>`.
 *
 * `screen.getByRole('banner')` 를 쓰지 않는다. Testing Library 가 쓰는 역할 표는
 * `<header>` 를 **무조건** `banner` 로 옮기는데, HTML-AAM 은 `article`·`aside`·`main`·
 * `nav`·`section` **안에 있는** `<header>` 는 `banner` 가 아니라고 못박는다. 실제 브라우저는
 * 명세대로 동작하므로(`e2e/a11y.spec.ts` 가 크롬에서 같은 것을 1개로 잰다), 여기서 도구의
 * 넓은 매핑을 그대로 믿으면 `PageHeader` 의 화면 제목 머리말이 «두 번째 banner» 로 잡혀
 * 있지도 않은 결함을 고치게 된다. 그래서 스코프 규칙을 직접 적용한다.
 */
function pageBanners(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('header')).filter(
    (element) => element.closest('article, aside, main, nav, section') === null,
  )
}

/** 문서에 그려진 제목을 DOM 순서대로. 낭독기 목차가 보는 것과 같은 순서다. */
function headingOutline(): { level: number; text: string }[] {
  return Array.from(document.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6')).map(
    (element) => ({
      level: Number(element.tagName.slice(1)),
      text: (element.textContent ?? '').replace(/\s+/g, ' ').trim(),
    }),
  )
}

/**
 * 요소의 접근 가능한 이름을 «있는지 없는지» 판정할 만큼만 구한다.
 *
 * `dom-accessibility-api` 를 직접 부르지 않는다 — 그것은 이 저장소가 선언한 의존성이
 * 아니라 Testing Library 가 끌고 온 것이라, 그것에 기대면 남의 잠금 파일에 우리 검증이
 * 매달린다. 여기서 필요한 것은 정확한 이름 계산이 아니라 «이름이 하나라도 붙어 있는가»다.
 */
function accessibleName(element: HTMLElement): string {
  const labelledBy = element.getAttribute('aria-labelledby')
  if (labelledBy !== null) {
    const text = labelledBy
      .split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent ?? '')
      .join(' ')
      .trim()
    if (text !== '') {
      return text
    }
  }
  const ariaLabel = element.getAttribute('aria-label')?.trim()
  if (ariaLabel !== undefined && ariaLabel !== '') {
    return ariaLabel
  }
  const id = element.getAttribute('id')
  if (id !== null) {
    const label = document.querySelector<HTMLElement>(`label[for="${CSS.escape(id)}"]`)
    const text = label?.textContent?.trim() ?? ''
    if (text !== '') {
      return text
    }
  }
  const wrapping = element.closest('label')?.textContent?.trim() ?? ''
  if (wrapping !== '') {
    return wrapping
  }
  return element.getAttribute('title')?.trim() ?? element.textContent?.trim() ?? ''
}

/** 화면 안의 모든 폼 컨트롤. 숨김(`hidden` 속성)은 접근성 트리에 없으므로 뺀다. */
function formControls(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('input, select, textarea')).filter(
    (element) => element.closest('[hidden]') === null,
  )
}

/** `aria-labelledby`·`aria-describedby` 가 가리키는 모든 id 참조. */
function ariaReferences(): { attribute: string; id: string; from: string }[] {
  const references: { attribute: string; id: string; from: string }[] = []
  for (const attribute of ['aria-labelledby', 'aria-describedby', 'aria-controls']) {
    for (const element of document.querySelectorAll<HTMLElement>(`[${attribute}]`)) {
      for (const id of (element.getAttribute(attribute) ?? '').split(/\s+/).filter(Boolean)) {
        references.push({ attribute, id, from: element.tagName.toLowerCase() })
      }
    }
  }
  return references
}

/** 낭독되는 라이브 영역의 문장. `role=status`·`role=alert`·`aria-live` 를 모두 본다. */
function liveRegionTexts(): string[] {
  return Array.from(
    document.querySelectorAll<HTMLElement>('[role="status"], [role="alert"], [aria-live]'),
  )
    .map((element) => (element.textContent ?? '').replace(/\s+/g, ' ').trim())
    .filter((text) => text !== '')
}

beforeEach(() => {
  window.history.replaceState({}, '', '/')
  vi.mocked(listAdminOperations).mockResolvedValue({
    items: [],
    total: 0,
    page: 1,
    size: 20,
    counts: {},
  })
  const emptyAdminPage = { items: [], page: 1, size: 20, total: 0 }
  vi.mocked(listAdminWorkspaces).mockResolvedValue(
    adminWorkspaceListResponse({ items: [adminWorkspaceSummary()] }),
  )
  vi.mocked(listAdminInvoiceRequests).mockResolvedValue(emptyAdminPage)
  vi.mocked(listAdminFeedback).mockResolvedValue(emptyAdminPage)
  vi.mocked(listAdminNotifications).mockResolvedValue(emptyAdminPage)
  vi.mocked(listAdminRetainedTransactions).mockResolvedValue({ ...emptyAdminPage, page: 0 })
  vi.mocked(readAdminErrors).mockResolvedValue({ counts: [], recent: [], provider_failures: [] })
  vi.mocked(listAdminAnnouncements).mockResolvedValue({ items: [] })
  vi.mocked(listAdminErrorEvents).mockResolvedValue({ items: [], total: 0, page: 1, size: 20 })
  vi.mocked(getSubscription).mockResolvedValue({
    mock_enabled: false,
    plans: [],
    subscription: null,
    payments: [],
  })
  vi.mocked(listDocuments).mockResolvedValue({
    items: [documentItem()],
    limit: 20,
    offset: 0,
    has_more: false,
  })
  vi.mocked(getConversion).mockResolvedValue(conversion({ status: 'done' }))
  vi.mocked(getDocumentSource).mockResolvedValue(documentSource())
  vi.mocked(getWorkspaceCredits).mockResolvedValue(
    workspaceCredits({
      allowance: 50,
      cycle_started_at: '2026-09-03T06:24:30Z',
      cycle_ends_at: '2099-10-03T06:24:30Z',
    }),
  )
  vi.mocked(listInvoiceRequests).mockResolvedValue({ items: [] })
  vi.mocked(listActiveAnnouncements).mockResolvedValue({ items: [] })
})

afterEach(() => {
  // 먼저 화면을 내리고 조회 효과를 중단한 뒤 모의 응답을 정리한다.
  cleanup()
  vi.mocked(listDocuments).mockReset()
  vi.mocked(getConversion).mockReset()
  vi.mocked(getDocumentSource).mockReset()
  vi.mocked(lookupTerm).mockReset()
  vi.mocked(reconvertUnit).mockReset()
  vi.mocked(getWorkspaceUsage).mockReset()
  vi.mocked(getWorkspaceCredits).mockReset()
  vi.mocked(getSubscription).mockReset()
  vi.mocked(listInvoiceRequests).mockReset()
  vi.mocked(listActiveAnnouncements).mockReset()
  vi.mocked(listAdminWorkspaces).mockReset()
  vi.mocked(listAdminInvoiceRequests).mockReset()
  vi.mocked(readAdminErrors).mockReset()
  vi.mocked(listAdminAnnouncements).mockReset()
  vi.mocked(listAdminFeedback).mockReset()
  vi.mocked(listAdminNotifications).mockReset()
  vi.mocked(listAdminRetainedTransactions).mockReset()
  vi.mocked(readAdminMetrics).mockReset()
})

describe('①  랜드마크와 건너뛰기 링크', () => {
  it('관리 개요의 메뉴와 별도 본문 바로가기 대상이 연결되어 있다', async () => {
    await openScreen('관리자 (관리 개요)')
    expect(screen.getByRole('navigation', { name: '관리자 메뉴' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '관리 개요' })).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('link', { name: '관리자 본문 바로가기' })).toHaveAttribute(
      'href',
      '#' + screen.getByRole('heading', { name: '관리 개요', level: 1 }).id,
    )
  })

  it.each(SCREENS.map((entry) => entry.name))(
    '%s 화면에 banner·main 랜드마크와 본문 건너뛰기 링크가 있다',
    async (name) => {
      await openScreen(name)

      expect(pageBanners()).toHaveLength(1)
      const main = screen.getByRole('main')
      expect(main).toBeInTheDocument()

      // 건너뛰기 링크가 실제로 main 을 가리켜야 «건너뛰기»가 성립한다. 예전에 이
      // 저장소에서 문제가 됐던 축은 아니지만, id 를 바꾸면 조용히 끊어지는 연결이다.
      const skip = screen.getByRole('link', { name: '본문으로 건너뛰기' })
      expect(skip.getAttribute('href')).toBe(`#${main.id}`)
    },
  )
})

describe('②  제목 순서', () => {
  it.each(SCREENS.map((entry) => entry.name))(
    '%s 화면의 제목은 h1 하나로 시작하고 단계를 건너뛰지 않는다',
    async (name) => {
      await openScreen(name)
      const outline = headingOutline()

      expect(outline.length).toBeGreaterThan(0)
      // h1 은 정확히 하나다 — 둘이면 «이 화면이 무엇인가»가 둘로 갈린다.
      expect(outline.filter((heading) => heading.level === 1)).toHaveLength(1)
      // 그리고 그것이 첫 제목이다. 본문이 h2 로 시작하면 낭독기 목차의 뿌리가 없다.
      expect(outline[0]?.level).toBe(1)

      // 단계를 건너뛰지 않는다(h1 → h3 금지).
      for (let index = 1; index < outline.length; index += 1) {
        const previous = outline[index - 1]
        const current = outline[index]
        if (previous === undefined || current === undefined) {
          continue
        }
        expect(
          current.level - previous.level,
          `‘${previous.text}’(h${previous.level}) 다음에 ‘${current.text}’(h${current.level})가 온다`,
        ).toBeLessThanOrEqual(1)
      }
    },
  )
})

describe('③  입력과 오류의 프로그램적 연결', () => {
  it.each(SCREENS.map((entry) => entry.name))(
    '%s 화면의 모든 입력에 접근 가능한 이름이 있다',
    async (name) => {
      await openScreen(name)

      for (const control of formControls()) {
        expect(
          accessibleName(control),
          `${control.tagName.toLowerCase()}#${control.id || '(id 없음)'} 에 이름이 없다`,
        ).not.toBe('')
      }
    },
  )

  it.each(SCREENS.map((entry) => entry.name))(
    '%s 화면의 aria 참조가 실재하는 요소를 가리킨다',
    async (name) => {
      await openScreen(name)

      for (const reference of ariaReferences()) {
        expect(
          document.getElementById(reference.id),
          `${reference.from}[${reference.attribute}] 가 없는 id ‘${reference.id}’ 를 가리킨다`,
        ).not.toBeNull()
      }
    },
  )
})

describe('④  상태 변경 낭독 — 같은 문장을 두 번 읽지 않는다', () => {
  it.each(SCREENS.map((entry) => entry.name))(
    '%s 화면에 같은 문장을 가진 라이브 영역이 둘 이상 있지 않다',
    async (name) => {
      await openScreen(name)
      const texts = liveRegionTexts()

      expect(new Set(texts).size, `중복 낭독: ${texts.join(' / ')}`).toBe(texts.length)
    },
  )

  it('변환 진행 화면의 라이브 영역은 하나다 — 단계 목록은 스스로 알리지 않는다', async () => {
    await openScreen('변환 진행')

    // 단계 목록까지 live 로 두면 «쉬운 글로 바꾸고 있습니다»와 «진행 중»이 겹쳐 읽힌다.
    expect(screen.getAllByRole('status')).toHaveLength(1)
    expect(screen.getByRole('list', { name: '변환 단계' })).not.toHaveAttribute('aria-live')
  })
})

describe('⑥  검수 2열의 DOM 읽기 순서', () => {
  it('원문 패널이 결과 패널보다 DOM 에서 먼저 온다', async () => {
    await openScreen('검수')

    const source = screen.getByLabelText('원본 (읽기 전용)')
    const result = screen.getByLabelText('쉬운 글 결과 (고칠 수 있습니다)')

    expect(source.compareDocumentPosition(result)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })
})

describe('⑦  탭으로 갈린 좁은 화면에서도 원문이 먼저다', () => {
  it('탭 줄과 패널 모두 원문 다음 결과 순서다', async () => {
    // 좁은 화면이라고 답하는 matchMedia 를 꽂아야 탭이 만들어진다(2열에서는 탭이 없다).
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    }))
    vi.mocked(getConversion).mockResolvedValue(conversion({ status: 'done' }))
    renderAt(REVIEW_WITH_SOURCE)
    await screen.findByRole('heading', { name: '쉬운 글 확인' })

    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['원문', '쉬운 글'])

    // 탭이 가리키는 패널의 DOM 순서도 같아야 한다 — 탭 줄만 맞추고 패널을 뒤집으면
    // 낭독기로 훑는 사용자는 결과를 먼저 읽는다(§11).
    const panels = screen.getAllByRole('tab').map((tab) => {
      const id = tab.getAttribute('aria-controls') ?? ''
      const panel = document.getElementById(id)
      if (panel === null) {
        throw new Error(`탭이 없는 패널을 가리킨다: ${id}`)
      }
      return panel
    })
    const [source, result] = panels
    expect(source?.compareDocumentPosition(result as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)

    vi.unstubAllGlobals()
  })
})

describe('⑧  스켈레톤은 하나의 로딩 상태 이름만 준다', () => {
  it('블록마다 낭독되지 않고 이름이 한 번만 붙는다', async () => {
    await openScreen('변환 진행')

    const skeleton = screen.getByRole('img', {
      name: '검수 화면 미리보기입니다. 결과를 준비하고 있습니다.',
    })
    // `role="img"` 는 자식을 표현 전용으로 만든다 — 안쪽 블록에 이름이 더 붙어 있으면
    // 그 약속이 깨진 것이다.
    expect(skeleton.querySelectorAll('[aria-label], [role]')).toHaveLength(0)
  })
})

describe('⑨  아이콘 전용 버튼의 접근 가능한 이름', () => {
  it.each(SCREENS.map((entry) => entry.name))(
    '%s 화면의 모든 버튼과 링크에 이름이 있다',
    async (name) => {
      await openScreen(name)

      const controls = Array.from(document.querySelectorAll<HTMLElement>('button, a[href]')).filter(
        (element) => element.closest('[hidden]') === null,
      )
      expect(controls.length).toBeGreaterThan(0)

      for (const control of controls) {
        expect(
          accessibleName(control),
          `${control.tagName.toLowerCase()}.${control.className.split(' ')[0] ?? ''} 에 이름이 없다`,
        ).not.toBe('')
      }
    },
  )
})

describe('검수 화면의 저장 상태', () => {
  it('저장 성공은 상태 라벨과 안내 문구로 두 번 낭독되지 않는다', async () => {
    await openScreen('검수')

    // 저장 전에도 저장 상태는 라이브 영역 하나로만 말한다.
    await waitFor(() => {
      expect(screen.getAllByRole('status')).toHaveLength(1)
    })
    expect(screen.getByRole('status')).toHaveTextContent('저장 전')
  })
})
