import { expect, test, type Locator, type Page, type Route } from '@playwright/test'

import { API_BASE_URL, TOKEN_KEY, scrollThroughReveals } from './support/app'

const THEME_STORAGE_KEY = 'easy-doc-theme'
const WORKSPACE_ID = 'theme-workspace'
const DOCUMENT_ID = 'theme-document'
const CONVERSION_ID = 'theme-conversion'

type Theme = 'light' | 'dark' | 'system'

const USER = {
  id: 'theme-user',
  email: 'theme-e2e@example.test',
  email_verified: true,
  phone_verified: true,
  identities: [],
  has_password: true,
  is_admin: true,
}

const WORKSPACE = {
  id: WORKSPACE_ID,
  name: '테마 확인용 작업 공간',
  created_at: '2026-09-28T00:00:00Z',
  document_count: 1,
}

const CREDITS = {
  workspace_id: WORKSPACE_ID,
  balance: 100,
  reserved: 0,
  available: 100,
  enforced: true,
  transactions: [],
  signup_grant_skipped: false,
  allowance: 100,
  cycle_started_at: '2026-09-01T00:00:00Z',
  cycle_ends_at: '2026-10-01T00:00:00Z',
}

const DOCUMENT = {
  id: DOCUMENT_ID,
  title: '테마 확인 문서',
  source_format: 'text',
  char_count: 24,
  created_at: '2026-09-28T00:00:00Z',
  retention_expires_at: '2026-10-28T00:00:00Z',
  conversion_id: CONVERSION_ID,
  status: 'done',
  reviewed_at: null,
  feedback_submitted_at: null,
}

const CONVERSION = {
  id: CONVERSION_ID,
  document_id: DOCUMENT_ID,
  status: 'done',
  reading_level: 'grade_5_6',
  source_format: 'text',
  export_format: 'txt',
  export_format_choices: [],
  format_preservation: { status: 'not_applicable', details: [] },
  easy_text: '쉽게 읽을 수 있는 테스트 문장입니다.',
  edited_text: null,
  reviewed_at: null,
  feedback_submitted_at: null,
  model: null,
  provider_name: null,
  input_tokens: null,
  output_tokens: null,
  failure_code: null,
  segment_map: null,
  content_revision: 1,
  review_capabilities: {
    explanations: false,
    illustrations: false,
    review_history: false,
    table_relations: false,
    focused_review: false,
    illustration_suggestions: false,
    action_guide: false,
  },
}

const SUBSCRIPTION = {
  mock_enabled: false,
  toss_enabled: false,
  plans: [],
  subscription: null,
  payments: [],
}

const USAGE = {
  documents: 1,
  characters: 24,
  credits: 0.1,
  llm_calls: 1,
  input_tokens: 10,
  output_tokens: 10,
  estimated_cost_usd: null,
  cost_unknown_calls: 1,
  failed_calls: 0,
  by_purpose: [],
}

const ADMIN_WORKSPACE = {
  workspace_id: WORKSPACE_ID,
  name: '테마 확인용 작업 공간',
  owner_email: 'theme-owner@example.test',
  created_at: '2026-09-28T00:00:00Z',
  credit_balance: 100,
  credit_reserved: 10,
  credit_available: 90,
  month_documents: 4,
  month_credits: 12.5,
  month_cost_usd: null,
  selected_month: {
    month: '2026-12',
    credits: 12.5,
    paid_krw: 99_000,
    refunded_krw: 1_000,
    recent_events: [],
  },
}

const ADMIN_OPERATIONS = [
  {
    id: 'theme-pending-refund',
    kind: 'refund',
    state: 'manual_review',
    environment: 'toss_live',
    workspace_id: WORKSPACE_ID,
    workspace_name: ADMIN_WORKSPACE.name,
    created_at: '2026-12-14T13:14:00Z',
    severity: 2,
    next_action: '이전 요청 결과 조회',
  },
  {
    id: 'theme-invoice',
    kind: 'invoice',
    state: 'requested',
    environment: null,
    workspace_id: WORKSPACE_ID,
    workspace_name: ADMIN_WORKSPACE.name,
    created_at: '2026-12-13T10:00:00Z',
    severity: 1,
    next_action: '세금계산서 확인',
  },
]

const ADMIN_METRIC_MONTHS = [
  {
    month: '2026-12',
    paid_krw: 99_000,
    refunded_krw: 1_000,
    test_paid_krw: 4_000,
    test_refunded_krw: 500,
    unknown_environment_paid_krw: 6_000,
    unknown_environment_refunded_krw: 500,
    consumed: 12.5,
    documents: 4,
    known_cost_usd: null,
    unknown_cost_calls: 3,
  },
  {
    month: '2026-11',
    paid_krw: 50_000,
    refunded_krw: 0,
    test_paid_krw: 2_000,
    test_refunded_krw: 0,
    unknown_environment_paid_krw: 0,
    unknown_environment_refunded_krw: 0,
    consumed: 7.5,
    documents: 2,
    known_cost_usd: '0.12',
    unknown_cost_calls: 1,
  },
  {
    month: '2026-10',
    paid_krw: 0,
    refunded_krw: 0,
    test_paid_krw: 0,
    test_refunded_krw: 0,
    unknown_environment_paid_krw: 0,
    unknown_environment_refunded_krw: 0,
    consumed: 0,
    documents: 0,
    known_cost_usd: '0',
    unknown_cost_calls: 0,
  },
]

const ADMIN_METRICS = {
  month: '2026-12',
  timezone: 'Asia/Seoul',
  as_of: '2026-12-14T14:32:00+09:00',
  workspace_id: null,
  unknown_date_paid_krw: 2_000,
  unknown_date_refund_krw: 500,
  test_unknown_date_paid_krw: 3_000,
  test_unknown_date_refund_krw: 1_000,
  unknown_environment_unknown_date_paid_krw: 0,
  unknown_environment_unknown_date_refund_krw: 0,
  months: ADMIN_METRIC_MONTHS,
  items: [
    {
      workspace_id: WORKSPACE_ID,
      workspace_name: ADMIN_WORKSPACE.name,
      consumed: 12.5,
      documents: 4,
      known_cost_usd: null,
      unknown_cost_calls: 3,
    },
  ],
  page: 1,
  size: 20,
  total: 1,
}

const ADMIN_MONTHLY_SUMMARY = (month: string) => ({
  workspace_id: WORKSPACE_ID,
  month,
  timezone: 'Asia/Seoul',
  is_current_month: month === '2026-12',
  current: {
    balance: 100,
    reserved: 10,
    available: 90,
    allowance: 200,
    cycle_started_at: '2026-12-01T00:00:00Z',
    cycle_ends_at: '2027-01-01T00:00:00Z',
    subscription_status: 'active',
    as_of: '2026-12-14T14:32:00+09:00',
    revision: 1,
  },
  credits: {
    opening: 100,
    granted: 20,
    consumed: 12.5,
    expired: 0,
    adjustment: 0,
    cycle_net: 0,
    closing: 107.5,
    reserved: 10,
    available: 97.5,
    legacy_cycle_count: 0,
  },
  usage: {
    documents: 4,
    input_tokens: 1000,
    output_tokens: 500,
    known_cost_usd: null,
    unknown_cost_calls: 3,
    credits_by_reason: { conversion: 12.5 },
    estimated_legacy_credits: 0,
  },
  payments: {
    paid_krw: 99_000,
    refunded_krw: 1_000,
    net_krw: 98_000,
    test_paid_krw: 4_000,
    test_refunded_krw: 500,
    unknown_date_refund_krw: 500,
    unknown_date_paid_krw: 2_000,
    test_unknown_date_paid_krw: 3_000,
    test_unknown_date_refund_krw: 1_000,
  },
  completeness: {
    ledger_matches_account: true,
    monthly_equation_matches: true,
    warnings: [],
  },
})

function json(route: Route, body: unknown, status = 200): Promise<void> {
  return route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify(body),
  })
}

/**
 * Keep this suite independent of the Kotlin stack. Every request to the configured API origin
 * is fulfilled here, including unknown paths, so a missing fixture cannot silently reach a real
 * service, payment provider, or LLM.
 */
async function mockApi(page: Page): Promise<void> {
  await page.route('**/*', async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin !== new URL(API_BASE_URL).origin) {
      await route.continue()
      return
    }

    const path = url.pathname
    if (path === '/auth/me') {
      await json(route, USER)
      return
    }
    if (path === '/workspaces' && request.method() === 'GET') {
      await json(route, { items: [WORKSPACE] })
      return
    }
    if (path === '/announcements/active') {
      await json(route, { items: [] })
      return
    }
    if (path === '/admin/metrics') {
      const month = url.searchParams.get('month') ?? ADMIN_METRICS.month
      const workspaceId = url.searchParams.get('workspace_id')
      const items = workspaceId
        ? ADMIN_METRICS.items.filter((item) => item.workspace_id === workspaceId)
        : ADMIN_METRICS.items
      await json(route, {
        ...ADMIN_METRICS,
        month,
        workspace_id: workspaceId,
        items,
        page: Number(url.searchParams.get('page') ?? 1),
        size: Number(url.searchParams.get('size') ?? 20),
        total: items.length,
      })
      return
    }
    if (path === '/documents' && request.method() === 'GET') {
      await json(route, { items: [DOCUMENT], limit: 20, offset: 0, has_more: false })
      return
    }
    if (path === `/documents/${DOCUMENT_ID}/source`) {
      await json(route, {
        document_id: DOCUMENT_ID,
        source_format: 'text',
        char_count: 24,
        source_text: '원문을 확인하기 위한 테스트 문장입니다.',
        tables: null,
      })
      return
    }
    if (path === `/conversions/${CONVERSION_ID}`) {
      await json(route, CONVERSION)
      return
    }
    if (path.endsWith('/credits')) {
      await json(route, CREDITS)
      return
    }
    if (path.endsWith('/usage')) {
      await json(route, USAGE)
      return
    }
    if (path.endsWith('/invoice-requests')) {
      await json(route, { items: [] })
      return
    }
    if (path.endsWith('/subscription')) {
      await json(route, SUBSCRIPTION)
      return
    }
    if (path === '/admin/operations') {
      const kind = url.searchParams.get('kind')
      const state = url.searchParams.get('state')
      const environment = url.searchParams.get('environment')
      const severity = url.searchParams.get('severity')
      const items = ADMIN_OPERATIONS.filter(
        (item) =>
          (!kind || item.kind === kind) &&
          (!state || item.state === state) &&
          (!environment || item.environment === environment) &&
          (!severity || String(item.severity) === severity),
      )
      await json(route, {
        items,
        page: Number(url.searchParams.get('page') ?? 1),
        size: Number(url.searchParams.get('size') ?? 20),
        total: items.length,
        counts: Object.fromEntries(
          [...new Set(items.map((item) => item.kind))].map((itemKind) => [
            itemKind,
            items.filter((item) => item.kind === itemKind).length,
          ]),
        ),
        review_count: items.filter((item) => item.severity === 2).length,
      })
      return
    }
    if (['/admin/notifications', '/admin/errors/events'].includes(path)) {
      await json(route, { items: [], page: 1, size: 20, total: 0, counts: {} })
      return
    }
    if (path === `/admin/workspaces/${WORKSPACE_ID}/monthly-summary`) {
      await json(route, ADMIN_MONTHLY_SUMMARY(url.searchParams.get('month') ?? '2026-12'))
      return
    }
    if (path === `/admin/workspaces/${WORKSPACE_ID}/monthly-history`) {
      await json(route, {
        workspace_id: WORKSPACE_ID,
        year: Number(url.searchParams.get('year') ?? 2026),
        timezone: 'Asia/Seoul',
        items: ['2026-12', '2026-11', '2026-10'].map(ADMIN_MONTHLY_SUMMARY),
      })
      return
    }
    if (path === `/admin/workspaces/${WORKSPACE_ID}/credit-transactions`) {
      await json(route, { items: [], page: 1, size: 20, total: 0 })
      return
    }
    if (path === `/admin/workspaces/${WORKSPACE_ID}/payments`) {
      await json(route, { items: [], page: 1, size: 20, total: 0 })
      return
    }
    if (path === `/admin/workspaces/${WORKSPACE_ID}/billing`) {
      await json(route, { revision: 1, orders: [], operations: [], actions: [], audit: [] })
      return
    }
    if (path === `/admin/workspaces/${WORKSPACE_ID}/billing/requests/theme-pending-refund`) {
      await json(route, {
        operation_id: 'theme-pending-refund',
        kind: 'refund',
        status: 'pending',
        created_at: '2026-12-14T13:14:00Z',
        updated_at: '2026-12-14T13:14:00Z',
      })
      return
    }
    if (path === `/admin/workspaces/${WORKSPACE_ID}`) {
      await json(route, {
        summary: ADMIN_WORKSPACE,
        transactions: [],
        invoice_requests: [],
        recent_conversions: [],
      })
      return
    }
    if (path === '/admin/workspaces') {
      const q = url.searchParams.get('q')?.toLowerCase() ?? ''
      const matches =
        !q ||
        ADMIN_WORKSPACE.name.toLowerCase().includes(q) ||
        ADMIN_WORKSPACE.owner_email.toLowerCase().includes(q)
      const items = matches ? [ADMIN_WORKSPACE] : []
      await json(route, {
        timezone: 'Asia/Seoul',
        current_month: '2026-12',
        items,
        page: Number(url.searchParams.get('page') ?? 1),
        size: Number(url.searchParams.get('size') ?? 20),
        total: items.length,
      })
      return
    }
    if (path === '/admin/invoice-requests') {
      await json(route, { items: [], page: 1, size: 20, total: 0 })
      return
    }
    if (path === '/admin/errors') {
      await json(route, { counts: [], recent: [], provider_failures: [] })
      return
    }
    if (path === '/admin/announcements') {
      await json(route, { items: [] })
      return
    }
    if (path === '/admin/feedback') {
      await json(route, { items: [], page: 1, size: 20, total: 0 })
      return
    }

    // Unknown API calls remain synthetic and explicit. This catches fixture drift in the test
    // output without allowing a network fallback.
    await json(
      route,
      { detail: `theme fixture has no response for ${request.method()} ${path}` },
      404,
    )
  })
}

async function seedAuthenticatedTheme(page: Page, theme: Theme = 'dark'): Promise<void> {
  await page.addInitScript(
    ({ tokenKey, themeKey, token, selectedTheme }) => {
      window.localStorage.setItem(tokenKey, token)
      window.localStorage.setItem(themeKey, selectedTheme)
    },
    {
      tokenKey: TOKEN_KEY,
      themeKey: THEME_STORAGE_KEY,
      token: 'theme-e2e-token',
      selectedTheme: theme,
    },
  )
}

async function setAdminE2ETime(page: Page): Promise<void> {
  await page.clock.setFixedTime(new Date('2026-12-14T14:32:00+09:00'))
}

const THEME_SWITCH_NAME = '다크 모드'

async function selectTheme(page: Page, theme: Exclude<Theme, 'system'>): Promise<void> {
  const visibleSwitch = page
    .getByRole('switch', { name: THEME_SWITCH_NAME })
    .filter({ visible: true })
  let openedSheet = false
  if ((await visibleSwitch.count()) === 0) {
    await page.getByRole('button', { name: '메뉴 열기', exact: true }).click()
    openedSheet = true
  }
  const control = visibleSwitch.first()
  const isDark = (await control.getAttribute('aria-checked')) === 'true'
  if (isDark !== (theme === 'dark')) {
    await control.click()
  }
  if (openedSheet) {
    await page.getByRole('button', { name: '메뉴 닫기', exact: true }).click()
  }
}

async function currentTheme(page: Page): Promise<string | null> {
  return page.locator('html').getAttribute('data-theme')
}

async function expectThemeSettled(
  page: Page,
  theme: Exclude<Theme, 'system'>,
  primaryAction: Locator,
  /**
   * 대표 행동의 기대 배경·글자색. 기본값은 전역 `--primary` 계열이다 — 랜딩처럼
   * 스코프 토큰(§6.8 `.landing-btn-primary`)을 쓰는 화면만 실제 토큰값을 넘긴다.
   */
  actionColors?: { background: string; foreground: string },
): Promise<void> {
  const colors =
    theme === 'dark'
      ? {
          background: 'rgb(28, 26, 20)',
          primary: 'rgb(245, 243, 236)',
          primaryForeground: 'rgb(22, 20, 15)',
        }
      : {
          background: 'rgb(245, 243, 239)',
          primary: 'rgb(17, 17, 17)',
          primaryForeground: 'rgb(255, 255, 255)',
        }
  const expectedAction = actionColors ?? {
    background: colors.primary,
    foreground: colors.primaryForeground,
  }
  await expect.poll(() => currentTheme(page)).toBe(theme)
  await expect(
    page.locator(`button[role="switch"][aria-label="${THEME_SWITCH_NAME}"]`).first(),
  ).toHaveAttribute('aria-checked', String(theme === 'dark'))
  await expect
    .poll(() => page.evaluate(() => getComputedStyle(document.body).backgroundColor))
    .toBe(colors.background)
  await expect
    .poll(() =>
      primaryAction.evaluate((element) => {
        const style = getComputedStyle(element)
        return { background: style.backgroundColor, color: style.color }
      }),
    )
    .toEqual({ background: expectedAction.background, color: expectedAction.foreground })
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const dimensions = await page.evaluate(() => ({
    clientWidth: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
  }))
  expect(
    dimensions.scrollWidth,
    `horizontal overflow: ${JSON.stringify(dimensions)}`,
  ).toBeLessThanOrEqual(dimensions.clientWidth + 1)
}

function channels(color: string): [number, number, number] {
  // Tailwind의 `bg-card/95` 같은 반투명 면은 color-mix(in oklab, …)로 계산되어
  // Chrome이 computed 값을 `oklab(L a b / α)`로 직렬화한다. 숫자만 뽑으면 L·a·b를
  // RGB로 오독하므로 여기서 sRGB로 변환한다(알파는 무시 — 걷기가 첫 불투명 조상을 고른다).
  if (color.startsWith('oklab(')) {
    return oklabToSrgbChannels(color)
  }
  const values = color
    .match(/[\d.]+/g)
    ?.map(Number)
    .slice(0, 3)
  if (values?.length !== 3 || values.some((value) => value === undefined)) {
    throw new Error(`RGB 색을 해석할 수 없습니다: ${color}`)
  }
  return values as [number, number, number]
}

function oklabToSrgbChannels(color: string): [number, number, number] {
  const values = color.match(/-?[\d.eE+-]+/g)?.map(Number)
  if (values === undefined || values.length < 3) {
    throw new Error(`oklab 색을 해석할 수 없습니다: ${color}`)
  }
  const [lightness, a, b] = values as [number, number, number]
  const lCube = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const mCube = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const sCube = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3
  const linear = [
    4.0767416621 * lCube - 3.3077115913 * mCube + 0.2309699292 * sCube,
    -1.2684380046 * lCube + 2.6097574011 * mCube - 0.3413193965 * sCube,
    -0.0041960863 * lCube - 0.7034186147 * mCube + 1.707614701 * sCube,
  ]
  return linear.map((channel) => {
    const clamped = Math.min(1, Math.max(0, channel))
    const encoded = clamped <= 0.0031308 ? 12.92 * clamped : 1.055 * clamped ** (1 / 2.4) - 0.055
    return Math.round(encoded * 255)
  }) as [number, number, number]
}

function luminance(color: string): number {
  const linear = channels(color).map((value) => {
    const channel = value / 255
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * linear[0]! + 0.7152 * linear[1]! + 0.0722 * linear[2]!
}

function contrastRatio(foreground: string, background: string): number {
  const first = luminance(foreground)
  const second = luminance(background)
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05)
}

interface MeasuredColors {
  foreground: string
  background: string
}

function readTextColors(locator: Locator): Promise<MeasuredColors> {
  return locator.evaluate((element) => {
    let current: HTMLElement | SVGElement | null = element
    let background = ''
    while (current !== null) {
      const candidate = getComputedStyle(current).backgroundColor
      if (candidate !== 'transparent' && candidate !== 'rgba(0, 0, 0, 0)') {
        background = candidate
        break
      }
      current = current.parentElement
    }
    return { foreground: getComputedStyle(element).color, background }
  })
}

function readBorderColors(locator: Locator): Promise<MeasuredColors> {
  return locator.evaluate((element) => {
    const style = getComputedStyle(element)
    return { foreground: style.borderTopColor, background: style.backgroundColor }
  })
}

/**
 * 테마를 바꾸면 색에 전환이 걸린 요소(`Button.tsx`, `LandingPage.tsx`, `ReviewEditor.tsx`,
 * `index.css`의 `.help-disclosure`)의 computed color가 두 테마 사이의 중간값을 지나간다.
 * `data-theme`만 확인하고 바로 읽으면 그 중간값을 재게 되어, 실제로는 대비가 충분한 색이
 * 1.5 같은 값으로 측정된다. 요소와 그 조상에 걸린 색 전환이 끝난 뒤에 읽는다. 무한 반복
 * 애니메이션(로딩 스피너)에 걸려 멈추지 않도록 끝이 정해진 `CSSTransition`만 기다리고,
 * 요소가 사라져 전환이 취소된 경우는 무시한다.
 */
async function settleColorTransitions(locator: Locator): Promise<void> {
  await locator.evaluate(async (element) => {
    const transitions: Promise<unknown>[] = []
    for (let node: Element | null = element; node !== null; node = node.parentElement) {
      for (const animation of node.getAnimations()) {
        if (animation instanceof CSSTransition) {
          transitions.push(animation.finished.catch(() => undefined))
        }
      }
    }
    await Promise.all(transitions)
  })
}

/**
 * 전환이 끝난 뒤에 읽어도 측정 시점이 한 번뿐이면 느린 CI에서 다시 어긋날 수 있어,
 * 기준을 넘길 때까지 다시 읽는다. 색 자체가 기준에 못 미치면 폴링이 만료되면서 실패한다.
 */
async function expectContrast(
  locator: Locator,
  minimum: number,
  read: (target: Locator) => Promise<MeasuredColors>,
): Promise<void> {
  await expect
    .poll(async () => {
      await settleColorTransitions(locator)
      const colors = await read(locator)
      if (colors.background === '') {
        throw new Error('배경색을 가진 조상을 찾지 못했습니다.')
      }
      return contrastRatio(colors.foreground, colors.background)
    })
    .toBeGreaterThanOrEqual(minimum)
}

async function expectTextContrast(locator: Locator, minimum = 4.5): Promise<void> {
  await expectContrast(locator, minimum, readTextColors)
}

async function expectBorderContrast(locator: Locator): Promise<void> {
  await expectContrast(locator, 3, readBorderColors)
}

async function expectFocusRing(locator: Locator, expectedRing: string): Promise<void> {
  // Establish keyboard modality before focusing; doing it afterwards can leave the browser's
  // default focus color in place even though the element already has DOM focus.
  await locator.page().keyboard.press('Shift')
  await locator.focus()
  await expect(locator).toBeFocused()
  await expect
    .poll(() => locator.evaluate((element) => getComputedStyle(element).outlineColor))
    .toBe(expectedRing)
  // 초점 링과 대비를 재는 조상 배경도 테마 전환 중에는 중간값이다.
  await settleColorTransitions(locator)
  const outline = await locator.evaluate((element) => {
    const style = getComputedStyle(element)
    let adjacent = element.parentElement
    let adjacentBackground = ''
    while (adjacent !== null) {
      const candidate = getComputedStyle(adjacent).backgroundColor
      if (candidate !== 'transparent' && candidate !== 'rgba(0, 0, 0, 0)') {
        adjacentBackground = candidate
        break
      }
      adjacent = adjacent.parentElement
    }
    return {
      focusVisible: element.matches(':focus-visible'),
      ringToken: getComputedStyle(document.documentElement).getPropertyValue('--ring').trim(),
      style: style.outlineStyle,
      width: style.outlineWidth,
      color: style.outlineColor,
      adjacentBackground,
    }
  })
  expect(outline.focusVisible).toBe(true)
  expect(outline.ringToken).not.toBe('')
  expect(outline.style).toBe('solid')
  expect(outline.width).toBe('3px')
  expect(outline.color).toBe(expectedRing)
  expect(outline.adjacentBackground).not.toBe('')
  expect(contrastRatio(outline.color, outline.adjacentBackground)).toBeGreaterThanOrEqual(3)
}

async function tabTo(page: Page, locator: Locator): Promise<void> {
  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (await locator.evaluate((element) => element === document.activeElement)) {
      return
    }
    await page.keyboard.press('Tab')
  }
  await expect(locator).toBeFocused()
}

test.describe('테마 디자인 브라우저 검증', () => {
  test('저장된 다크 테마를 첫 페인트 전에 복원한다', async ({ page }) => {
    await mockApi(page)
    await page.route('**/theme-init.js', async (route) => {
      const response = await route.fetch()
      const script = await response.text()
      await route.fulfill({
        response,
        body: `window.__themeScriptBeforeBody = document.body === null;\n${script}`,
      })
    })
    await page.addInitScript(
      ({ themeKey }) => {
        window.localStorage.setItem(themeKey, 'dark')
        const state = window as Window & {
          __themePrepaint?: string | null
          __themeScriptBeforeBody?: boolean | null
        }
        state.__themePrepaint = null
        state.__themeScriptBeforeBody = null
        const rememberBeforeReactPaint = (parent: Node): void => {
          if ((parent as HTMLElement).id === 'root' && state.__themePrepaint === null) {
            state.__themePrepaint = document.documentElement.getAttribute('data-theme')
          }
        }
        const appendChild = Node.prototype.appendChild
        Node.prototype.appendChild = function appendChildWithThemeCheck<T extends Node>(
          child: T,
        ): T {
          rememberBeforeReactPaint(this)
          return appendChild.call(this, child) as T
        }
        const insertBefore = Node.prototype.insertBefore
        Node.prototype.insertBefore = function insertBeforeWithThemeCheck<T extends Node>(
          child: T,
          reference: Node | null,
        ): T {
          rememberBeforeReactPaint(this)
          return insertBefore.call(this, child, reference) as T
        }
      },
      { themeKey: THEME_STORAGE_KEY },
    )

    await page.goto('/')
    await expect(page.locator('head > script[src="/theme-init.js"]')).toHaveCount(1)
    await expect(page.locator('body > script[src="/theme-init.js"]')).toHaveCount(0)
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (window as Window & { __themeScriptBeforeBody?: boolean | null })
              .__themeScriptBeforeBody,
        ),
      )
      .toBe(true)
    await expect.poll(() => currentTheme(page)).toBe('dark')
    await expect
      .poll(() =>
        page.evaluate(
          () => (window as Window & { __themePrepaint?: string | null }).__themePrepaint,
        ),
      )
      .toBe('dark')
    await expect(
      page.evaluate((key) => window.localStorage.getItem(key), THEME_STORAGE_KEY),
    ).resolves.toBe('dark')
  })

  test('선택한 테마를 저장하고 새로고침 뒤에도 유지한다', async ({ page }) => {
    await mockApi(page)
    await page.goto('/')
    await expect(page.locator('main')).toBeVisible()

    await selectTheme(page, 'dark')
    await expect.poll(() => currentTheme(page)).toBe('dark')
    await expect(
      page.evaluate((key) => window.localStorage.getItem(key), THEME_STORAGE_KEY),
    ).resolves.toBe('dark')

    await page.reload()
    await expect.poll(() => currentTheme(page)).toBe('dark')
  })

  test('시스템 테마와 다른 탭의 변경을 화면에 반영한다', async ({ context, page }) => {
    await mockApi(page)
    await page.goto('/')
    await expect(
      page.evaluate((key) => window.localStorage.getItem(key), THEME_STORAGE_KEY),
    ).resolves.toBeNull()

    await page.emulateMedia({ colorScheme: 'dark' })
    await expect.poll(() => currentTheme(page)).toBe('dark')
    await page.emulateMedia({ colorScheme: 'light' })
    await expect.poll(() => currentTheme(page)).toBe('light')

    const secondPage = await context.newPage()
    await mockApi(secondPage)
    await secondPage.goto('/')
    await selectTheme(secondPage, 'dark')
    await expect.poll(() => currentTheme(page)).toBe('dark')
    await expect(
      page.evaluate((key) => window.localStorage.getItem(key), THEME_STORAGE_KEY),
    ).resolves.toBe('dark')
    await secondPage.close()
  })

  test('공개 주요 페이지가 두 테마에서 320px 가로로 넘치지 않는다', async ({ page }) => {
    await mockApi(page)
    await page.setViewportSize({ width: 320, height: 900 })

    const publicPages = [
      { path: '/', heading: '어려운 글을 누구나 읽기 쉬운 글로' },
      { path: '/login', heading: '로그인' },
      { path: '/guide' },
      { path: '/terms' },
      { path: '/privacy' },
    ]

    for (const theme of ['light', 'dark'] as const) {
      for (const entry of publicPages) {
        await page.goto(entry.path)
        await selectTheme(page, theme)
        if (entry.heading === undefined) {
          await expect(page.locator('main h1').first()).toBeVisible()
        } else {
          await expect(
            page.getByRole('heading', { name: entry.heading, exact: true }),
          ).toBeVisible()
        }
        await expect.poll(() => currentTheme(page)).toBe(theme)
        await expectNoHorizontalOverflow(page)
      }
    }
  })

  test('인증 주요 페이지가 두 테마에서 320px 가로로 넘치지 않는다', async ({ page }) => {
    await mockApi(page)
    await seedAuthenticatedTheme(page, 'dark')
    await page.setViewportSize({ width: 320, height: 900 })

    const pages = [
      { path: '/', heading: '문서 변환하기' },
      { path: '/history', heading: '변환한 문서를 확인합니다' },
      { path: '/usage', heading: '플랜과 사용량' },
      { path: '/account', heading: '계정 설정' },
      { path: '/admin', heading: '관리 개요' },
      { path: `/conversions/${CONVERSION_ID}`, heading: '쉬운 글 확인' },
    ]

    for (const theme of ['light', 'dark'] as const) {
      for (const entry of pages) {
        await page.goto(entry.path)
        await selectTheme(page, theme)
        await expect(page.getByRole('heading', { name: entry.heading, exact: true })).toBeVisible()
        await expect.poll(() => currentTheme(page)).toBe(theme)
        await expectNoHorizontalOverflow(page)
      }
    }
  })

  test('업로드 입력은 테마를 바꿔도 유지되고 문서 등록 요청을 보내지 않는다', async ({ page }) => {
    await mockApi(page)
    await seedAuthenticatedTheme(page, 'light')
    const documentPosts: string[] = []
    page.on('request', (request) => {
      const url = new URL(request.url())
      if (
        url.origin === new URL(API_BASE_URL).origin &&
        url.pathname === '/documents' &&
        request.method() === 'POST'
      ) {
        documentPosts.push(request.url())
      }
    })

    await page.setViewportSize({ width: 320, height: 900 })
    await page.goto('/')
    const source = page.getByLabel('바꿀 글')
    const text = '테마를 바꿔도 작성 중인 문장은 그대로 남아야 합니다.'
    await source.fill(text)
    const levels = page
      .getByRole('region', { name: '변환 입력' })
      .getByRole('group', { name: '변환 레벨' })
    const level = levels.getByRole('radio', { name: /레벨 1 중등/ })
    await expect(level).not.toBeChecked()
    await level.check()
    await expect(level).toBeChecked()
    await expect(level).toHaveAccessibleDescription('익숙한 표현으로 핵심 내용을 쉽게 풀어 써요.')
    await expectNoHorizontalOverflow(page)
    await selectTheme(page, 'dark')
    await expect(source).toHaveValue(text)
    await expect(level).toBeChecked()
    await expect(level).toHaveAccessibleDescription('익숙한 표현으로 핵심 내용을 쉽게 풀어 써요.')
    await expectNoHorizontalOverflow(page)
    expect(documentPosts).toEqual([])
  })

  test('모바일 업로드 제출 버튼은 긴 폼을 스크롤해도 하단에 고정되고 포커스 링이 잘리지 않는다', async ({
    page,
  }, testInfo) => {
    await mockApi(page)
    await seedAuthenticatedTheme(page, 'dark')

    const longText = Array.from(
      { length: 24 },
      (_, index) => `${index + 1}번째 문장은 모바일 폼의 스크롤 위치를 확인하기 위한 내용입니다.`,
    ).join('\n')

    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto('/')
      await expect(page.getByRole('heading', { name: '문서 변환하기', exact: true })).toBeVisible()

      const source = page.getByLabel('바꿀 글')
      const submit = page.getByRole('button', { name: '쉬운 글로 바꾸기', exact: true })
      await source.fill(longText)
      await source.evaluate((element) => {
        element.scrollIntoView({ block: 'center', inline: 'nearest' })
      })
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0)

      const scrollYBeforeFocus = await page.evaluate(() => window.scrollY)
      const boundsBeforeFocus = await submit.boundingBox()
      expect(boundsBeforeFocus).not.toBeNull()
      expect(boundsBeforeFocus?.x ?? 0).toBeGreaterThan(0)
      expect((boundsBeforeFocus?.x ?? 0) + (boundsBeforeFocus?.width ?? 0)).toBeLessThanOrEqual(
        width,
      )
      expect(boundsBeforeFocus?.y ?? 0).toBeGreaterThanOrEqual(900 - 180)
      expect((boundsBeforeFocus?.y ?? 0) + (boundsBeforeFocus?.height ?? 0)).toBeLessThanOrEqual(
        900,
      )

      await submit.evaluate((element) => element.focus({ preventScroll: true }))
      await expect(submit).toBeFocused()
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(scrollYBeforeFocus)

      const boundsAfterFocus = await submit.boundingBox()
      expect(boundsAfterFocus).not.toBeNull()
      expect(boundsAfterFocus?.x ?? 0).toBeGreaterThan(0)
      expect((boundsAfterFocus?.x ?? 0) + (boundsAfterFocus?.width ?? 0)).toBeLessThanOrEqual(width)
      expect(boundsAfterFocus?.y ?? 0).toBeGreaterThanOrEqual(900 - 180)
      expect((boundsAfterFocus?.y ?? 0) + (boundsAfterFocus?.height ?? 0)).toBeLessThanOrEqual(900)

      const focusAudit = await submit.evaluate((element) => {
        const style = getComputedStyle(element)
        const clippingAncestors: Array<{ tag: string; className: string; overflow: string }> = []
        let ancestor = element.parentElement
        while (ancestor !== null && ancestor !== document.body) {
          const ancestorStyle = getComputedStyle(ancestor)
          if (
            ancestorStyle.overflowX === 'hidden' ||
            ancestorStyle.overflowX === 'clip' ||
            ancestorStyle.overflowY === 'hidden' ||
            ancestorStyle.overflowY === 'clip'
          ) {
            clippingAncestors.push({
              tag: ancestor.tagName,
              className: ancestor.className,
              overflow: `${ancestorStyle.overflowX}/${ancestorStyle.overflowY}`,
            })
          }
          ancestor = ancestor.parentElement
        }
        return {
          outlineStyle: style.outlineStyle,
          outlineWidth: style.outlineWidth,
          clippingAncestors,
        }
      })
      expect(focusAudit.outlineStyle).toBe('solid')
      expect(focusAudit.outlineWidth).toBe('3px')
      expect(focusAudit.clippingAncestors).toEqual([])

      await page.screenshot({
        path: testInfo.outputPath(`upload-sticky-${width}.png`),
      })
    }
  })

  test('모바일 메뉴와 작업 공간 대화상자가 화면 안에 남는다', async ({ page }) => {
    await mockApi(page)
    await seedAuthenticatedTheme(page, 'dark')
    await page.setViewportSize({ width: 320, height: 900 })
    await page.goto('/')
    await expect(page.getByRole('heading', { name: '문서 변환하기', exact: true })).toBeVisible()

    await page.getByRole('button', { name: '메뉴 열기', exact: true }).click()
    await expect(
      page.getByRole('navigation', { name: '주요 메뉴 (모바일)', exact: true }),
    ).toBeVisible()
    await expectNoHorizontalOverflow(page)

    const workspace = page.getByRole('button', { name: /^작업 공간:/ }).filter({ visible: true })
    await workspace.click()
    await page.getByRole('button', { name: '새로 만들기', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    const dialogBounds = await dialog.boundingBox()
    expect(dialogBounds).not.toBeNull()
    expect(dialogBounds?.width ?? 0).toBeLessThanOrEqual(320)
    await expectNoHorizontalOverflow(page)
  })

  test('라이트·다크 대표 화면을 데스크톱과 320px 스크린샷으로 남긴다', async ({
    page,
  }, testInfo) => {
    await mockApi(page)
    // 랜딩은 화면 아래 구역을 스크롤할 때 띄운다(`components/Reveal.tsx`). fullPage
    // 스크린샷은 스크롤하지 않고 찍으므로 그대로 두면 아래쪽이 빈 채로 남는다 —
    // 움직임 줄이기를 켜면 숨기지 않으므로 대표 화면이 온전히 찍힌다.
    await page.emulateMedia({ reducedMotion: 'reduce' })

    for (const theme of ['light', 'dark'] as const) {
      await page.setViewportSize({ width: 1440, height: 1000 })
      await page.goto('/')
      await selectTheme(page, theme)
      // 랜딩 대표 행동은 전역 --primary가 아니라 스코프 토큰(--landing-ink 채움,
      // --landing-on-ink 글자)을 쓴다 — DESIGN.md §6.8의 .landing-btn-primary.
      await expectThemeSettled(
        page,
        theme,
        page.getByRole('link', { name: '무료로 체험하기', exact: true }),
        theme === 'dark'
          ? { background: 'rgb(245, 243, 236)', foreground: 'rgb(22, 20, 15)' }
          : { background: 'rgb(17, 17, 17)', foreground: 'rgb(255, 255, 255)' },
      )
      await page.screenshot({
        path: testInfo.outputPath(`landing-${theme}-desktop.png`),
        fullPage: true,
      })
      await page.setViewportSize({ width: 375, height: 900 })
      await expectNoHorizontalOverflow(page)
      await page.screenshot({
        path: testInfo.outputPath(`landing-${theme}-375.png`),
        fullPage: true,
      })
    }

    // Use a separate page with a token bootstrap so the public landing captures above cannot
    // accidentally turn into the authenticated upload screen on a later iteration.
    const authenticatedPage = await page.context().newPage()
    await mockApi(authenticatedPage)
    await authenticatedPage.addInitScript(
      ({ tokenKey }) => window.localStorage.setItem(tokenKey, 'theme-e2e-token'),
      { tokenKey: TOKEN_KEY },
    )
    for (const theme of ['light', 'dark'] as const) {
      await authenticatedPage.setViewportSize({ width: 320, height: 900 })
      await authenticatedPage.goto('/')
      await selectTheme(authenticatedPage, theme)
      await expect(
        authenticatedPage.getByRole('heading', { name: '문서 변환하기', exact: true }),
      ).toBeVisible()
      await expectThemeSettled(
        authenticatedPage,
        theme,
        authenticatedPage.getByRole('button', { name: '쉬운 글로 바꾸기', exact: true }),
      )
      await authenticatedPage.screenshot({
        path: testInfo.outputPath(`upload-${theme}-320.png`),
        fullPage: true,
      })
    }
    await authenticatedPage.close()
  })

  for (const width of [320, 375, 768, 1024, 1440]) {
    test(`시각 개선 — 공개 화면 ${width}px 두 테마`, async ({ page }) => {
      await mockApi(page)
      await page.setViewportSize({ width, height: 900 })

      for (const theme of ['light', 'dark'] as const) {
        for (const path of ['/', '/guide', '/examples', '/examples/school-notice']) {
          await page.goto(path)
          await selectTheme(page, theme)
          await expect.poll(() => currentTheme(page)).toBe(theme)
          await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
          await expectNoHorizontalOverflow(page)

          if (path === '/') {
            // 랜딩의 화면 밖 블록은 opacity 0으로 숨어 있다(`components/Reveal.tsx`).
            // 먼저 끝까지 굴려 전부 등장시킨 뒤에 색을 잰다 — 숨은 글의 색을 재면
            // 측정 대상이 화면에 보이는 글이 아니다.
            await scrollThroughReveals(page)
            const warning = page.getByRole('note')
            await expectTextContrast(warning)
            await expectTextContrast(warning.locator('svg'), 3)
            const examples = page.getByRole('region', { name: '문서 예시 살펴보기' })
            await expectTextContrast(examples.getByText(/원문과 쉬운 글을 나란히/))
            await expectTextContrast(page.locator('mark.landing-highlight').first())
            await expectTextContrast(page.getByText(/카드 등록 없이 체험 5크레딧/))
            const heroExample = page.getByRole('link', { name: '문서 예시 보기', exact: true })
            await expect(heroExample).toHaveAttribute('href', '/examples')
            await expectTextContrast(heroExample)
            await expectBorderContrast(heroExample)

            const start = page.getByRole('link', { name: '무료로 시작하기', exact: true })
            const guide = page.getByRole('link', { name: '이용 가이드 보기', exact: true })
            await expect(start).toHaveAttribute('href', '/signup')
            await expect(guide).toHaveAttribute('href', '/guide')
            await expectTextContrast(start)
            await expectTextContrast(guide)
            await expectBorderContrast(guide)
          }
          if (path === '/guide') {
            await expectTextContrast(page.locator('.guide-page blockquote'))
            const disclosure = page.locator('details.help-disclosure').first()
            const summary = disclosure.locator('summary')
            await summary.click()
            await expect(disclosure).toHaveAttribute('open', '')
            await expect(disclosure).toHaveCSS(
              'background-color',
              theme === 'dark' ? 'rgb(43, 52, 19)' : 'rgb(242, 250, 205)',
            )
            await expectTextContrast(summary)
          }
          if (path === '/examples/school-notice') {
            await expectTextContrast(page.getByText(/AI가 만든 가상 예시입니다/))
            await expectTextContrast(page.locator('#example-simplified .body-copy'))
            const explanation = page.locator('details').filter({ hasText: '바뀐 표현과 편집 제안' })
            await explanation.locator('summary').click()
            await expect(explanation).toHaveAttribute('open', '')
            await expect(explanation).toHaveCSS(
              'background-color',
              theme === 'dark' ? 'rgb(43, 52, 19)' : 'rgb(242, 250, 205)',
            )
            await expectTextContrast(explanation.getByRole('listitem').first())
            await expectBorderContrast(
              page
                .getByRole('region', { name: '예시로 변환 시작하기' })
                .getByRole('link', { name: '로그인', exact: true }),
            )
            const selected = page.getByRole('button', { name: '쉬운 글', exact: true })
            if (await selected.isVisible()) {
              await expect(selected).toHaveAttribute('aria-pressed', 'true')
              await expectTextContrast(selected)
            }
          }
        }
      }
    })

    test(`시각 개선 — 검수 화면 ${width}px 두 테마`, async ({ page }) => {
      await mockApi(page)
      await seedAuthenticatedTheme(page, 'light')
      await page.setViewportSize({ width, height: 900 })

      for (const theme of ['light', 'dark'] as const) {
        await page.goto(`/conversions/${CONVERSION_ID}`)
        await expect(page.getByRole('heading', { name: '쉬운 글 확인' })).toBeVisible()
        await selectTheme(page, theme)
        await expect.poll(() => currentTheme(page)).toBe(theme)
        await expectNoHorizontalOverflow(page)
        await expectTextContrast(page.getByRole('note'))
        await expectTextContrast(page.getByText('변환 완료', { exact: true }))
        const easyTextTab = page.getByRole('tab', { name: '쉬운 글', exact: true })
        if (await easyTextTab.isVisible()) {
          await easyTextTab.click()
        }
        const editor = page.getByLabel('쉬운 글 결과 (고칠 수 있습니다)')
        await expect(editor).toBeVisible()
        await expectTextContrast(editor)
        await expectBorderContrast(editor)
        await expectBorderContrast(page.getByRole('button', { name: /TXT로/ }))
        await expectFocusRing(
          page.getByRole('button', { name: '검수 내용 저장' }),
          theme === 'dark' ? 'rgb(245, 243, 236)' : 'rgb(17, 17, 17)',
        )
      }
    })
  }

  test('시각 개선 — 상호작용 상태와 키보드 초점이 유지된다', async ({ page }) => {
    await mockApi(page)
    await page.setViewportSize({ width: 1024, height: 900 })
    await page.goto('/')

    const primary = page.getByRole('link', { name: '무료로 체험하기', exact: true })
    await primary.hover()
    // 랜딩 pill 버튼(§6.8)의 상호작용 피드백: hover는 잉크 강조(--landing-ink-strong),
    // active는 색이 아니라 1px 눌림으로 표현한다.
    await expect(primary).toHaveCSS('background-color', 'rgb(0, 0, 0)')
    await page.mouse.down()
    await expect(primary).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, 1)')
    await page.mouse.up()

    await page.goto('/examples')
    const card = page.locator('main a[href^="/examples/"]').first()
    const before = await card.boundingBox()
    await card.hover()
    const after = await card.boundingBox()
    expect(after).toEqual(before)
    await expect(card).toHaveCSS('background-color', 'rgb(212, 242, 90)')
    await expectTextContrast(card.locator('.supporting-copy'))
    await tabTo(page, card)
    await expectFocusRing(card, 'rgb(17, 17, 17)')
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL('/examples/school-notice')
    await expect(
      page.getByRole('heading', { name: '학교 독서 행사 신청 안내', exact: true }),
    ).toBeVisible()

    await page.goto('/guide')
    const summary = page.locator('details.help-disclosure summary').first()
    await tabTo(page, summary)
    await expectFocusRing(summary, 'rgb(17, 17, 17)')
    await page.keyboard.press('Enter')
    await expect(summary.locator('..')).toHaveAttribute('open', '')

    await seedAuthenticatedTheme(page, 'light')
    await page.goto('/history')
    const current = page
      .getByRole('navigation', { name: '주요 메뉴', exact: true })
      .getByRole('link', { name: '변환 기록' })
    await expect(current).toHaveAttribute('aria-current', 'page')
    await expect(current).toHaveCSS('background-color', 'rgb(212, 242, 90)')

    const account = page.getByRole('button', { name: '계정 메뉴' })
    await account.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('button', { name: '로그아웃' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(account).toBeFocused()

    await page.setViewportSize({ width: 375, height: 900 })
    await page.goto('/history')
    const menu = page.getByRole('button', { name: '메뉴 열기' })
    await menu.click()
    const mobileCurrent = page
      .getByRole('navigation', { name: '주요 메뉴 (모바일)' })
      .getByRole('link', { name: '변환 기록' })
    await expect(mobileCurrent).toHaveCSS('background-color', 'rgb(212, 242, 90)')
    await page.keyboard.press('Escape')
    await expect(menu).toBeFocused()

    const documentTitle = page.getByRole('link', { name: DOCUMENT.title, exact: true })
    await expect(documentTitle).toHaveCSS('text-decoration-line', 'underline')

    await page.goto(`/conversions/${CONVERSION_ID}`)
    await expect(page.getByRole('heading', { name: '쉬운 글 확인' })).toBeVisible()
    const sourceTab = page.getByRole('tab', { name: '원문', exact: true })
    const easyTextTab = page.getByRole('tab', { name: '쉬운 글', exact: true })
    await tabTo(page, sourceTab)
    await page.keyboard.press('ArrowRight')
    await expect(easyTextTab).toBeFocused()
    await expect(easyTextTab).toHaveAttribute('aria-selected', 'true')
    const editor = page.getByLabel('쉬운 글 결과 (고칠 수 있습니다)')
    await editor.fill('저장 중 disabled 상태를 확인하는 수정본입니다.')
    let releaseSave: (() => void) | undefined
    const saveGate = new Promise<void>((resolve) => {
      releaseSave = resolve
    })
    await page.route(`**/conversions/${CONVERSION_ID}`, async (route) => {
      if (route.request().method() !== 'PUT') {
        await route.continue()
        return
      }
      await saveGate
      await json(route, {
        ...CONVERSION,
        edited_text: '저장 중 disabled 상태를 확인하는 수정본입니다.',
        reviewed_at: '2026-10-24T00:00:00Z',
      })
    })
    const save = page.getByRole('button', { name: /검수 내용 저장|저장 중…/ })
    await tabTo(page, save)
    await page.keyboard.press('Enter')
    await expect(save).toBeDisabled()
    await expect(save).toHaveCSS('opacity', '0.5')
    await expect(save).toHaveCSS('cursor', 'not-allowed')
    await page.mouse.move(0, 0)
    await expect(save).toHaveCSS('background-color', 'rgb(17, 17, 17)')
    const disabledBackground = await save.evaluate(
      (element) => getComputedStyle(element).backgroundColor,
    )
    await save.hover()
    await expect(save).toHaveCSS('background-color', disabledBackground)
    releaseSave?.()
    await expect(save).toBeEnabled()
    await expectTextContrast(page.getByText('검수 내용을 저장했습니다.', { exact: true }))
    const download = page.getByRole('button', { name: /TXT로/, exact: true })
    await expectBorderContrast(download)
    await save.focus()
    await page.keyboard.press('Tab')
    await expect(download).toBeFocused()
  })

  test('시각 개선 — reduced motion에서 색 전환만 즉시 끝난다', async ({ page }) => {
    await mockApi(page)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('/examples')
    const card = page.locator('main a[href^="/examples/"]').first()
    await card.hover()

    const durations = await card.evaluate((element) =>
      getComputedStyle(element)
        .transitionDuration.split(',')
        .map((value) => Number.parseFloat(value) * (value.includes('ms') ? 1 : 1000)),
    )
    expect(durations.every((duration) => duration <= 0.001)).toBe(true)
    expect(await card.evaluate((element) => getComputedStyle(element).animationName)).toBe('none')
  })
})

// Uses only synthetic customer data and no mail/provider connections.
test('관리자 처리할 일에서 상세로 이동하고 URL과 뒤로 가기를 복원한다', async ({ page }) => {
  await mockApi(page)
  await seedAuthenticatedTheme(page)
  await setAdminE2ETime(page)
  await setAdminE2ETime(page)
  await page.route(`${API_BASE_URL}/admin/operations*`, async (route) => {
    await json(route, {
      items: [
        {
          id: 'invoice-1',
          kind: 'invoice',
          state: 'requested',
          environment: null,
          workspace_id: WORKSPACE_ID,
          workspace_name: '합성 고객',
          created_at: '2026-10-01T00:00:00Z',
          severity: 2,
          next_action: '세금계산서 확인',
        },
      ],
      total: 1,
      page: 1,
      size: 20,
      counts: { invoice: 1 },
    })
  })
  await page.goto('/admin')
  await page.getByRole('link', { name: '처리할 일', exact: true }).click()
  await expect(page.getByRole('heading', { name: '처리할 일', exact: true })).toBeVisible()
  await expect(page.getByText('합성 고객', { exact: true })).toBeVisible()
  const operationDetails = page.getByRole('link', { name: '상세 확인', exact: true })
  await expect(operationDetails).toHaveAttribute(
    'data-admin-focus',
    'operation-작업 목록-invoice-invoice-1',
  )
  await operationDetails.click()
  await expect(page).toHaveURL(/tab=invoices.*invoice=invoice-1/)
  await expect(page.getByRole('link', { name: '세금계산서', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  )
  await page.goBack()
  await expect(page.getByRole('link', { name: '처리할 일', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  )
  await expect(operationDetails).toBeFocused()
  await page.getByRole('link', { name: '처리할 일', exact: true }).focus()
  await page.keyboard.press('End')
  await expect(page.getByRole('link', { name: '공지', exact: true })).toBeFocused()
  await page.getByRole('link', { name: '공지', exact: true }).click()
  await page.getByLabel('공지 내용', { exact: true }).fill('확인 전 게시되지 않는 공지')
  await page.getByRole('button', { name: '즉시 게시', exact: true }).click()
  await expect(page.getByRole('alert')).toContainText('게시 확인')
  await expect(page.getByRole('region', { name: '공지 노출 미리보기' })).toBeVisible()
})

test('관리 개요는 세 영역과 기존 메뉴를 보이고 비활성 관리자 API 조회를 미룬다', async ({
  page,
}) => {
  await mockApi(page)
  await seedAuthenticatedTheme(page)
  await setAdminE2ETime(page)
  const apiPaths: string[] = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (url.origin === new URL(API_BASE_URL).origin) apiPaths.push(url.pathname)
  })

  await page.setViewportSize({ width: 1440, height: 960 })
  await page.goto('/admin')
  await expect(page.getByRole('heading', { name: '관리 개요', exact: true })).toBeVisible()
  await expect(page.getByText('운영 결제 승인', { exact: true })).toBeVisible()
  const cards = page.locator('.admin-overview-cards .admin-overview-card')
  await expect(cards).toHaveCount(3)
  const cardBounds = await cards.evaluateAll((elements) =>
    elements.map((element) => {
      const rect = element.getBoundingClientRect()
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
    }),
  )
  expect(
    Math.max(...cardBounds.map((rect) => rect.width)) -
      Math.min(...cardBounds.map((rect) => rect.width)),
  ).toBeLessThanOrEqual(1)
  expect(
    Math.max(...cardBounds.map((rect) => rect.height)) -
      Math.min(...cardBounds.map((rect) => rect.height)),
  ).toBeLessThanOrEqual(1)

  const menu = page.getByRole('navigation', { name: '관리자 메뉴' })
  for (const label of [
    '처리할 일',
    '메일',
    '세금계산서',
    '워크스페이스',
    '보존 거래',
    '사용자 의견',
    '오류',
    '공지',
  ]) {
    await expect(menu.getByRole('link', { name: label, exact: true })).toBeAttached()
  }
  await expect.poll(() => apiPaths.includes('/admin/operations')).toBe(true)
  await expect.poll(() => apiPaths.includes('/admin/metrics')).toBe(true)
  for (const path of [
    '/admin/notifications',
    '/admin/invoice-requests',
    '/admin/errors',
    '/admin/errors/events',
    '/admin/feedback',
    '/admin/workspaces',
  ]) {
    expect(apiPaths, `${path}는 첫 화면에서 미리 조회하지 않는다`).not.toContain(path)
  }

  await page.getByRole('link', { name: '메일', exact: true }).click()
  await expect(page.getByRole('heading', { name: '메일', exact: true })).toBeVisible()
  await expect.poll(() => apiPaths.includes('/admin/notifications')).toBe(true)

  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 900 })
    await page.getByRole('button', { name: '관리자 메뉴 열기', exact: true }).click()
    await page.getByRole('link', { name: '관리 개요', exact: true }).click()
    await expect(page.getByRole('region', { name: '먼저 확인할 작업' })).toBeVisible()
    const urgent = await page.getByRole('region', { name: '먼저 확인할 작업' }).boundingBox()
    const summary = await page.locator('.admin-overview-cards').boundingBox()
    expect(urgent).not.toBeNull()
    expect(summary).not.toBeNull()
    expect(urgent!.y).toBeLessThan(summary!.y)
    await expectNoHorizontalOverflow(page)
    const openMenu = page.getByRole('button', { name: '관리자 메뉴 열기', exact: true })
    await expect(openMenu).toBeVisible()
    await openMenu.click()
    await expect(menu.getByRole('link', { name: '월별 지표', exact: true })).toBeVisible()
    await expectNoHorizontalOverflow(page)
    await page.getByRole('button', { name: '관리자 메뉴 닫기', exact: true }).focus()
    await page.keyboard.press('Escape')
    await expect(
      page.getByRole('button', { name: '관리자 메뉴 열기', exact: true }),
    ).toHaveAttribute('aria-expanded', 'false')
  }
})

test('고객 이메일 검색은 URL과 history.state에 남지 않고 뒤로 가면 결과를 복원한다', async ({
  page,
}) => {
  await mockApi(page)
  await seedAuthenticatedTheme(page)
  await setAdminE2ETime(page)
  const email = ADMIN_WORKSPACE.owner_email

  await page.goto('/admin')
  await page.locator('#admin-global-search').fill(email)
  await page.getByRole('button', { name: '검색', exact: true }).click()
  await expect(page.getByRole('heading', { name: '워크스페이스', exact: true })).toBeVisible()
  await expect(page.getByRole('searchbox', { name: '이름·소유자 이메일 검색' })).toHaveValue(email)
  const url = new URL(page.url())
  expect(url.search).not.toContain(email)
  expect(url.searchParams.has('q')).toBe(false)
  const stored = await page.evaluate(() => ({
    history: JSON.stringify(window.history.state),
    local: JSON.stringify(window.localStorage),
    session: JSON.stringify(window.sessionStorage),
  }))
  expect(JSON.stringify(stored)).not.toContain(email)

  await page
    .getByRole('button', {
      name: `${email}의 ${ADMIN_WORKSPACE.name} 관리`,
    })
    .click()
  await expect(page).toHaveURL(/tab=workspaces.*workspace=theme-workspace/)
  expect(page.url()).not.toContain(email)
  await page.goBack()
  await expect(page.getByRole('searchbox', { name: '이름·소유자 이메일 검색' })).toHaveValue(email)
  await expect(page.getByRole('cell', { name: ADMIN_WORKSPACE.name, exact: true })).toBeVisible()
})

test('월별 지표는 환경·미상 금액을 구분하고 월과 범위를 상세 및 복귀에 유지한다', async ({
  page,
}) => {
  await mockApi(page)
  await seedAuthenticatedTheme(page)
  await setAdminE2ETime(page)
  const metricsRequests: URL[] = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (url.origin === new URL(API_BASE_URL).origin && url.pathname === '/admin/metrics') {
      metricsRequests.push(url)
    }
  })

  await page.goto('/admin')
  await page.getByRole('link', { name: '월별 지표', exact: true }).click()
  const comparison = page.getByRole('region', { name: '최근 3개월 비교' })
  await expect(comparison.getByRole('heading', { name: '2026-12' })).toBeVisible()
  await expect(comparison.getByRole('heading', { name: '2026-11' })).toBeVisible()
  await expect(comparison.getByRole('heading', { name: '2026-10' })).toBeVisible()
  await expect(page.locator('time[datetime="2026-12-14T14:32:00+09:00"]')).toBeVisible()

  const undated = page.getByRole('region', { name: '발생일 미상 결제' })
  await expect(undated).toContainText('운영 결제')
  await expect(undated).toContainText('테스트 결제')
  await expect(undated).toContainText('환경 미상 결제')
  for (const amount of ['2,000원', '500원', '3,000원', '1,000원']) {
    await expect(undated).toContainText(amount)
  }
  const december = comparison.locator('li').filter({ hasText: '2026-12' })
  await expect(december.getByText('환경 미상 결제', { exact: true })).toBeVisible()
  await expect(december).toContainText('6,000원')

  await page.getByLabel('조회 월').fill('2026-11')
  await expect(page).toHaveURL(/metrics_month=2026-11/)
  await expect
    .poll(() => metricsRequests.some((url) => url.searchParams.get('month') === '2026-11'))
    .toBe(true)
  await page.getByRole('button', { name: `${ADMIN_WORKSPACE.name}만 집계`, exact: true }).click()
  await expect(page).toHaveURL(/metrics_workspace=theme-workspace/)
  await expect
    .poll(() =>
      metricsRequests.some(
        (url) =>
          url.searchParams.get('month') === '2026-11' &&
          url.searchParams.get('workspace_id') === WORKSPACE_ID,
      ),
    )
    .toBe(true)
  await page.getByRole('link', { name: ADMIN_WORKSPACE.name, exact: true }).click()
  const detailParams = new URL(page.url()).searchParams
  expect(Object.fromEntries(detailParams)).toMatchObject({
    tab: 'workspaces',
    origin: 'metrics',
    workspace: WORKSPACE_ID,
    month: '2026-11',
  })
  await expect(
    page.getByRole('button', { name: '월별 지표로 돌아가기', exact: true }),
  ).toBeVisible()
  await page.getByRole('button', { name: '월별 지표로 돌아가기', exact: true }).click()
  await expect(page.getByRole('heading', { name: '월별 지표', exact: true })).toBeVisible()
  await expect(page.getByLabel('조회 월')).toHaveValue('2026-11')
  await expect(page).toHaveURL(/metrics_workspace=theme-workspace/)
})

test('작업 필터와 뒤로가기를 복원하고 미확정 환불은 기존 요청만 조회한다', async ({ page }) => {
  await mockApi(page)
  await seedAuthenticatedTheme(page)
  await setAdminE2ETime(page)
  const writes: string[] = []
  const billingLookups: string[] = []
  page.on('request', (request) => {
    const url = new URL(request.url())
    if (url.origin !== new URL(API_BASE_URL).origin) return
    if (request.method() !== 'GET') writes.push(`${request.method()} ${url.pathname}`)
    if (url.pathname.endsWith('/billing/requests/theme-pending-refund')) {
      billingLookups.push(url.pathname)
    }
  })

  await page.goto('/admin')
  await page.getByRole('link', { name: '처리할 일', exact: true }).click()
  const filters = page.locator('.admin-queue-filters')
  await filters.getByLabel('확인 우선순위').selectOption('2')
  await filters.getByLabel('작업 종류').selectOption('refund')
  await filters.getByLabel('작업 상태').selectOption('manual_review')
  await filters.getByLabel('결제 환경').selectOption('toss_live')
  await expect(page).toHaveURL(/operations_severity=2/)
  await expect(page).toHaveURL(/operations_kind=refund/)
  await expect(page).toHaveURL(/operations_state=manual_review/)
  await expect(page).toHaveURL(/operations_environment=toss_live/)
  await expect(
    page.getByRole('list', { name: '작업 목록' }).getByText(ADMIN_WORKSPACE.name, { exact: true }),
  ).toBeVisible()

  await page.getByRole('link', { name: '상세 확인', exact: true }).click()
  await expect(page).toHaveURL(
    /tab=workspaces.*workspace=theme-workspace.*operation=theme-pending-refund/,
  )
  const refundRequest = page.getByRole('region', { name: '선택한 환불 요청' })
  await expect(refundRequest).toBeVisible()
  await expect(
    refundRequest.getByRole('button', { name: '이전 요청 결과 조회', exact: true }),
  ).toBeVisible()
  await refundRequest.getByRole('button', { name: '이전 요청 결과 조회', exact: true }).click()
  await expect.poll(() => billingLookups.length).toBeGreaterThan(0)
  await expect(refundRequest.getByRole('status')).toContainText('환불 결과 확인 필요')
  expect(writes).toEqual([])

  await page.goBack()
  const restoredFilters = page.locator('.admin-queue-filters')
  await expect(restoredFilters.getByLabel('확인 우선순위')).toHaveValue('2')
  await expect(restoredFilters.getByLabel('작업 종류')).toHaveValue('refund')
  await expect(restoredFilters.getByLabel('작업 상태')).toHaveValue('manual_review')
  await expect(restoredFilters.getByLabel('결제 환경')).toHaveValue('toss_live')
})
