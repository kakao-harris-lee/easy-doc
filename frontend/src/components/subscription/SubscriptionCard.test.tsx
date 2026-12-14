import { openTossBilling } from '../../billing/toss'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import {
  cancelSubscription,
  checkoutSubscription,
  getSubscription,
  type SubscriptionOverview,
} from '../../api/subscriptions'
import { SubscriptionCard } from './SubscriptionCard'

vi.mock('../../billing/toss', () => ({ openTossBilling: vi.fn() }))

vi.mock('../../api/subscriptions', () => ({
  getSubscription: vi.fn(),
  checkoutSubscription: vi.fn(),
  cancelSubscription: vi.fn(),
}))
// 이용 중(갱신 중단 포함)인 구독에서 플랜 카탈로그가 신규 결제 UI 대신 보여주는 한 줄.
const SUBSCRIBED_LINE =
  '이미 이용 중인 구독이 있습니다. 위 구독 정보에서 구독 상태와 결제 카드를 확인하세요.'
// 지금 운영 서버는 Start 하나를 판다. 세 플랜을 파는 서버는 `sellingAllPlans`로 쓴다 —
// 같은 화면이 두 서버 모두와 맞아야 한다.
const available: SubscriptionOverview = {
  mock_enabled: true,
  plans: [{ id: 'start', name: 'Start', allowance: 50, monthly_price: 99_000 }],
  subscription: null,
  payments: [],
}
const sellingAllPlans: SubscriptionOverview['plans'] = [
  { id: 'start', name: 'Start', allowance: 50, monthly_price: 99_000 },
  { id: 'basic', name: 'Basic', allowance: 200, monthly_price: 190_000 },
  { id: 'pro', name: 'Pro', allowance: 1_000, monthly_price: 599_000 },
]
beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(getSubscription).mockResolvedValue(available)
})
it('removes the old test catalog and shows the selectable target plans', async () => {
  render(<SubscriptionCard workspaceId="w1" />)
  await screen.findByText('선택한 플랜 없음')
  expect(screen.queryByText('테스트 구성 · 동작 확인용')).not.toBeInTheDocument()
  expect(screen.queryByRole('list', { name: '테스트 플랜 구성' })).not.toBeInTheDocument()
  expect(screen.queryByText('목표 플랜 구성')).not.toBeInTheDocument()
  const catalog = screen.getByRole('list', { name: '월 플랜 선택' })
  expect(within(catalog).getByText('Start')).toBeInTheDocument()
  expect(within(catalog).getByText('Basic')).toBeInTheDocument()
  expect(within(catalog).getByText('Pro')).toBeInTheDocument()
  expect(within(catalog).getByText(/월 50크레딧/)).toBeInTheDocument()
  expect(within(catalog).getByText(/월 200크레딧/)).toBeInTheDocument()
})
it('구독 정보를 받기 전에는 판매 여부를 말하지 않는다', () => {
  vi.mocked(getSubscription).mockReturnValue(new Promise(() => {}))
  render(<SubscriptionCard workspaceId="w1" />)

  expect(screen.getByRole('status')).toHaveTextContent('구독 정보를 불러오는 중입니다')
  expect(screen.getByRole('list', { name: '월 플랜 선택' })).toBeInTheDocument()
  expect(screen.queryByText('월 정기결제')).not.toBeInTheDocument()
  expect(screen.queryByText('결제 준비 중')).not.toBeInTheDocument()
})

it('서버가 Start만 팔면 Basic·Pro는 결제 준비 중이고 결제를 시작하지 않는다', async () => {
  const user = userEvent.setup()
  render(<SubscriptionCard workspaceId="w1" />)
  await user.click(await screen.findByRole('radio', { name: 'Basic' }))
  expect(screen.getByRole('button', { name: 'Basic 결제 준비 중' })).toBeDisabled()
  await user.click(screen.getByRole('radio', { name: 'Pro' }))
  expect(screen.getByRole('button', { name: 'Pro 결제 준비 중' })).toBeDisabled()
  expect(checkoutSubscription).not.toHaveBeenCalled()
})

// 동의 판은 플랜마다 다른 계약값이다 — 세 판을 각각 고정한다.
it.each([
  ['Start', 'start', 'Start 월 99,000원 정기결제 시작', 'start-monthly-v1'],
  ['Basic', 'basic', 'Basic 월 190,000원 정기결제 시작', 'basic-monthly-v1'],
  ['Pro', 'pro', 'Pro 월 599,000원 정기결제 시작', 'pro-monthly-v1'],
])(
  '세 플랜을 파는 서버에서 %s를 고르면 그 플랜의 동의 판으로 결제를 시작한다',
  async (radio, plan, buttonLabel, consentVersion) => {
    vi.mocked(getSubscription).mockResolvedValue({
      ...available,
      mock_enabled: false,
      toss_enabled: true,
      billing_environment: 'toss_live',
      purchase_enabled: true,
      plans: sellingAllPlans,
    })
    vi.mocked(openTossBilling).mockResolvedValue()
    const user = userEvent.setup()
    render(<SubscriptionCard workspaceId="w1" />)

    await user.click(await screen.findByRole('radio', { name: radio }))
    await user.click(
      screen.getByLabelText(
        '금액, 제공량, 매월 자동결제, 갱신 중단 및 환불 조건을 확인하고 동의합니다.',
      ),
    )
    await user.click(screen.getByRole('button', { name: buttonLabel }))
    expect(openTossBilling).toHaveBeenCalledWith('w1', plan, false, 'purchase', consentVersion)
  },
)
it('uses the server plan and applies mock checkout before refreshing usage', async () => {
  const user = userEvent.setup(),
    changed = vi.fn()
  vi.mocked(checkoutSubscription).mockResolvedValue({
    ...available,
    subscription: {
      plan_id: 'start',
      allowance: 50,
      monthly_price: 99_000,
      status: 'active',
      cycle_ends_at: '2026-10-12T00:00:00Z',
    },
  })
  render(<SubscriptionCard workspaceId="w1" onChanged={changed} />)
  await user.click(await screen.findByRole('button', { name: 'Start 월 99,000원 정기결제 시작' }))
  expect(checkoutSubscription).toHaveBeenCalledWith('w1', 'start', expect.any(String), false)
  expect(changed).toHaveBeenCalledOnce()
  expect(await screen.findByRole('button', { name: '구독 갱신 중단' })).toBeInTheDocument()
})
it('retries an uncertain payment with the same order id', async () => {
  const user = userEvent.setup()
  vi.mocked(checkoutSubscription).mockRejectedValue(new Error('network'))
  render(<SubscriptionCard workspaceId="w1" />)
  await user.click(await screen.findByRole('button', { name: 'Start 월 99,000원 정기결제 시작' }))
  await screen.findByRole('alert')
  await user.click(screen.getByRole('button', { name: 'Start 월 99,000원 정기결제 시작' }))
  expect(vi.mocked(checkoutSubscription).mock.calls[0]?.[2]).toBe(
    vi.mocked(checkoutSubscription).mock.calls[1]?.[2],
  )
})
it('admin uses admin endpoint and does not show checkout controls', async () => {
  render(<SubscriptionCard workspaceId="w2" admin />)
  await screen.findByText('선택한 플랜 없음')
  expect(getSubscription).toHaveBeenCalledWith('w2', expect.any(AbortSignal), true)
  expect(screen.queryByRole('list', { name: '월 플랜 선택' })).not.toBeInTheDocument()
})

it('opens Toss billing for an explicitly allowed review workspace', async () => {
  vi.mocked(getSubscription).mockResolvedValue({
    ...available,
    mock_enabled: false,
    toss_enabled: true,
    billing_environment: 'toss_test',
    purchase_enabled: true,
  })
  vi.mocked(openTossBilling).mockResolvedValue()
  const user = userEvent.setup()
  render(<SubscriptionCard workspaceId="w1" />)
  const button = await screen.findByRole('button', { name: 'Start 월 99,000원 정기결제 시작' })
  expect(button).toBeDisabled()
  expect(screen.queryByLabelText('결제 실패 테스트')).not.toBeInTheDocument()
  expect(screen.queryByText('테스트 결제 · 실제 청구 없음')).not.toBeInTheDocument()
  expect(
    screen.getByText('결제 연동 확인 중이며 실제 금액은 청구되지 않습니다.'),
  ).toBeInTheDocument()
  await user.click(
    screen.getByLabelText(
      '금액, 제공량, 매월 자동결제, 갱신 중단 및 환불 조건을 확인하고 동의합니다.',
    ),
  )
  await user.click(button)
  expect(openTossBilling).toHaveBeenCalledWith('w1', 'start', false)
  expect(checkoutSubscription).not.toHaveBeenCalled()
})

it('requires explicit live consent and hides failure simulation', async () => {
  vi.mocked(getSubscription).mockResolvedValue({
    ...available,
    mock_enabled: false,
    toss_enabled: true,
    billing_environment: 'toss_live',
    purchase_enabled: true,
  })
  const user = userEvent.setup()
  render(<SubscriptionCard workspaceId="w1" />)
  const button = await screen.findByRole('button', { name: 'Start 월 99,000원 정기결제 시작' })
  expect(button).toBeDisabled()
  expect(screen.queryByLabelText('결제 실패 테스트')).not.toBeInTheDocument()
  await user.click(
    screen.getByLabelText(
      '금액, 제공량, 매월 자동결제, 갱신 중단 및 환불 조건을 확인하고 동의합니다.',
    ),
  )
  await user.click(button)
  expect(openTossBilling).toHaveBeenCalledWith('w1', 'start', false, 'purchase', 'start-monthly-v1')
})
it.each([true, false])('live availability follows purchase_enabled=%s', async (purchase) => {
  vi.mocked(getSubscription).mockResolvedValue({
    ...available,
    mock_enabled: false,
    toss_enabled: true,
    billing_environment: 'toss_live',
    purchase_enabled: purchase,
  })
  render(<SubscriptionCard workspaceId="w1" />)
  if (purchase) {
    expect(await screen.findByText('선택한 플랜 없음')).toBeInTheDocument()
    expect(screen.queryByText('구독 서비스 준비 중')).not.toBeInTheDocument()
    // 세 카드는 실결제에서도 보인다. 서버가 팔지 않는 플랜만 「결제 준비 중」이다.
    const catalog = screen.getByRole('list', { name: '월 플랜 선택' })
    expect(within(catalog).getByRole('radio', { name: 'Basic' })).toBeInTheDocument()
    expect(within(catalog).getAllByText('결제 준비 중')).toHaveLength(2)
    expect(within(catalog).getAllByText('월 정기결제')).toHaveLength(1)
  } else {
    expect(await screen.findByText('구독 서비스 준비 중')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /정기결제 시작/ })).not.toBeInTheDocument()
  }
})

it('replaces a card without canceling the active subscription first', async () => {
  vi.mocked(getSubscription).mockResolvedValue({
    ...available,
    mock_enabled: false,
    toss_enabled: true,
    billing_environment: 'toss_live',
    subscription: {
      plan_id: 'start',
      allowance: 50,
      monthly_price: 99000,
      status: 'active',
      cycle_ends_at: '2026-11-01T00:00:00Z',
    },
  })
  const user = userEvent.setup()
  render(<SubscriptionCard workspaceId="w1" />)
  await user.click(await screen.findByRole('button', { name: '결제 카드 변경' }))
  expect(cancelSubscription).not.toHaveBeenCalled()
  expect(openTossBilling).toHaveBeenCalledWith('w1', 'start', false, 'replace_card')
})

// 서버는 카드 변경에서 구독의 플랜과 같은 id를 요구한다 — Basic 구독자도 카드를 바꿀 수 있어야 한다.
it('replaces a card with the plan the subscription actually holds', async () => {
  vi.mocked(getSubscription).mockResolvedValue({
    ...available,
    mock_enabled: false,
    toss_enabled: true,
    billing_environment: 'toss_live',
    purchase_enabled: true,
    plans: sellingAllPlans,
    subscription: {
      plan_id: 'basic',
      allowance: 200,
      monthly_price: 190_000,
      status: 'active',
      cycle_ends_at: '2026-12-11T00:00:00Z',
    },
  })
  const user = userEvent.setup()
  render(<SubscriptionCard workspaceId="w1" />)
  await user.click(await screen.findByRole('button', { name: '결제 카드 변경' }))
  expect(openTossBilling).toHaveBeenCalledWith('w1', 'basic', false, 'replace_card')
  expect(cancelSubscription).not.toHaveBeenCalled()
})
it('blocks new live purchases when manual review is required', async () => {
  vi.mocked(getSubscription).mockResolvedValue({
    ...available,
    mock_enabled: false,
    toss_enabled: true,
    billing_environment: 'toss_live',
    manual_review: true,
  })
  render(<SubscriptionCard workspaceId="w1" />)
  expect(await screen.findByText(/결제 결과를 관리자가 확인/)).toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'Start 월 99,000원 정기결제 시작' }),
  ).not.toBeInTheDocument()
})

it('allows repair of a known declined renewal while purchases are closed', async () => {
  vi.mocked(getSubscription).mockResolvedValue({
    ...available,
    mock_enabled: false,
    toss_enabled: true,
    billing_environment: 'toss_live',
    purchase_enabled: false,
    pending: true,
    retry_at: '2026-11-01T01:00:00Z',
    subscription: {
      plan_id: 'start',
      allowance: 50,
      monthly_price: 99000,
      status: 'past_due',
      cycle_ends_at: '2026-11-01T00:00:00Z',
    },
  })
  const user = userEvent.setup()
  render(<SubscriptionCard workspaceId="w1" />)
  await user.click(await screen.findByRole('button', { name: '결제 카드 변경' }))
  expect(openTossBilling).toHaveBeenCalledWith('w1', 'start', false, 'replace_card')
  expect(cancelSubscription).not.toHaveBeenCalled()
})

it('immediately explains a needs_card state and offers safe card registration', async () => {
  vi.mocked(getSubscription).mockResolvedValue({
    ...available,
    mock_enabled: false,
    toss_enabled: true,
    billing_environment: 'toss_live',
    billing_state: 'needs_card',
    purchase_enabled: false,
    subscription: {
      plan_id: 'start',
      allowance: 50,
      monthly_price: 99000,
      status: 'past_due',
      cycle_ends_at: '2026-11-01T00:00:00Z',
    },
  })
  const user = userEvent.setup()
  render(<SubscriptionCard workspaceId="w1" />)
  expect(await screen.findByRole('alert')).toHaveTextContent('카드를 다시 등록해 주세요')
  await user.click(screen.getByRole('button', { name: '결제 카드 변경' }))
  expect(openTossBilling).toHaveBeenCalledWith('w1', 'start', false, 'replace_card')
  expect(cancelSubscription).not.toHaveBeenCalled()
})

it('labels review transactions without implying a real charge or tax receipt', async () => {
  vi.mocked(getSubscription).mockResolvedValue({
    ...available,
    mock_enabled: false,
    toss_enabled: true,
    billing_environment: 'toss_test',
    purchase_enabled: true,
    auto_charge_enabled: false,
    next_billing_at: '2026-11-16T00:00:00Z',
    subscription: {
      plan_id: 'start',
      allowance: 50,
      monthly_price: 99_000,
      status: 'active',
      cycle_ends_at: '2026-11-16T00:00:00Z',
    },
    payments: [
      {
        id: 'review-payment',
        plan_id: 'start',
        amount: 99_000,
        status: 'paid',
        created_at: '2026-10-16T00:00:00Z',
        provider: 'toss_test',
      },
    ],
  })
  const user = userEvent.setup()
  render(<SubscriptionCard workspaceId="review" />)
  await user.click(await screen.findByText('결제 내역', { selector: 'summary' }))
  expect(screen.queryByText('테스트 결제 내역')).not.toBeInTheDocument()
  expect(screen.queryByText(/다음 청구 예정:/)).not.toBeInTheDocument()
  expect(screen.getByText(/실제 청구가 없는 결제 연동 확인 기록/)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: '결제 기록 확인' })).toBeInTheDocument()
  // 이용 중인 구독이 있으면 신규 결제 버튼은 비활성이 아니라 아예 나타나지 않는다.
  expect(screen.queryByRole('button', { name: /정기결제 시작/ })).not.toBeInTheDocument()
  expect(screen.getByText(SUBSCRIBED_LINE)).toBeInTheDocument()
})

it('갱신을 중단한 구독에도 신규 결제 버튼 대신 이용 중 안내를 보여준다', async () => {
  vi.mocked(getSubscription).mockResolvedValue({
    ...available,
    mock_enabled: false,
    toss_enabled: true,
    billing_environment: 'toss_live',
    purchase_enabled: true,
    subscription: {
      plan_id: 'start',
      allowance: 50,
      monthly_price: 99_000,
      status: 'canceling',
      cycle_ends_at: '2026-12-01T00:00:00Z',
    },
  })
  render(<SubscriptionCard workspaceId="w1" />)
  expect(await screen.findByText('구독 종료 예정', { exact: false })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /정기결제 시작/ })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: '결제 카드 변경' })).not.toBeInTheDocument()
  expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
  expect(screen.getByText(SUBSCRIBED_LINE)).toBeInTheDocument()
})

it.each([false, undefined])(
  'hides test checkout without explicit workspace permission (%s)',
  async (permission) => {
    vi.mocked(getSubscription).mockResolvedValue({
      ...available,
      mock_enabled: false,
      toss_enabled: true,
      billing_environment: 'toss_test',
      purchase_enabled: permission,
    })
    render(<SubscriptionCard workspaceId="ordinary" />)
    expect(await screen.findByText('구독 서비스 준비 중')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /정기결제 시작/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    expect(screen.queryByText(/실제 금액은 청구되지 않습니다/)).not.toBeInTheDocument()
    expect(screen.queryByText(/테스트 결제/)).not.toBeInTheDocument()
    expect(screen.getByRole('list', { name: '월 플랜 선택' })).toBeInTheDocument()
    expect(openTossBilling).not.toHaveBeenCalled()
    expect(checkoutSubscription).not.toHaveBeenCalled()
  },
)

it('부분 환불 내역에 원 결제, 실제 환불액과 차액을 표시한다', async () => {
  vi.mocked(getSubscription).mockResolvedValue({
    ...available,
    mock_enabled: false,
    billing_environment: 'toss_live',
    payments: [
      {
        id: 'partially-refunded-payment',
        plan_id: 'start',
        amount: 99000,
        status: 'partially_refunded',
        refunded_amount: 79200,
        created_at: '2026-10-16T00:00:00Z',
        provider: 'toss_live',
      },
    ],
  })
  const user = userEvent.setup()
  render(<SubscriptionCard workspaceId="w1" />)
  await user.click(await screen.findByText('결제 내역', { selector: 'summary' }))
  expect(screen.getByText('승인 99,000원 · 부분 환불', { exact: false })).toBeVisible()
  expect(screen.getByText('실제 환불 79,200원 · 차액 19,800원')).toBeVisible()
})
