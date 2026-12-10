import type { SubscriptionPlanId, SubscriptionPlanOffer } from '../api/subscriptions'
import { TARGET_PLANS } from '../content/plans/targetPlans'

/**
 * 결제 화면 고지의 판. 계약값이라 플랜마다 명시한다 — 서버는 실결제 신규 구매에서
 * 요청한 플랜의 판만 받고, 다른 판을 보내면 400으로 거절한다.
 */
export const MONTHLY_CONSENT_VERSIONS: Record<SubscriptionPlanId, string> = {
  start: 'start-monthly-v1',
  basic: 'basic-monthly-v1',
  pro: 'pro-monthly-v1',
}

/**
 * 서버가 그 플랜을 가격표와 같은 금액·제공량으로 팔고 있는가. 서버 카탈로그를 아직
 * 모르면 `null`이다 — 「안 판다」와 구분해야 모르는 것을 단정하지 않는다.
 *
 * 고지 금액은 가격표(`TARGET_PLANS`)에서, 실제 청구는 서버 카탈로그에서 나온다. 두 값이
 * 어긋난 플랜은 동의한 금액과 다른 금액이 청구되는 길이라 결제를 열지 않는다.
 */
export function serverSellsPlan(
  offers: readonly SubscriptionPlanOffer[] | undefined,
  planId: SubscriptionPlanId,
): boolean | null {
  if (offers === undefined) return null
  const priced = TARGET_PLANS.find((plan) => plan.id === planId)
  const offer = offers.find((item) => item.id === planId)
  if (priced === undefined || offer === undefined) return false
  return offer.monthly_price === priced.monthlyPriceWon && offer.allowance === priced.monthlyCredits
}
