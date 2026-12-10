import { useState } from 'react'

import type { SubscriptionPlanOffer } from '../../api/subscriptions'
import { serverSellsPlan } from '../../billing/plans'
import { TARGET_PLANS, type TargetPlan } from '../../content/plans/targetPlans'
import { Badge } from '../ui/Badge'
import { Button } from '../ui/Button'
import { formatCredits } from '../../lib/credits'
import { COMPANY_INFO } from '../../config/company'

// Start·Basic·Pro 세 플랜을 모두 판다. 카드는 결제 환경과 무관하게 세 개를 보이고, 실제로
// 결제할 수 있는 플랜은 서버 카탈로그(`serverPlans`)가 가격표와 같은 금액·제공량으로 파는
// 플랜뿐이다 — 그래서 이 화면은 세 플랜을 파는 서버와 Start 하나만 파는 서버 모두와 맞는다.
// 서버 카탈로그를 아직 모르면 배지를 달지 않는다: 「모른다」와 「안 판다」는 다른 말이다.
// 고지 항목과 적용일도 고른 플랜의 가격표를 읽는다.

// 환불 신청 창구는 회사 정보 구성값 한 곳에서 읽는다. 전화번호는 미확정이면 `null`이라 빼고 적는다.
const REFUND_CONTACT =
  COMPANY_INFO.phoneNumber === null
    ? COMPANY_INFO.supportEmail
    : `${COMPANY_INFO.supportEmail} 또는 ${COMPANY_INFO.phoneNumber}`

const FIRST_PLAN = TARGET_PLANS[0]!

interface TargetPlanCatalogProps {
  workspaceId: string | null
  checkoutEnabled?: boolean
  tossEnabled?: boolean
  live?: boolean
  pending?: boolean
  busy?: boolean
  activePlanId?: string | null
  /**
   * 서버 카탈로그(`GET …/subscription`의 `plans`). 목록에 없거나 금액·제공량이 가격표와
   * 다른 플랜은 「결제 준비 중」이다. 아직 조회하지 않았으면 넘기지 않는다(`undefined`).
   */
  serverPlans?: readonly SubscriptionPlanOffer[]
  className?: string
  onCheckout?: (planId: TargetPlan['id'], simulateFailure: boolean) => void
}

export function TargetPlanCatalog({
  workspaceId,
  checkoutEnabled = false,
  tossEnabled = false,
  live = false,
  pending = false,
  busy = false,
  activePlanId = null,
  serverPlans,
  className = '',
  onCheckout,
}: TargetPlanCatalogProps) {
  const [selectedPlanId, setSelectedPlanId] = useState<TargetPlan['id']>(FIRST_PLAN.id)
  const [consent, setConsent] = useState(false)
  // 이용 중인 구독(갱신 중단 포함)이 있으면 신규 결제 동의·버튼은 혼동만 주므로 감춘다.
  const subscribed = activePlanId !== null
  const selectedPlan = TARGET_PLANS.find((plan) => plan.id === selectedPlanId) ?? FIRST_PLAN
  // 구독 상태가 바뀌면 동의를 거둔다 — 환불·만료로 다시 결제할 때 체크된 상태로 돌아오지 않게 한다.
  const [consentedPlanId, setConsentedPlanId] = useState(activePlanId)
  if (consentedPlanId !== activePlanId) {
    setConsentedPlanId(activePlanId)
    setConsent(false)
  }
  // `null`은 서버 카탈로그를 아직 모른다는 뜻이다 — 결제는 열지 않고 배지도 달지 않는다.
  const sellable = serverSellsPlan(serverPlans, selectedPlan.id)
  const canCheckout =
    sellable === true &&
    workspaceId !== null &&
    checkoutEnabled &&
    !subscribed &&
    !pending &&
    (!(live || tossEnabled) || consent)
  const buttonLabel =
    sellable === false
      ? `${selectedPlan.name} 결제 준비 중`
      : `${selectedPlan.name} 월 ${selectedPlan.monthlyPriceLabel} 정기결제 시작`

  return (
    <section
      aria-label="플랜 선택 및 결제"
      className={`rounded-xl border border-border bg-card p-5 ${className}`.trim()}
    >
      <p className="text-sm text-muted-foreground">
        플랜을 선택해 월 제공량과 결제 금액을 확인하세요.
      </p>
      <ul aria-label="월 플랜 선택" className="mt-4 grid gap-3 sm:grid-cols-3">
        {TARGET_PLANS.map((plan) => {
          const selected = selectedPlanId === plan.id
          const active = activePlanId === plan.id
          return (
            <li
              key={plan.id}
              className={`rounded-lg border p-3 text-sm ${
                selected ? 'border-primary ring-2 ring-primary/20' : 'border-border'
              }`}
            >
              <label className="flex cursor-pointer items-start gap-3">
                <input
                  type="radio"
                  name="target-plan"
                  className="mt-1"
                  checked={selected}
                  disabled={busy || pending}
                  aria-label={plan.name}
                  onChange={() => {
                    setSelectedPlanId(plan.id)
                    // 동의는 지금 보이는 플랜의 고지에 대한 것이어야 한다.
                    setConsent(false)
                  }}
                />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2 font-medium">
                    {plan.name}
                    {serverSellsPlan(serverPlans, plan.id) === true && (
                      <Badge tone="success">월 정기결제</Badge>
                    )}
                    {serverSellsPlan(serverPlans, plan.id) === false && (
                      <Badge tone="neutral">결제 준비 중</Badge>
                    )}
                    {active && <Badge tone="info">이용 중</Badge>}
                  </span>
                  <span className="mt-1 block text-xs text-muted-foreground">{plan.audience}</span>
                  <span className="mt-2 block">
                    월 {formatCredits(plan.monthlyCredits)}크레딧 · {plan.sourceCharacters},{' '}
                    {plan.pageEquivalent}
                  </span>
                  <span className="mt-2 block text-base font-semibold">
                    {plan.monthlyPriceLabel}
                  </span>
                </span>
              </label>
              <ul className="mt-3 space-y-1 text-xs text-muted-foreground">
                {plan.features.map((feature) => (
                  <li key={feature.label}>{feature.label}</li>
                ))}
              </ul>
            </li>
          )
        })}
      </ul>
      <div className="mt-4 border-t border-border pt-4">
        <div className="space-y-2 text-sm">
          <section aria-label={`${selectedPlan.name} 월 정기결제 안내`}>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
              <dt className="font-semibold">상품명</dt>
              <dd>{selectedPlan.name} 월 정기결제</dd>
              <dt className="font-semibold">제공 내용</dt>
              <dd>
                매월 {formatCredits(selectedPlan.monthlyCredits)}크레딧 (
                {selectedPlan.sourceCharacters}, {selectedPlan.pageEquivalent})
              </dd>
              <dt className="font-semibold">결제 금액</dt>
              <dd>월 {selectedPlan.monthlyPriceLabel} (VAT 포함)</dd>
              <dt className="font-semibold">제공 기간</dt>
              <dd>1개월 (결제 승인일부터), 매월 자동결제</dd>
              <dt className="font-semibold">해지 방법</dt>
              <dd>
                구독 중에는 플랜·사용량 화면에 나타나는 「구독 갱신 중단」 버튼으로 다음 결제를 멈출
                수 있고, 이미 결제한 기간은 끝까지 이용할 수 있습니다.
              </dd>
              <dt className="font-semibold">환불</dt>
              <dd>
                결제 후 7일 이내·크레딧 미사용 시 전액 환불, 그 밖에는 사용하지 않은 크레딧 비율만큼
                환불합니다. {REFUND_CONTACT}로 신청하세요.{' '}
                <a className="underline" href="/terms" target="_blank" rel="noopener noreferrer">
                  이용약관 제9조(유료 이용) 해지·환불 기준 보기
                </a>
              </dd>
            </dl>
          </section>
          <p>
            이용 기간 중에는 플랜을 바꿀 수 없습니다. 다른 플랜은 구독 갱신을 중단하고 이용 기간이
            끝난 뒤 결제할 수 있습니다.
          </p>
          {live && <p>유료 서비스 적용일: {selectedPlan.paidServiceStart}</p>}
          {checkoutEnabled && !subscribed && sellable === true && (live || tossEnabled) && (
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                checked={consent}
                disabled={busy || pending}
                onChange={(event) => setConsent(event.target.checked)}
              />
              금액, 제공량, 매월 자동결제, 갱신 중단 및 환불 조건을 확인하고 동의합니다.
            </label>
          )}
        </div>

        <p className="text-xs text-muted-foreground">
          공백 포함 원문 100자마다 0.1크레딧으로 계산하며, 1자라도 남으면 올림합니다. 재변환도 대상
          원문 분량만큼 이용량에 포함됩니다. 남은 이용량은 다음 결제 주기로 이월되지 않습니다.
        </p>
        {!live && checkoutEnabled && !subscribed && (
          <p className="mt-3 text-xs text-muted-foreground">
            결제 연동 확인 중이며 실제 금액은 청구되지 않습니다.
          </p>
        )}
        {subscribed ? (
          <p className="mt-3 text-sm text-muted-foreground">
            이미 이용 중인 구독이 있습니다. 구독 상태와 결제 카드는 위 구독 정보에서 확인·변경할 수
            있습니다.
          </p>
        ) : checkoutEnabled ? (
          <Button
            className="mt-3"
            disabled={!canCheckout || busy}
            onClick={() => onCheckout?.(selectedPlan.id, false)}
          >
            {busy ? '처리 중…' : buttonLabel}
          </Button>
        ) : (
          <p className="mt-3 text-sm text-muted-foreground">
            현재 신규 구독 접수를 준비하고 있습니다.
          </p>
        )}
        {workspaceId === null && (
          <p className="mt-2 text-xs text-muted-foreground">
            작업 공간을 선택하면 결제할 수 있습니다.
          </p>
        )}
      </div>
    </section>
  )
}
