import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'

import { TargetPlanCatalog } from './TargetPlanCatalog'
import { COMPANY_INFO } from '../../config/company'
import { TARGET_PLANS } from '../../content/plans/targetPlans'
import type { SubscriptionPlanId, SubscriptionPlanOffer } from '../../api/subscriptions'

const ALL_PLANS: SubscriptionPlanId[] = ['start', 'basic', 'pro']

// 서버 카탈로그 응답. 고지 금액은 가격표에서, 실제 청구는 이 값에서 나오므로 둘이 같아야 한다.
const ALL_OFFERS: SubscriptionPlanOffer[] = [
  { id: 'start', name: 'Start', allowance: 50, monthly_price: 99_000 },
  { id: 'basic', name: 'Basic', allowance: 200, monthly_price: 190_000 },
  { id: 'pro', name: 'Pro', allowance: 1_000, monthly_price: 599_000 },
]
const START_ONLY: SubscriptionPlanOffer[] = [ALL_OFFERS[0]!]

// 결제대행 심사는 상품명·제공 내용·금액·제공 기간·자동갱신·해지·환불을 한 화면에서 읽을 수 있어야 한다.
// 고지 항목은 고른 플랜을 따르므로 플랜마다 상품명·제공 내용·결제 금액이 다르다.
const PLAN_DISCLOSURE: Record<SubscriptionPlanId, [string, string][]> = {
  start: [
    ['상품명', 'Start 월 정기결제'],
    ['제공 내용', '매월 50크레딧 (공백 포함 원문 5만 자, 약 25페이지 상당)'],
    ['결제 금액', '월 99,000원 (VAT 포함)'],
  ],
  basic: [
    ['상품명', 'Basic 월 정기결제'],
    ['제공 내용', '매월 200크레딧 (공백 포함 원문 20만 자, 약 100페이지 상당)'],
    ['결제 금액', '월 190,000원 (VAT 포함)'],
  ],
  pro: [
    ['상품명', 'Pro 월 정기결제'],
    ['제공 내용', '매월 1,000크레딧 (공백 포함 원문 100만 자, 약 500페이지 상당)'],
    ['결제 금액', '월 599,000원 (VAT 포함)'],
  ],
}

// 제공 기간·해지·환불은 세 플랜이 같다.
const SHARED_DISCLOSURE: [string, string][] = [
  ['제공 기간', '1개월 (결제 승인일부터), 매월 자동결제'],
  [
    '해지 방법',
    '구독 중에는 플랜·사용량 화면에 나타나는 「구독 갱신 중단」 버튼으로 다음 결제를 멈출 수 있고, 이미 결제한 기간은 끝까지 이용할 수 있습니다.',
  ],
  [
    '환불',
    '결제 후 7일 이내·크레딧 미사용 시 전액 환불, 그 밖에는 사용하지 않은 크레딧 비율만큼 환불합니다.',
  ],
]

const PLAN_NAMES: Record<SubscriptionPlanId, string> = {
  start: 'Start',
  basic: 'Basic',
  pro: 'Pro',
}

// 이용 기간 중 플랜 변경은 제공하지 않는다 — 고지 아래에 그 한 줄을 둔다.
const PLAN_CHANGE_LINE =
  '이용 기간 중에는 플랜을 바꿀 수 없습니다. 다른 플랜은 구독 갱신을 중단하고 이용 기간이 끝난 뒤 결제할 수 있습니다.'

function expectFullDisclosure(plan: SubscriptionPlanId) {
  const disclosure = screen.getByRole('region', { name: `${PLAN_NAMES[plan]} 월 정기결제 안내` })
  for (const [term, description] of [...PLAN_DISCLOSURE[plan], ...SHARED_DISCLOSURE]) {
    const dt = within(disclosure).getByText(term)
    expect(dt.tagName).toBe('DT')
    expect(dt.nextElementSibling).toHaveTextContent(description)
  }
  return disclosure
}

it('실제 월 플랜 가격과 제공량을 표시한다', () => {
  render(<TargetPlanCatalog workspaceId={null} />)
  expect(screen.queryByText('목표 플랜 구성')).not.toBeInTheDocument()

  const catalog = screen.getByRole('list', { name: '월 플랜 선택' })
  expect(within(catalog).getByText('Start')).toBeInTheDocument()
  expect(within(catalog).getByText('99,000원')).toBeInTheDocument()
  expect(
    within(catalog).getByText(/월 50크레딧 · 공백 포함 원문 5만 자, 약 25페이지 상당/),
  ).toBeInTheDocument()
  expect(within(catalog).getByText('Basic')).toBeInTheDocument()
  expect(within(catalog).getByText('190,000원')).toBeInTheDocument()
  expect(
    within(catalog).getByText(/월 200크레딧 · 공백 포함 원문 20만 자, 약 100페이지 상당/),
  ).toBeInTheDocument()
  expect(within(catalog).getByText('Pro')).toBeInTheDocument()
  expect(within(catalog).getByText('599,000원')).toBeInTheDocument()
  expect(
    within(catalog).getByText(/월 1,000크레딧 · 공백 포함 원문 100만 자, 약 500페이지 상당/),
  ).toBeInTheDocument()
  for (const plan of ['Start', 'Basic', 'Pro']) {
    const card = screen.getByRole('radio', { name: plan }).closest('li')
    expect(card).not.toBeNull()
    expect(
      within(card!)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['텍스트 변환', '쉬운 말 사전 추천', 'DOCX, HWPX, TEXT 내려받기'])
  }
  expect(screen.getByText(/재변환도 대상 원문 분량만큼 이용량에 포함/)).toBeInTheDocument()
  // 서버 목록을 모르는 화면이다 — 「판다」도 「안 판다」도 말하지 않는다.
  expect(screen.queryByText('월 정기결제')).not.toBeInTheDocument()
  expect(screen.queryByText('결제 준비 중')).not.toBeInTheDocument()
})

it('서버 카탈로그 픽스처와 가격표가 같은 금액·제공량을 말한다', () => {
  expect(
    TARGET_PLANS.map((plan) => ({
      id: plan.id,
      allowance: plan.monthlyCredits,
      monthly_price: plan.monthlyPriceWon,
    })),
  ).toEqual(
    ALL_OFFERS.map((offer) => ({
      id: offer.id,
      allowance: offer.allowance,
      monthly_price: offer.monthly_price,
    })),
  )
})

it('서버 금액이나 제공량이 가격표와 다르면 그 플랜은 결제 준비 중이다', async () => {
  const user = userEvent.setup()
  const checkout = vi.fn()
  render(
    <TargetPlanCatalog
      workspaceId="w1"
      live
      checkoutEnabled
      tossEnabled
      serverPlans={[
        ALL_OFFERS[0]!,
        { id: 'basic', name: 'Basic', allowance: 200, monthly_price: 180_000 },
        { id: 'pro', name: 'Pro', allowance: 900, monthly_price: 599_000 },
      ]}
      onCheckout={checkout}
    />,
  )

  const catalog = screen.getByRole('list', { name: '월 플랜 선택' })
  expect(within(catalog).getAllByText('월 정기결제')).toHaveLength(1)
  expect(within(catalog).getAllByText('결제 준비 중')).toHaveLength(2)

  // 고지 금액(가격표)과 다른 금액이 청구되는 길은 닫는다 — 동의도 받지 않는다.
  await user.click(screen.getByRole('radio', { name: 'Basic' }))
  expect(screen.getByRole('button', { name: 'Basic 결제 준비 중' })).toBeDisabled()
  expect(screen.queryByLabelText(/금액, 제공량, 매월 자동결제/)).not.toBeInTheDocument()
  await user.click(screen.getByRole('radio', { name: 'Pro' }))
  expect(screen.getByRole('button', { name: 'Pro 결제 준비 중' })).toBeDisabled()
  expect(checkout).not.toHaveBeenCalled()
})

it('서버 목록을 모르면 배지를 그리지 않고 결제도 열지 않는다', () => {
  render(<TargetPlanCatalog workspaceId="w1" live checkoutEnabled tossEnabled />)

  expect(screen.queryByText('월 정기결제')).not.toBeInTheDocument()
  expect(screen.queryByText('결제 준비 중')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: /정기결제 시작/ })).toBeDisabled()
  expect(screen.queryByLabelText(/금액, 제공량, 매월 자동결제/)).not.toBeInTheDocument()
})

it('실결제 환경에서도 세 플랜 카드를 모두 보여준다', () => {
  render(
    <TargetPlanCatalog
      workspaceId="w1"
      live
      checkoutEnabled
      tossEnabled
      serverPlans={ALL_OFFERS}
    />,
  )
  for (const name of ['Start', 'Basic', 'Pro']) {
    expect(screen.getByRole('radio', { name })).toBeInTheDocument()
  }
  expect(screen.getAllByText('월 정기결제')).toHaveLength(3)
  expect(screen.queryByText('결제 준비 중')).not.toBeInTheDocument()
  expect(screen.queryByText(/실제 금액은 청구되지 않습니다/)).not.toBeInTheDocument()
  expectFullDisclosure('start')
})

it.each(ALL_PLANS)(
  '%s를 고르면 상품·금액·제공 기간·해지·환불 기준을 그 플랜 값으로 고지한다',
  async (plan) => {
    const user = userEvent.setup()
    render(
      <TargetPlanCatalog
        workspaceId="w1"
        live
        checkoutEnabled
        tossEnabled
        serverPlans={ALL_OFFERS}
      />,
    )

    await user.click(screen.getByRole('radio', { name: PLAN_NAMES[plan] }))
    const disclosure = expectFullDisclosure(plan)
    expect(screen.getByText(PLAN_CHANGE_LINE)).toBeInTheDocument()

    // 환불 신청 창구는 화면 리터럴이 아니라 회사 정보 구성값을 읽는다.
    const refundValue = within(disclosure).getByText('환불').nextElementSibling
    expect(refundValue).toHaveTextContent(COMPANY_INFO.supportEmail)
    if (COMPANY_INFO.phoneNumber !== null) {
      expect(refundValue).toHaveTextContent(COMPANY_INFO.phoneNumber)
    }

    const terms = within(disclosure).getByRole('link', {
      name: '이용약관 제9조(유료 이용) 해지·환불 기준 보기',
    })
    expect(terms).toHaveAttribute('href', '/terms')
    expect(terms.closest('dd')).toBe(refundValue)
  },
)

it('결제를 아직 열지 않은 화면에서도 같은 정기결제 고지를 보여준다', () => {
  render(<TargetPlanCatalog workspaceId={null} />)
  expectFullDisclosure('start')
  expect(screen.getByText(PLAN_CHANGE_LINE)).toBeInTheDocument()
})

it('고른 플랜의 이름·가격으로 결제 버튼 문구를 적고 그 플랜으로 결제를 시작한다', async () => {
  const user = userEvent.setup()
  const checkout = vi.fn()
  render(
    <TargetPlanCatalog
      workspaceId="w1"
      live
      checkoutEnabled
      tossEnabled
      serverPlans={ALL_OFFERS}
      onCheckout={checkout}
    />,
  )

  await user.click(screen.getByRole('radio', { name: 'Basic' }))
  await user.click(screen.getByLabelText(/금액, 제공량, 매월 자동결제/))
  await user.click(screen.getByRole('button', { name: 'Basic 월 190,000원 정기결제 시작' }))
  expect(checkout).toHaveBeenCalledExactlyOnceWith('basic', false)
})

it('플랜 선택을 바꾸면 동의 체크를 푼다', async () => {
  const user = userEvent.setup()
  const checkout = vi.fn()
  render(
    <TargetPlanCatalog
      workspaceId="w1"
      live
      checkoutEnabled
      tossEnabled
      serverPlans={ALL_OFFERS}
      onCheckout={checkout}
    />,
  )

  await user.click(screen.getByLabelText(/금액, 제공량, 매월 자동결제/))
  expect(screen.getByLabelText(/금액, 제공량, 매월 자동결제/)).toBeChecked()

  await user.click(screen.getByRole('radio', { name: 'Pro' }))
  expect(screen.getByLabelText(/금액, 제공량, 매월 자동결제/)).not.toBeChecked()
  expect(screen.getByRole('button', { name: 'Pro 월 599,000원 정기결제 시작' })).toBeDisabled()
  expect(checkout).not.toHaveBeenCalled()
})

it('서버가 팔지 않는 플랜은 결제 준비 중이고 버튼이 막힌다', async () => {
  const user = userEvent.setup()
  const checkout = vi.fn()
  render(
    <TargetPlanCatalog
      workspaceId="w1"
      live
      checkoutEnabled
      tossEnabled
      serverPlans={START_ONLY}
      onCheckout={checkout}
    />,
  )

  const catalog = screen.getByRole('list', { name: '월 플랜 선택' })
  expect(within(catalog).getAllByText('결제 준비 중')).toHaveLength(2)
  expect(within(catalog).getAllByText('월 정기결제')).toHaveLength(1)

  await user.click(screen.getByRole('radio', { name: 'Basic' }))
  expect(screen.getByRole('button', { name: 'Basic 결제 준비 중' })).toBeDisabled()
  // 고지는 고른 플랜을 따른다 — 팔지 않는 플랜도 같은 항목을 그 플랜 값으로 읽는다.
  expectFullDisclosure('basic')
  expect(checkout).not.toHaveBeenCalled()
})

it('팔지 않는 플랜을 고르면 결제 동의를 받지 않는다', async () => {
  const user = userEvent.setup()
  render(
    <TargetPlanCatalog
      workspaceId="w1"
      live
      checkoutEnabled
      tossEnabled
      serverPlans={START_ONLY}
    />,
  )

  expect(screen.getByLabelText(/금액, 제공량, 매월 자동결제/)).toBeInTheDocument()
  await user.click(screen.getByRole('radio', { name: 'Basic' }))
  expect(screen.queryByLabelText(/금액, 제공량, 매월 자동결제/)).not.toBeInTheDocument()
  await user.click(screen.getByRole('radio', { name: 'Start' }))
  expect(screen.getByLabelText(/금액, 제공량, 매월 자동결제/)).toBeInTheDocument()
})

// 약관 부칙은 Start 조건을 2026-11-01, Basic·Pro 조건을 2026-12-11부터 적용한다.
it('유료 서비스 적용일은 고른 플랜의 것을 보여준다', async () => {
  const user = userEvent.setup()
  render(
    <TargetPlanCatalog
      workspaceId="w1"
      live
      checkoutEnabled
      tossEnabled
      serverPlans={ALL_OFFERS}
    />,
  )
  expect(screen.getByText('유료 서비스 적용일: 2026년 11월 1일')).toBeInTheDocument()
  expect(screen.getByLabelText(/금액, 제공량, 매월 자동결제/)).toBeInTheDocument()

  await user.click(screen.getByRole('radio', { name: 'Basic' }))
  expect(screen.getByText('유료 서비스 적용일: 2026년 12월 11일')).toBeInTheDocument()
  await user.click(screen.getByRole('radio', { name: 'Pro' }))
  expect(screen.getByText('유료 서비스 적용일: 2026년 12월 11일')).toBeInTheDocument()
})

// 이용 중인 구독이 있으면 신규 결제 동의·버튼은 혼동을 줄 뿐이라 감춘다.
// 갱신 중단(canceling) 상태에서도 참이어야 하므로 「구독 갱신 중단」 같은 조작을 문구에 약속하지 않는다.
const SUBSCRIBED_LINE =
  '이미 이용 중인 구독이 있습니다. 구독 상태와 결제 카드는 위 구독 정보에서 확인·변경할 수 있습니다.'
const SUBSCRIBED_CASES: [string, { live?: boolean }][] = [
  ['결제 연동 확인', {}],
  ['live 결제', { live: true }],
]

it.each(SUBSCRIBED_CASES)(
  '이미 이용 중인 구독이 있으면 %s 화면에서도 동의와 결제 버튼을 감춘다',
  (_label, props) => {
    render(
      <TargetPlanCatalog
        workspaceId="w1"
        checkoutEnabled
        tossEnabled
        serverPlans={ALL_OFFERS}
        activePlanId="basic"
        {...props}
      />,
    )

    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/금액, 제공량, 매월 자동결제/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /정기결제 시작/ })).not.toBeInTheDocument()
    expect(screen.queryByText(/실제 금액은 청구되지 않습니다/)).not.toBeInTheDocument()
    expect(screen.queryByText(/현재 신규 구독 접수를 준비하고 있습니다/)).not.toBeInTheDocument()
    expect(screen.getByText(SUBSCRIBED_LINE)).toBeInTheDocument()

    // 플랜 목록·「이용 중」 배지·상품 고지·크레딧 계산 안내는 그대로 남는다.
    const catalog = screen.getByRole('list', { name: '월 플랜 선택' })
    expect(within(catalog).getByRole('radio', { name: 'Basic' })).toBeInTheDocument()
    expect(within(catalog).getByText('이용 중')).toBeInTheDocument()
    expectFullDisclosure('start')
    expect(screen.getByText(/재변환도 대상 원문 분량만큼 이용량에 포함/)).toBeInTheDocument()
  },
)

it('구독이 없으면 동의 체크박스와 결제 버튼을 그대로 보여준다', () => {
  render(
    <TargetPlanCatalog
      workspaceId="w1"
      checkoutEnabled
      tossEnabled
      serverPlans={ALL_OFFERS}
      activePlanId={null}
    />,
  )

  expect(screen.getByLabelText(/금액, 제공량, 매월 자동결제/)).toBeInTheDocument()
  expect(
    screen.getByRole('button', { name: 'Start 월 99,000원 정기결제 시작' }),
  ).toBeInTheDocument()
  expect(screen.queryByText(SUBSCRIBED_LINE)).not.toBeInTheDocument()
})

it('구독이 생겼다 사라지면 동의 체크박스가 체크된 상태로 돌아오지 않는다', async () => {
  const user = userEvent.setup()
  const props = {
    workspaceId: 'w1',
    checkoutEnabled: true,
    tossEnabled: true,
    serverPlans: ALL_OFFERS,
  }
  const { rerender } = render(<TargetPlanCatalog {...props} activePlanId={null} />)

  await user.click(screen.getByLabelText(/금액, 제공량, 매월 자동결제/))
  expect(screen.getByLabelText(/금액, 제공량, 매월 자동결제/)).toBeChecked()

  rerender(<TargetPlanCatalog {...props} activePlanId="start" />)
  rerender(<TargetPlanCatalog {...props} activePlanId={null} />)

  expect(screen.getByLabelText(/금액, 제공량, 매월 자동결제/)).not.toBeChecked()
  expect(screen.getByRole('button', { name: 'Start 월 99,000원 정기결제 시작' })).toBeDisabled()
})

it('결제를 열지 않은 화면에서도 이용 중이면 구독 접수 준비 문구 대신 이용 중 안내만 보여준다', () => {
  render(<TargetPlanCatalog workspaceId="w1" activePlanId="start" />)

  expect(screen.getByText(SUBSCRIBED_LINE)).toBeInTheDocument()
  expect(screen.queryByText(/현재 신규 구독 접수를 준비하고 있습니다/)).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /정기결제 시작/ })).not.toBeInTheDocument()
  expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
})
