import { StrictMode } from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation, useNavigationType } from 'react-router-dom'
import { afterEach, expect, it, vi } from 'vitest'
import { ApiError } from '../api/client'
import { completeTossBilling, resumeTossBilling } from '../api/subscriptions'
import { BILLING_CONTEXT } from '../billing/toss'
import type { UsageNoticeState } from '../routes/paths'
import { BillingCallbackPage } from './BillingCallbackPage'

vi.mock('../api/subscriptions', () => ({
  completeTossBilling: vi.fn(),
  getSubscription: vi.fn(),
  resumeTossBilling: vi.fn(),
}))
afterEach(() => {
  vi.resetAllMocks()
  sessionStorage.clear()
  history.replaceState(null, '', '/')
})
function setup() {
  sessionStorage.setItem(
    BILLING_CONTEXT,
    JSON.stringify({ workspace: 'workspace', session: 'session', fail: false }),
  )
  history.replaceState(null, '', '/billing/callback?authKey=synthetic-auth&customerKey=customer')
  render(
    <StrictMode>
      <MemoryRouter>
        <BillingCallbackPage />
      </MemoryRouter>
    </StrictMode>,
  )
}
it('handles StrictMode once, clears credentials from history and reports pending approval honestly', async () => {
  vi.mocked(completeTossBilling).mockResolvedValue({
    mock_enabled: false,
    toss_enabled: true,
    pending: true,
    plans: [],
    subscription: null,
    payments: [],
  })
  setup()
  expect(await screen.findByText(/결제 결과를 확인 중/)).toBeInTheDocument()
  expect(completeTossBilling).toHaveBeenCalledTimes(1)
  expect(completeTossBilling).toHaveBeenCalledWith(
    'workspace',
    'session',
    'customer',
    'synthetic-auth',
    false,
  )
  expect(location.search).toBe('')
  expect(sessionStorage.getItem(BILLING_CONTEXT)).toBeNull()
})
it('retries uncertain callback with the same credential and correlation identifiers', async () => {
  vi.mocked(completeTossBilling).mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce({
    mock_enabled: false,
    toss_enabled: true,
    plans: [],
    subscription: null,
    payments: [],
  })
  setup()
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: '결과 다시 확인' }))
  expect(await screen.findByText(/구독이 적용/)).toBeInTheDocument()
  expect(vi.mocked(completeTossBilling).mock.calls[1]).toEqual(
    vi.mocked(completeTossBilling).mock.calls[0],
  )
})

function setupResume(resumeId = 'resume-1') {
  history.replaceState(null, '', `/billing/callback?resume=${resumeId}`)
  render(
    <StrictMode>
      <MemoryRouter>
        <BillingCallbackPage />
      </MemoryRouter>
    </StrictMode>,
  )
}

const overview = (overrides: Record<string, unknown> = {}) => ({
  mock_enabled: false,
  toss_enabled: true,
  pending: false,
  plans: [],
  subscription: null,
  payments: [],
  ...overrides,
})

it('resumes a server-owned callback without session storage or credentials', async () => {
  vi.mocked(resumeTossBilling).mockResolvedValue({
    workspace_id: 'workspace',
    session_id: 'session',
    purpose: 'purchase',
    overview: overview(),
  })
  sessionStorage.setItem('easydoc.billing.context', 'must-not-be-used')
  setupResume()

  expect(await screen.findByText(/구독이 적용/)).toBeInTheDocument()
  expect(resumeTossBilling).toHaveBeenCalledTimes(1)
  expect(resumeTossBilling).toHaveBeenCalledWith('resume-1')
  expect(sessionStorage.getItem('easydoc.billing.context')).toBe('must-not-be-used')
  expect(location.search).toBe('')
})

it('keeps a pending resume id in history so refresh and re-login can retry it', async () => {
  vi.mocked(resumeTossBilling).mockResolvedValue({
    workspace_id: 'workspace',
    session_id: 'session',
    purpose: 'purchase',
    overview: overview({ pending: true }),
  })
  setupResume('pending-resume')

  expect(await screen.findByText(/결제 결과를 확인 중/)).toBeInTheDocument()
  expect(resumeTossBilling).toHaveBeenCalledWith('pending-resume')
  expect(location.search).toBe('?resume=pending-resume')
  expect(sessionStorage.getItem('easydoc.billing.context')).toBeNull()
})

it('retries an uncertain server resume with the same id', async () => {
  vi.mocked(resumeTossBilling).mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce({
    workspace_id: 'workspace',
    session_id: 'session',
    purpose: 'replace_card',
    overview: overview(),
  })
  setupResume('retry-resume')

  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: '결과 다시 확인' }))
  expect(await screen.findByText(/카드가 변경되었습니다/)).toBeInTheDocument()
  expect(resumeTossBilling).toHaveBeenNthCalledWith(1, 'retry-resume')
  expect(resumeTossBilling).toHaveBeenNthCalledWith(2, 'retry-resume')
})

it('removes expired resume ids from history and shows the server reason', async () => {
  vi.mocked(resumeTossBilling).mockRejectedValue(new ApiError(404, '복구 자료가 만료되었습니다.'))
  setupResume('expired-resume')

  expect(await screen.findByText('복구 자료가 만료되었습니다.')).toBeInTheDocument()
  expect(location.search).toBe('')
  expect(screen.queryByRole('button', { name: '결과 다시 확인' })).not.toBeInTheDocument()
})

/** 돌아간 주소·실어 보낸 안내·이동 방식을 한 줄로 적는다. */
function LandingProbe() {
  const landed = useLocation()
  return (
    <output data-testid="landing">
      {`${landed.pathname}|${(landed.state as UsageNoticeState | null)?.notice ?? ''}|${useNavigationType()}`}
    </output>
  )
}

function setupFailedCallback(query: string) {
  history.replaceState(null, '', `/billing/callback?${query}`)
  render(
    <StrictMode>
      <MemoryRouter initialEntries={['/billing/callback']}>
        <Routes>
          <Route path="/billing/callback" element={<BillingCallbackPage />} />
          <Route path="*" element={<LandingProbe />} />
        </Routes>
      </MemoryRouter>
    </StrictMode>,
  )
}

async function expectReturnedToUsage(notice: string) {
  // replace로 돌아가야 뒤로 가기가 콜백 주소로 되돌아가지 않는다.
  expect(await screen.findByTestId('landing')).toHaveTextContent(`/usage|${notice}|REPLACE`)
  expect(resumeTossBilling).not.toHaveBeenCalled()
  expect(completeTossBilling).not.toHaveBeenCalled()
}

// 제공자가 알린 등록 실패 — 서버에 물을 것이 없으므로 결제 화면으로 돌려보내기만 한다.
it.each([
  ['canceled', '카드 등록을 취소했습니다. 필요하면 다시 시작해 주세요.'],
  [
    'card_rejected',
    '카드사에서 카드 등록을 거절했습니다. 카드번호, 유효기간, 생년월일(법인카드는 사업자등록번호)을 확인하고 다시 시도하거나 다른 카드를 사용해 주세요.',
  ],
  ['card_unsupported', '지원하지 않는 카드 종류입니다. 다른 카드로 다시 시도해 주세요.'],
  ['failed', '카드 등록이 완료되지 않았습니다. 다시 시도해 주세요.'],
  // 모르는 값도 막다른 화면 대신 같은 자리로 보낸다.
  ['REJECT_CARD_COMPANY', '카드 등록이 완료되지 않았습니다. 다시 시도해 주세요.'],
])('failure=%s는 결제 화면으로 그 이유와 함께 돌려보낸다', async (reason, notice) => {
  setupFailedCallback(`failure=${reason}`)
  await expectReturnedToUsage(notice)
})

// 서버가 콜백 자체를 받지 못한 경우 — 결제가 없었다고 단정하지 않고 상태를 보라고 한다.
it.each([
  [
    'expired',
    '카드 등록 요청 시간이 지났거나 요청을 찾을 수 없습니다. 아래에서 결제 상태를 확인하고, 필요하면 다시 시작해 주세요.',
  ],
  [
    'invalid',
    '카드 등록 결과를 확인하지 못했습니다. 아래에서 결제 상태를 확인하고, 필요하면 다시 시작해 주세요.',
  ],
  [
    'unavailable',
    '지금은 카드 등록 결과를 처리할 수 없습니다. 아래에서 결제 상태를 확인하고, 잠시 후 다시 시작해 주세요.',
  ],
  [
    'something-else',
    '카드 등록 결과를 확인하지 못했습니다. 아래에서 결제 상태를 확인하고, 필요하면 다시 시작해 주세요.',
  ],
])('error=%s도 결제 화면에서 상태를 확인하게 한다', async (kind, notice) => {
  setupFailedCallback(`error=${kind}`)
  await expectReturnedToUsage(notice)
})

// 이동 전 한 장면도 결과 확인 화면을 그리면 안 된다 — 이미 실패한 등록을 두고 「확인하고
// 있습니다」라고 읽어 주거나, 다시 확인 버튼·돌아가기 링크가 깜빡인다. 경로 전환 없이
// 페이지만 세워 두고 재면 그 한 장면이 그대로 남아 눈에 보인다.
it('failure 콜백은 결과 확인 화면을 한순간도 보여주지 않는다', () => {
  history.replaceState(null, '', '/billing/callback?failure=card_rejected')
  render(
    <StrictMode>
      <MemoryRouter initialEntries={['/billing/callback']}>
        <BillingCallbackPage />
      </MemoryRouter>
    </StrictMode>,
  )

  expect(screen.queryByText(/확인하고 있습니다/)).not.toBeInTheDocument()
  expect(screen.queryByRole('heading', { name: '카드 등록 및 결제 확인' })).not.toBeInTheDocument()
  expect(screen.queryByRole('link', { name: '플랜·사용량으로 돌아가기' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: '결과 다시 확인' })).not.toBeInTheDocument()
})

it('실패 콜백은 세션 저장소의 legacy 맥락을 쓰지도 지우지도 않는다', async () => {
  sessionStorage.setItem(BILLING_CONTEXT, 'must-not-be-used')
  setupFailedCallback('failure=card_rejected')

  await screen.findByTestId('landing')
  expect(sessionStorage.getItem(BILLING_CONTEXT)).toBe('must-not-be-used')
  expect(screen.queryByRole('button', { name: '결과 다시 확인' })).not.toBeInTheDocument()
})
