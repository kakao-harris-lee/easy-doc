import { PaymentActions } from './PaymentActions'
import { openTossBilling } from '../../billing/toss'
import { useEffect, useRef, useState } from 'react'
import { ApiError } from '../../api/client'
import {
  cancelSubscription,
  checkoutSubscription,
  getSubscription,
  type SubscriptionOverview,
  type SubscriptionPlanId,
} from '../../api/subscriptions'
import { MONTHLY_CONSENT_VERSIONS, serverSellsPlan } from '../../billing/plans'
import { formatCredits } from '../../lib/credits'
import { Button } from '../ui/Button'
import { TargetPlanCatalog } from './TargetPlanCatalog'

const won = (amount: number) => `${amount.toLocaleString('ko-KR')}원`
const date = (value: string) =>
  new Date(value).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul' })

export function SubscriptionCard({
  workspaceId,
  onChanged,
  admin = false,
  hidePayments = false,
}: {
  workspaceId: string
  onChanged?: () => void
  admin?: boolean
  hidePayments?: boolean
}) {
  const [view, setView] = useState<SubscriptionOverview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const order = useRef<{ id: string; plan: string; fail: boolean } | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    getSubscription(workspaceId, controller.signal, admin)
      .then((data) => {
        if (!controller.signal.aborted) setView(data)
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted)
          setError(cause instanceof ApiError ? cause.message : '구독 정보를 불러오지 못했습니다.')
      })
    return () => controller.abort()
  }, [workspaceId, admin])

  useEffect(() => {
    if (
      !view?.pending &&
      view?.billing_state !== 'issuing' &&
      view?.billing_state !== 'revoking' &&
      view?.billing_state !== 'cancel_requested'
    )
      return
    const controller = new AbortController()
    const timer = window.setInterval(() => {
      void getSubscription(workspaceId, controller.signal, admin)
        .then((data) => {
          if (!controller.signal.aborted) setView(data)
        })
        .catch(() => {
          /* Existing state stays visible while recovery continues. */
        })
    }, 5000)
    return () => {
      controller.abort()
      window.clearInterval(timer)
    }
  }, [workspaceId, admin, view?.pending, view?.billing_state])

  /**
   * 신규 결제에는 플랜이 반드시 따라온다 — 기본값으로 Start를 쓰면 호출부가 플랜을 빠뜨린
   * 것과 Start를 고른 것이 구별되지 않는다. 취소는 플랜을 쓰지 않는다.
   */
  async function act(
    action: { cancel: true } | { cancel: false; plan: SubscriptionPlanId; fail: boolean },
  ) {
    setBusy(true)
    setError(null)
    setMessage(null)
    try {
      // 카탈로그 버튼의 `disabled`를 거치지 않고 들어온 호출을 막는다. 이 확인은 버튼을
      // 그린 것과 같은 `view`를 읽으므로 버튼과 함께 낡는다 — 그사이 서버 카탈로그가
      // 바뀐 경우를 막는 것은 서버의 등록 검증이다.
      if (!action.cancel && serverSellsPlan(view?.plans, action.plan) !== true) {
        setError('선택한 플랜을 지금 결제할 수 없습니다. 플랜과 금액을 다시 확인해 주세요.')
        return
      }
      if (!action.cancel && view?.toss_enabled) {
        if (view.billing_environment === 'toss_live')
          await openTossBilling(
            workspaceId,
            action.plan,
            false,
            'purchase',
            MONTHLY_CONSENT_VERSIONS[action.plan],
          )
        else await openTossBilling(workspaceId, action.plan, action.fail)
        return
      }
      if (
        !action.cancel &&
        (order.current === null ||
          order.current.plan !== action.plan ||
          order.current.fail !== action.fail)
      ) {
        order.current = { id: crypto.randomUUID(), plan: action.plan, fail: action.fail }
      }
      const result = action.cancel
        ? await cancelSubscription(workspaceId)
        : await checkoutSubscription(workspaceId, action.plan, order.current!.id, action.fail)
      setView(result)
      const declined =
        !action.cancel &&
        result.payments.find((payment) => payment.id === order.current?.id)?.status === 'failed'
      setMessage(
        action.cancel
          ? result.subscription?.status === 'canceling'
            ? '다음 자동결제가 중단되었습니다. 현재 이용 기간이 끝나면 구독이 종료됩니다.'
            : '카드 등록이 취소되었습니다.'
          : declined
            ? '결제가 거절되었습니다. 이용량은 그대로입니다.'
            : '구독이 적용되었습니다. 실제 금액은 청구되지 않았습니다.',
      )
      order.current = null
      onChanged?.()
    } catch (cause) {
      setError(
        cause instanceof ApiError
          ? cause.message
          : '처리 결과를 확인하지 못했습니다. 같은 요청으로 다시 시도해 주세요.',
      )
    } finally {
      setBusy(false)
    }
  }

  async function changeCard() {
    if (!view?.subscription || !['active', 'past_due'].includes(view.subscription.status)) return
    setBusy(true)
    setError(null)
    try {
      // 서버는 카드 변경에서 구독의 플랜과 같은 id를 요구한다. 플랜 id는 서버가 소유한
      // 값이라 그대로 돌려보낸다 — 화면이 아는 세 플랜으로 다시 좁히지 않는다.
      const plan = view.subscription.plan_id as SubscriptionPlanId
      await openTossBilling(workspaceId, plan, false, 'replace_card')
    } catch (cause) {
      setError(
        cause instanceof ApiError
          ? cause.message
          : '카드 변경을 완료하지 못했습니다. 기존 카드와 구독 상태를 확인한 뒤 다시 시도하세요.',
      )
    } finally {
      setBusy(false)
    }
  }

  const live = view?.billing_environment === 'toss_live'
  const billingAvailable = Boolean(
    view?.mock_enabled || (view?.toss_enabled && view?.purchase_enabled === true),
  )
  const current = view?.subscription
  const active = current?.status === 'active' || current?.status === 'canceling'
  return (
    <div className="contents">
      <section
        aria-label="월 구독 플랜"
        className="order-1 rounded-xl border border-border bg-card p-5"
      >
        <h2 className="text-sm font-semibold text-muted-foreground">월 구독 플랜</h2>
        {error && (
          <p role="alert" className="mt-3 text-sm text-danger">
            {error}
          </p>
        )}
        {message && (
          <p role="status" className="mt-3 text-sm">
            {message}
          </p>
        )}
        {view === null ? (
          !error && (
            <p role="status" className="mt-3 text-sm">
              구독 정보를 불러오는 중입니다…
            </p>
          )
        ) : (
          <>
            <p className="mt-3 text-2xl font-bold">
              {active
                ? (view.plans.find((item) => item.id === current.plan_id)?.name ?? current.plan_id)
                : billingAvailable
                  ? '선택한 플랜 없음'
                  : '구독 서비스 준비 중'}
            </p>
            {(billingAvailable || current) && (
              <p className="mt-2 text-sm font-medium text-primary">신용·체크카드 · 월 정기결제</p>
            )}
            {active && (
              <>
                <p className="mt-2 text-sm">
                  월 {won(current.monthly_price)} · {formatCredits(current.allowance)}크레딧
                </p>
                <p className="mt-1 text-sm text-muted-foreground">
                  {date(current.cycle_ends_at)}{' '}
                  {current.status === 'canceling'
                    ? '구독 종료 예정'
                    : live && view.auto_charge_enabled !== false
                      ? '이용 기간 종료 / 다음 결제 예정'
                      : '이용 기간 종료'}
                </p>
              </>
            )}
            {view.card_last_four && /^\d{4}$/.test(view.card_last_four) && (
              <p className="mt-2 text-sm">등록 카드 •••• {view.card_last_four}</p>
            )}
            {view.current_period_start && (
              <p className="mt-2 text-sm">이용 시작일: {date(view.current_period_start)}</p>
            )}
            {current?.status !== 'canceling' &&
              view.next_billing_at &&
              view.auto_charge_enabled !== false && (
                <p className="mt-1 text-sm">다음 청구 예정: {date(view.next_billing_at)}</p>
              )}
            {view.billing_state && (
              <p className="mt-1 text-sm">
                카드 연결 상태:{' '}
                {
                  {
                    authorizing: '등록 대기',
                    issuing: '등록 결과 확인 중',
                    active: '연결됨',
                    revoking: '삭제 처리 중',
                    revoked: '해제됨',
                    needs_card: '카드 재등록 필요',
                    cancel_requested: '등록 취소 처리 중',
                    manual_review: '관리자 확인 필요',
                  }[view.billing_state]
                }
              </p>
            )}
            {view.billing_state === 'needs_card' && current?.status !== 'canceling' && (
              <p role="alert" className="mt-2 text-danger">
                등록한 카드로 결제할 수 없습니다. 결제 카드 변경을 눌러 카드를 다시 등록해 주세요.
                이미 결제한 이용 기간과 크레딧은 유지됩니다.
              </p>
            )}
            {(view.manual_review || view.billing_state === 'manual_review') && (
              <p role="status" className="mt-2 text-danger">
                결제 결과를 관리자가 확인하고 있습니다. 중복 결제를 방지하기 위해 새 결제를 시작할
                수 없습니다.
              </p>
            )}
            {view.retry_at && (
              <p className="mt-2 text-sm">
                다음 재시도:{' '}
                {new Date(view.retry_at).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })} ·{' '}
                {view.retry_count ?? 0}회 시도
              </p>
            )}
            {current?.status === 'past_due' && (
              <p className="mt-2 text-sm text-danger">갱신 결제가 실패해 구독이 중단되었습니다.</p>
            )}
            {current?.status === 'expired' && (
              <p className="mt-2 text-sm text-muted-foreground">이전 구독이 종료되었습니다.</p>
            )}
            {!billingAvailable && !current && (
              <p className="mt-2 text-sm text-muted-foreground">
                현재 신규 구독 접수를 준비하고 있습니다.
              </p>
            )}
            {!admin && current?.status === 'active' && (
              <div className="mt-4">
                <p className="text-sm text-muted-foreground">
                  갱신을 중단하면 다음 결제가 멈춥니다. 카드 환불은 고객 지원에서 신청할 수
                  있습니다.
                </p>
                <Button
                  variant="ghost"
                  className="mt-4"
                  disabled={busy}
                  onClick={() => void act({ cancel: true })}
                >
                  구독 갱신 중단
                </Button>
              </div>
            )}
            {!admin && view.toss_enabled && !active && view.billing_state === 'authorizing' && (
              <Button
                variant="ghost"
                className="mt-4"
                disabled={busy || view.pending}
                onClick={() => void act({ cancel: true })}
              >
                카드 등록 취소
              </Button>
            )}
            {!admin &&
              (billingAvailable || live) &&
              view.toss_enabled &&
              current &&
              ['active', 'past_due'].includes(current.status) && (
                <Button
                  variant="ghost"
                  className="mt-4"
                  disabled={
                    busy ||
                    view.manual_review ||
                    view.billing_state === 'manual_review' ||
                    view.billing_state === 'cancel_requested' ||
                    view.billing_state === 'revoking' ||
                    (view.pending && !view.retry_at)
                  }
                  onClick={() => void changeCard()}
                >
                  결제 카드 변경
                </Button>
              )}
            {view.billing_state === 'issuing' && (
              <p role="status" className="mt-3 text-sm">
                카드 등록 결과 확인 중입니다. 자동으로 다시 확인합니다.
              </p>
            )}
            {view.pending && (
              <p role="status" className="mt-3 text-sm">
                결제 결과 확인 중입니다. 자동으로 다시 확인합니다.
              </p>
            )}
            {!hidePayments && view.payments.length > 0 && (
              <details className="mt-4 border-t border-border pt-3 text-sm">
                <summary className="cursor-pointer">
                  {admin && !live ? '테스트 결제 내역' : '결제 내역'}
                </summary>
                <p className="mt-2 text-xs text-muted-foreground">
                  {live
                    ? '승인된 카드 결제와 환불 내역입니다.'
                    : '실제 청구가 없는 결제 연동 확인 기록입니다. 카드 영수증이나 세무 증빙으로 사용할 수 없습니다.'}
                </p>
                <ul className="mt-2 space-y-2">
                  {view.payments.map((payment) => (
                    <li key={payment.id}>
                      {payment.approved_at
                        ? date(payment.approved_at)
                        : payment.status === 'failed'
                          ? date(payment.created_at)
                          : '승인 시각 미상'}{' '}
                      · {payment.status === 'failed' ? '결제 시도' : '승인'} {won(payment.amount)} ·{' '}
                      {
                        {
                          paid: '성공',
                          failed: '실패',
                          partially_refunded: '부분 환불',
                          refunded: '환불 완료',
                        }[payment.status]
                      }
                      {(payment.refunded_amount ?? 0) > 0 && (
                        <p>
                          {payment.provider === 'toss_live' ? '실제 환불' : '테스트 환불'}{' '}
                          {won(payment.refunded_amount ?? 0)} · 차액{' '}
                          {won(payment.amount - (payment.refunded_amount ?? 0))}
                        </p>
                      )}
                      <PaymentActions
                        key={`${workspaceId}:${payment.id}`}
                        workspace={workspaceId}
                        payment={payment}
                        admin={admin}
                        pending={view.pending}
                        onChanged={() => {
                          void getSubscription(workspaceId, undefined, admin).then(setView)
                          onChanged?.()
                        }}
                      />
                    </li>
                  ))}
                </ul>
              </details>
            )}
            <div className="mt-5 border-t border-border pt-4 text-sm text-muted-foreground">
              <p>유료 서비스는 신용·체크카드로 결제합니다.</p>
              <p className="mt-1">결제 증빙은 카드 영수증(매출전표)을 사용합니다.</p>
            </div>
          </>
        )}
      </section>
      {!admin && (
        <TargetPlanCatalog
          workspaceId={workspaceId}
          checkoutEnabled={Boolean(
            billingAvailable && view?.purchase_enabled !== false && !view?.manual_review,
          )}
          serverPlans={view?.plans}
          tossEnabled={Boolean(view?.toss_enabled)}
          live={live}
          pending={Boolean(
            view?.pending ||
            view?.manual_review ||
            view?.billing_state === 'manual_review' ||
            view?.billing_state === 'cancel_requested' ||
            view?.billing_state === 'revoking',
          )}
          busy={busy}
          activePlanId={active ? (current?.plan_id ?? null) : null}
          className="order-3 md:col-span-2"
          onCheckout={(selectedPlan, simulateFailure) => {
            void act({ cancel: false, plan: selectedPlan, fail: simulateFailure })
          }}
        />
      )}
    </div>
  )
}
