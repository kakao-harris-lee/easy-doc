import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'

import {
  checkoutSubscription,
  getSubscription,
  type SubscriptionOverview,
  type SubscriptionPlanId,
} from '../../api/subscriptions'
import { openTossBilling } from '../../billing/toss'
import { SubscriptionCard } from './SubscriptionCard'

vi.mock('../../billing/toss', () => ({ openTossBilling: vi.fn() }))
vi.mock('../../api/subscriptions', () => ({
  getSubscription: vi.fn(),
  checkoutSubscription: vi.fn(),
  cancelSubscription: vi.fn(),
}))

// 카탈로그 버튼의 `disabled`가 유일한 차단이면, 낡은 화면 상태나 화면 밖의 호출이 동의한
// 금액과 다른 결제를 열 수 있다. 그 방어층을 UI 게이트와 떼어 재려고 카탈로그를 세운다.
vi.mock('./TargetPlanCatalog', () => ({
  TargetPlanCatalog: ({
    onCheckout,
  }: {
    onCheckout?: (planId: SubscriptionPlanId, simulateFailure: boolean) => void
  }) => (
    <div>
      {(['start', 'basic', 'pro'] as SubscriptionPlanId[]).map((plan) => (
        <button key={plan} type="button" onClick={() => onCheckout?.(plan, false)}>
          {`checkout:${plan}`}
        </button>
      ))}
    </div>
  ),
}))

const startOnly: SubscriptionOverview = {
  mock_enabled: true,
  purchase_enabled: true,
  plans: [{ id: 'start', name: 'Start', allowance: 50, monthly_price: 99_000 }],
  subscription: null,
  payments: [],
}
const BLOCKED = '선택한 플랜을 지금 결제할 수 없습니다. 플랜과 금액을 다시 확인해 주세요.'

beforeEach(() => {
  vi.resetAllMocks()
})

it.each(['basic', 'pro'])(
  '서버가 팔지 않는 %s는 결제를 열지 않고 막힌 이유를 보여준다',
  async (plan) => {
    vi.mocked(getSubscription).mockResolvedValue(startOnly)
    const user = userEvent.setup()
    render(<SubscriptionCard workspaceId="w1" />)

    await user.click(await screen.findByRole('button', { name: `checkout:${plan}` }))
    expect(await screen.findByRole('alert')).toHaveTextContent(BLOCKED)
    expect(checkoutSubscription).not.toHaveBeenCalled()
    expect(openTossBilling).not.toHaveBeenCalled()
  },
)

it('서버 금액이 가격표와 다른 플랜도 결제를 열지 않는다', async () => {
  vi.mocked(getSubscription).mockResolvedValue({
    ...startOnly,
    plans: [{ id: 'start', name: 'Start', allowance: 50, monthly_price: 120_000 }],
  })
  const user = userEvent.setup()
  render(<SubscriptionCard workspaceId="w1" />)

  await user.click(await screen.findByRole('button', { name: 'checkout:start' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(BLOCKED)
  expect(checkoutSubscription).not.toHaveBeenCalled()
})

it('서버가 가격표와 같은 값으로 파는 플랜은 그대로 결제한다', async () => {
  vi.mocked(getSubscription).mockResolvedValue(startOnly)
  vi.mocked(checkoutSubscription).mockResolvedValue(startOnly)
  const user = userEvent.setup()
  render(<SubscriptionCard workspaceId="w1" />)

  await user.click(await screen.findByRole('button', { name: 'checkout:start' }))
  expect(checkoutSubscription).toHaveBeenCalledWith('w1', 'start', expect.any(String), false)
  expect(screen.queryByText(BLOCKED)).not.toBeInTheDocument()
})
