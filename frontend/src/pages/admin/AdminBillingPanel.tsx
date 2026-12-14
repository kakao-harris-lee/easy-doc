import { useEffect, useId, useRef, useState } from 'react'
import {
  adminBillingAction,
  getAdminBilling,
  getAdminBillingRequest,
  type AdminBillingView,
} from '../../api/subscriptions'
import { ApiError } from '../../api/client'
import { useAdminOperationKey, readOperation, saveOperation } from './adminOperationStorage'
import { AdminPendingRefunds } from './AdminPendingRefunds'
import { Button } from '../../components/ui/Button'
import { BillingRequestFocus } from './AdminBillingFocus'
import { billingEnvironment, type BillingFocus } from './adminBillingFocusData'

const orderKinds: Record<string, string> = {
  charge: '최초 결제',
  renewal: '갱신 결제',
  refund: '환불',
}
const orderStatuses: Record<string, string> = {
  pending: '대기',
  processing: '처리 중',
  scheduled: '예약',
  manual_review: '확인 필요',
  failed: '실패',
  canceled: '취소',
  suspend_pending: '이용 정지 대기',
}
const refundStatuses: Record<string, string> = {
  pending: '처리 중',
  completed: '완료',
  failed: '실패',
}
const managementActions = {
  'stop-renewal': {
    permission: 'stop_renewal',
    label: '갱신 중단',
    effect: '워크스페이스의 다음 자동 갱신을 중단합니다.',
  },
  'retry-card-deletion': {
    permission: 'retry_card_deletion',
    label: '카드 삭제 재처리',
    effect: '미완료된 등록 카드 삭제를 다시 요청합니다.',
  },
} as const
type ManagementAction = keyof typeof managementActions
type ManagementReview = {
  action: ManagementAction
  workspaceId: string
  reason: string
  view: AdminBillingView
  invalidated?: boolean
}
const cardStates: Record<string, string> = {
  active: '등록됨',
  authorizing: '등록 인증 중',
  issuing: '등록 결과 확인 중',
  revoking: '삭제 진행 중',
  revoked: '삭제 완료',
  needs_card: '등록 필요',
  cancel_requested: '취소 요청됨',
  manual_review: '운영자 확인 필요',
}
function isManagementAction(action: string): action is ManagementAction {
  return action === 'stop-renewal' || action === 'retry-card-deletion'
}

function actionPermission(view: AdminBillingView | null, action: string) {
  const permission = isManagementAction(action)
    ? managementActions[action].permission
    : action.replaceAll('-', '_')
  return view?.allowed_actions?.find((item) => item.action === permission)
}

function matchesReview(review: ManagementReview, workspaceId: string, view: AdminBillingView) {
  const reviewed = actionPermission(review.view, review.action)
  const current = actionPermission(view, review.action)
  return (
    review.workspaceId === workspaceId &&
    review.view.revision === view.revision &&
    (review.view.card_state ?? null) === (view.card_state ?? null) &&
    Boolean(review.view.deletion_pending) === Boolean(view.deletion_pending) &&
    reviewed?.allowed === current?.allowed &&
    (reviewed?.reason ?? null) === (current?.reason ?? null)
  )
}

export function AdminBillingPanel({
  workspaceId,
  onChanged,
  refreshToken = 0,
  operation,
  onLoaded,
  openedRefundPaymentId,
}: {
  workspaceId: string
  refreshToken?: string | number
  onChanged: () => void
  operation?: BillingFocus
  onLoaded?: (view: AdminBillingView, token: string | number) => void
  openedRefundPaymentId?: string
}) {
  const [view, setView] = useState<AdminBillingView | null>(null)
  const [error, setError] = useState<string | null>(null)
  const storageKey = useAdminOperationKey(workspaceId, 'billing')
  const [restored] = useState(() =>
    readOperation<{ action: string; id: string; reason: string; revision?: number }>(storageKey),
  )
  const [reason, setReason] = useState(restored?.reason ?? '')
  const [lastChecked, setLastChecked] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const submitting = useRef(false)
  const [reload, setReload] = useState(0)
  const observationKey = `${workspaceId}:${reload}:${refreshToken}`
  const [viewKey, setViewKey] = useState('')
  const [submittedAction, setSubmittedAction] = useState<string | null>(restored?.action ?? null)
  const [review, setReview] = useState<ManagementReview | null>(null)
  const reviewTitle = useRef<HTMLHeadingElement>(null)
  const reviewTrigger = useRef<HTMLButtonElement | null>(null)
  const reviewHeadingId = useId()
  const request = useRef<{ action: string; id: string; reason: string; revision?: number } | null>(
    restored,
  )
  const polling = useRef({ signature: '', attempt: 0 })
  useEffect(() => {
    if (review && !review.invalidated) reviewTitle.current?.focus()
  }, [review])
  useEffect(() => {
    const controller = new AbortController()
    void getAdminBilling(workspaceId, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) {
          const pendingRequest = request.current
          const status = data.actions?.find(
            (item) => item.operation_id === pendingRequest?.id,
          )?.status
          if (pendingRequest && status && ['completed', 'failed'].includes(status)) {
            saveOperation(storageKey, null)
            request.current = null
            setSubmittedAction(null)
          }
          setView(data)
          setReview((current) =>
            current && !current.invalidated && !matchesReview(current, workspaceId, data)
              ? { ...current, invalidated: true }
              : current,
          )
          onLoaded?.(data, refreshToken)
          setViewKey(observationKey)
          setError(null)
          setLastChecked(new Date().toLocaleString('ko-KR'))
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setViewKey('')
          setError('결제 운영 상태를 불러오지 못했습니다.')
        }
      })
    return () => controller.abort()
  }, [workspaceId, reload, refreshToken, observationKey, storageKey, onLoaded])
  useEffect(() => {
    if (
      !view ||
      viewKey !== observationKey ||
      !(
        view.deletion_pending ||
        [...view.orders, ...view.operations, ...(view.actions ?? [])].some((item) =>
          ['pending', 'processing'].includes(item.status),
        )
      )
    )
      return
    const signature = JSON.stringify([
      view.card_state,
      view.deletion_pending,
      view.orders.map((item) => [item.id, item.status]),
      view.operations.map((item) => [item.operation_id, item.status]),
      view.actions?.map((item) => [item.operation_id, item.status]),
    ])
    if (polling.current.signature !== signature) polling.current = { signature, attempt: 0 }
    const delay = Math.min(30_000, 5000 * 2 ** Math.min(polling.current.attempt, 3))
    const timer = window.setTimeout(() => {
      polling.current.attempt += 1
      setReload((n) => n + 1)
      onChanged()
    }, delay)
    return () => window.clearTimeout(timer)
  }, [view, onChanged, viewKey, observationKey])
  const reviewChanged =
    review !== null && (review.invalidated || review.workspaceId !== workspaceId)
  const reviewValid =
    review !== null && !reviewChanged && review.reason === reason.trim() && !disabled(review.action)

  function startManagementAction(action: ManagementAction, trigger: HTMLButtonElement) {
    if (disabled(action)) return
    if (submittedAction === action) {
      void act(action)
      return
    }
    if (!view) return
    reviewTrigger.current = trigger
    setReview({ action, workspaceId, reason: reason.trim(), view })
  }

  async function act(action: string, confirmation?: ManagementReview) {
    if (submitting.current) return
    if (request.current && request.current.action !== action) return
    if (
      !request.current &&
      isManagementAction(action) &&
      (!reviewValid || confirmation !== review || confirmation?.action !== action)
    )
      return
    if (
      !request.current &&
      (typeof view?.revision !== 'number' || !Number.isSafeInteger(view.revision))
    ) {
      setError('현재 계정 버전을 확인한 뒤 조치할 수 있습니다. 상태를 새로고침해 주세요.')
      return
    }
    submitting.current = true
    setReview(null)
    setBusy(true)
    setError(null)
    let posting = false
    try {
      request.current ??= {
        action,
        id: crypto.randomUUID(),
        reason: confirmation?.reason ?? reason.trim(),
        revision: confirmation?.view.revision ?? view?.revision,
      }
      const submittedRequest = request.current
      setSubmittedAction(submittedRequest.action)
      saveOperation(storageKey, submittedRequest)
      let resolved = false
      if (submittedAction) {
        try {
          const prior = await getAdminBillingRequest(workspaceId, submittedRequest.id)
          resolved = ['completed', 'failed'].includes(prior.status)
        } catch (lookupError) {
          if (!(lookupError instanceof ApiError) || lookupError.status !== 404) throw lookupError
        }
      }
      if (!resolved) {
        posting = true
        await adminBillingAction(
          workspaceId,
          submittedRequest.action,
          submittedRequest.id,
          submittedRequest.reason,
          submittedRequest.revision,
        )
        posting = false
        const latest = await getAdminBillingRequest(workspaceId, submittedRequest.id)
        resolved = ['completed', 'failed'].includes(latest.status)
      }
      if (resolved) {
        saveOperation(storageKey, null)
        request.current = null
        setSubmittedAction(null)
      }
      setReload((n) => n + 1)
      onChanged()
    } catch (cause) {
      let confirmedAbsent = false
      if (posting && cause instanceof ApiError && cause.status === 409 && request.current) {
        try {
          await getAdminBillingRequest(workspaceId, request.current.id)
        } catch (lookupError) {
          confirmedAbsent = lookupError instanceof ApiError && lookupError.status === 404
        }
      }
      if (posting && cause instanceof ApiError && (cause.status === 422 || confirmedAbsent)) {
        saveOperation(storageKey, null)
        request.current = null
        setSubmittedAction(null)
        onChanged()
        setReload((n) => n + 1)
      }
      setError(
        cause instanceof ApiError
          ? cause.message
          : '결과를 확인하지 못했습니다. 같은 조치를 다시 확인하세요.',
      )
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }
  function disabled(action: string) {
    const managed = isManagementAction(action)
    const permission = actionPermission(view, action)
    return (
      busy ||
      !view ||
      (submittedAction === null &&
        (viewKey !== observationKey ||
          typeof view.revision !== 'number' ||
          !Number.isSafeInteger(view.revision) ||
          (managed && view.revision < 0))) ||
      !reason.trim() ||
      (submittedAction !== null && submittedAction !== action) ||
      (submittedAction !== action &&
        (managed ? permission?.allowed !== true : permission?.allowed === false))
    )
  }
  const selectedOrder =
    operation?.kind === 'payment'
      ? view?.orders.find((order) => order.id === operation.id && order.kind !== 'refund')
      : undefined
  const selectedRefund =
    operation?.kind === 'refund'
      ? view?.operations.find(
          (item) => item.operation_id === operation.id && item.workspace_id === workspaceId,
        )
      : undefined
  function orderDetails(order: AdminBillingView['orders'][number], selected: boolean) {
    const action = `orders/${order.id}/sync`
    return (
      <>
        <p className="break-words">
          {billingEnvironment(order.environment)} · {orderKinds[order.kind] ?? order.kind} ·{' '}
          {order.id} · {order.amount.toLocaleString('ko-KR')}원 ·{' '}
          {order.status === 'paid'
            ? order.kind === 'refund'
              ? '카드 환불 확인'
              : '원 승인 확인'
            : (orderStatuses[order.status] ?? order.status)}
        </p>
        {order.needs_review && <strong className="text-danger">관리자 확인 필요</strong>}
        {order.sync_blocked_reason && <p>{order.sync_blocked_reason}</p>}
        {order.can_sync !== true && !order.sync_blocked_reason && (
          <p>이 주문의 재조회 권한을 확인할 수 없어 결과 조회를 실행할 수 없습니다.</p>
        )}
        <Button
          className="min-h-11"
          disabled={disabled(action) || (submittedAction !== action && order.can_sync !== true)}
          onClick={() => void act(action)}
        >
          {selected ? '원 승인 결과 조회' : '결과 재조회'}
        </Button>
      </>
    )
  }
  return (
    <section
      aria-label="결제 운영 관리"
      className="min-w-0 space-y-3 rounded-xl border border-border bg-card p-4"
    >
      <h4 className="font-semibold">결제 운영 관리</h4>
      {operation?.kind === 'refund' && (
        <AdminPendingRefunds
          key={operation.id}
          workspaceId={workspaceId}
          onChanged={onChanged}
          selectedOperationId={operation.id}
          fallback={
            <BillingRequestFocus
              workspaceId={workspaceId}
              operation={operation}
              refund={selectedRefund}
              onChanged={onChanged}
            />
          }
        />
      )}
      {operation?.kind === 'payment' && (
        <section
          aria-label="선택한 결제 작업"
          className="space-y-2 rounded-lg border border-border bg-muted p-3"
        >
          <h5 className="font-semibold">선택한 결제 작업</h5>
          {selectedOrder ? (
            orderDetails(selectedOrder, true)
          ) : (
            <p className="break-words">
              작업 {operation.id} ·{' '}
              {view
                ? '일치하는 원 주문을 확인할 수 없습니다. 아래 결제 주문 및 관리 조치 이력에서 확인하세요.'
                : '결제 운영 상태를 먼저 확인합니다.'}
            </p>
          )}
        </section>
      )}
      {operation?.kind === 'card_deletion' && (
        <p className="break-words rounded-lg border border-border bg-muted p-3 text-sm">
          카드 삭제 작업 {operation.id} · 현재 카드 상태와 아래 관리 조치 이력을 확인하세요.
        </p>
      )}
      <AdminPendingRefunds
        workspaceId={workspaceId}
        onChanged={onChanged}
        excludedPaymentId={openedRefundPaymentId}
        excludedOperationId={
          selectedRefund?.operation_id ?? (operation?.kind === 'refund' ? operation.id : undefined)
        }
      />
      {error && <p role="alert">{error}</p>}
      <p>마지막 확인: {lastChecked ?? '아직 확인하지 못함'}</p>
      {submittedAction && (
        <p role="status">결과 미확정 요청이 있습니다. 같은 조치로 결과를 확인하세요.</p>
      )}
      <label className="field max-w-xl">
        관리 조치 사유
        <input
          maxLength={200}
          autoComplete="off"
          value={reason}
          disabled={busy || submittedAction !== null}
          onChange={(e) => {
            setReview(null)
            setReason(e.target.value)
          }}
        />
      </label>
      {view?.allowed_actions
        ?.filter((item) => !item.allowed)
        .map((item) => (
          <p key={item.action}>{item.reason}</p>
        ))}
      <div className="flex flex-wrap gap-2">
        <Button
          className="min-h-11"
          disabled={disabled('stop-renewal')}
          onClick={(event) => startManagementAction('stop-renewal', event.currentTarget)}
        >
          갱신 중단
        </Button>
        <Button
          className="min-h-11"
          disabled={disabled('retry-card-deletion')}
          onClick={(event) => startManagementAction('retry-card-deletion', event.currentTarget)}
        >
          카드 삭제 재처리
        </Button>
        <Button className="min-h-11" disabled={busy} onClick={() => setReload((n) => n + 1)}>
          상태 새로고침
        </Button>
      </div>
      {review && (
        <section
          aria-labelledby={reviewHeadingId}
          className="space-y-3 rounded-lg border border-border bg-muted p-3"
        >
          <h5 id={reviewHeadingId} ref={reviewTitle} tabIndex={-1} className="font-semibold">
            {managementActions[review.action].label} 확인
          </h5>
          <dl className="space-y-2 text-sm">
            <div>
              <dt>대상 워크스페이스</dt>
              <dd className="break-all font-semibold">{review.workspaceId}</dd>
            </div>
            <div>
              <dt>현재 카드 상태</dt>
              <dd>{cardStates[review.view.card_state ?? ''] ?? '알 수 없음'}</dd>
            </div>
            <div>
              <dt>관리 조치 사유</dt>
              <dd className="break-words">{review.reason}</dd>
            </div>
          </dl>
          <p className="text-sm">
            {managementActions[review.action].effect} 카드 결제 환불은 별도 조치입니다.
          </p>
          {reviewChanged && (
            <p role="status">운영 상태가 바뀌었습니다. 최신 상태에서 조치를 다시 확인하세요.</p>
          )}
          {!reviewChanged && viewKey !== observationKey && !error && (
            <p role="status">최신 운영 상태를 확인하고 있습니다.</p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              onClick={() => {
                setReview(null)
                reviewTrigger.current?.focus()
              }}
            >
              취소
            </Button>
            <Button disabled={!reviewValid} onClick={() => void act(review.action, review)}>
              확인 후 실행
            </Button>
          </div>
        </section>
      )}
      {!view ? (
        <p role="status">운영 상태 확인 중…</p>
      ) : (
        <>
          <ul className="space-y-2">
            {view.orders
              .filter((order) => order !== selectedOrder)
              .map((order) => (
                <li key={order.id} className="space-y-2 rounded-lg border border-border p-3">
                  {orderDetails(order, false)}
                </li>
              ))}
          </ul>
          {view.orders.length === 0 && <p>조회할 결제 주문이 없습니다.</p>}
          <details>
            <summary>감사 이력 {view.audit?.length ?? 0}건</summary>
            <ul>
              {view.audit?.map((entry) => (
                <li key={entry.operation_id}>
                  관리자 {entry.actor_user_id} · 대상 {entry.target_id ?? workspaceId} ·{' '}
                  {entry.action} · {entry.status}
                  <p>
                    사유: {entry.reason} · 요청 {entry.operation_id}
                  </p>
                  <p>
                    요청 시각 {entry.created_at} · 최종 처리 {entry.updated_at}
                  </p>
                  <p>
                    보유 {entry.before_balance ?? '기록 없음'} →{' '}
                    {entry.after_balance ?? '기록 없음'}
                  </p>
                  <p>
                    구독 {entry.before_subscription_status ?? '없음'} →{' '}
                    {entry.after_subscription_status ?? '없음'} · 카드{' '}
                    {entry.before_card_state ?? '없음'} → {entry.after_card_state ?? '없음'}
                  </p>
                </li>
              ))}
            </ul>
          </details>
          <details>
            <summary>관리 조치 이력 {view.actions?.length ?? 0}건</summary>
            <ul>
              {view.actions?.map((action) => (
                <li key={action.operation_id}>
                  {action.operation_id} · {action.action} · {action.status} · {action.reason} ·{' '}
                  {new Date(action.updated_at).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })}
                </li>
              ))}
            </ul>
          </details>
          <details>
            <summary>환불 관리 작업 {view.operations.length}건</summary>
            <ul>
              {view.operations.map((operation) => (
                <li key={operation.operation_id}>
                  {operation.operation_id} · {operation.amount.toLocaleString('ko-KR')}원 · 회수{' '}
                  {operation.recovery_credits}크레딧 ·{' '}
                  {operation.stop_renewal ? '갱신 중단' : '갱신 유지'} ·{' '}
                  {refundStatuses[operation.status] ?? operation.status} · {operation.reason}
                </li>
              ))}
            </ul>
          </details>
        </>
      )}
    </section>
  )
}
