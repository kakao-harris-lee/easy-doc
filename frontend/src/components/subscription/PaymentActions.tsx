import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError } from '../../api/client'
import {
  getTossReceipt,
  getAdminBillingRequest,
  previewTossRefund,
  refundTossPayment,
  type SubscriptionOverview,
} from '../../api/subscriptions'
import type { AdminRefundPreview } from '../../api/adminBillingTypes'
import { formatCredits } from '../../lib/credits'
import { Button } from '../ui/Button'

import {
  useAdminOperationKey,
  readOperation,
  saveOperation,
} from '../../pages/admin/adminOperationStorage'

type Payment = SubscriptionOverview['payments'][number]
const failedRefundMessage = '환불이 거절되었습니다. 관리 작업 내역을 확인하세요.'

export function PaymentActions({
  workspace,
  payment,
  admin,
  pending,
  onChanged,
  expanded = false,
  refundFailed = false,
  onRefundFailureChange,
}: {
  workspace: string
  payment: Payment
  admin: boolean
  pending?: boolean
  onChanged: (view?: SubscriptionOverview) => void
  expanded?: boolean
  refundFailed?: boolean
  onRefundFailureChange?: (failed: boolean) => void
}) {
  const storageKey = useAdminOperationKey(workspace, `refund:${payment.id}`)
  const [restored] = useState(() =>
    admin ? readOperation<Parameters<typeof refundTossPayment>[2]>(storageKey) : null,
  )
  const [receipt, setReceipt] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState<AdminRefundPreview | null>(null)
  const [reason, setReason] = useState(restored?.reason ?? '')
  const [confirmed, setConfirmed] = useState(Boolean(restored))
  const [submitted, setSubmitted] = useState(Boolean(restored))
  const [requestAbsent, setRequestAbsent] = useState(false)
  const acting = useRef(false)
  const operation = useRef<Parameters<typeof refundTossPayment>[2] | null>(
    restored
      ? {
          operation_id: restored.operation_id,
          amount: restored.amount,
          recovery_credits: restored.recovery_credits,
          stop_renewal: restored.stop_renewal,
          reason: restored.reason,
          expected_revision: restored.expected_revision,
        }
      : null,
  )
  const clearOperation = useCallback(
    (retry: boolean) => {
      // A reloaded panel may already have recovered or replaced this request.
      const saved = readOperation<{ operation_id: string }>(storageKey)
      if (!saved || saved.operation_id !== operation.current?.operation_id) return false
      saveOperation(storageKey, null)
      operation.current = null
      setRequestAbsent(false)
      if (retry) {
        setSubmitted(false)
        setPreview(null)
        setConfirmed(false)
      }
      return true
    },
    [storageKey],
  )
  const finishOperation = useCallback(
    (status: 'completed' | 'failed') => {
      if (!clearOperation(status === 'failed')) return
      setError(null)
      setMessage(status === 'completed' ? '환불 관리 작업이 완료되었습니다.' : failedRefundMessage)
      onRefundFailureChange?.(status === 'failed')
    },
    [clearOperation, onRefundFailureChange],
  )
  useEffect(() => {
    if (!restored || operation.current?.operation_id !== restored.operation_id || acting.current)
      return
    const restoredId = restored.operation_id
    const controller = new AbortController()
    // Manual recovery takes precedence while it is active. Ignore a response for a settled ID.
    const current = () =>
      !controller.signal.aborted &&
      !acting.current &&
      operation.current?.operation_id === restoredId
    void getAdminBillingRequest(workspace, restoredId, controller.signal)
      .then((result) => {
        if (!current()) return
        if (result.status === 'completed' || result.status === 'failed') {
          finishOperation(result.status)
          onChanged()
        }
      })
      .catch((cause: unknown) => {
        if (!current()) return
        if (cause instanceof ApiError && cause.status === 404) {
          setRequestAbsent(true)
        } else {
          setError('이전 환불 요청의 결과를 확인하지 못했습니다. 같은 요청으로 다시 확인하세요.')
        }
      })
    return () => controller.abort()
  }, [restored, workspace, onChanged, finishOperation])
  const live = payment.provider === 'toss_live'
  async function review() {
    if (acting.current || pending || operation.current) return
    acting.current = true
    setBusy(true)
    setError(null)
    setMessage(null)
    onRefundFailureChange?.(false)
    setConfirmed(false)
    try {
      const candidate = await previewTossRefund(workspace, payment.id)
      if (candidate.payment_id !== payment.id) throw new Error('환불 미리보기 대상이 다릅니다.')
      setPreview(candidate)
    } catch (cause) {
      setPreview(null)
      setError(cause instanceof ApiError ? cause.message : '환불 예상 내역을 불러오지 못했습니다.')
    } finally {
      acting.current = false
      setBusy(false)
    }
  }
  async function act(resend = false) {
    if (acting.current) return
    acting.current = true
    setBusy(true)
    setError(null)
    let posted = false
    try {
      if (admin) {
        let request = operation.current
        const existing = Boolean(request)
        if (!request) {
          if (
            pending ||
            !preview?.allowed ||
            preview.payment_id !== payment.id ||
            !confirmed ||
            !reason.trim()
          )
            return
          request = {
            operation_id: crypto.randomUUID(),
            amount: preview.amount,
            recovery_credits: preview.recovery_credits,
            stop_renewal: preview.stop_renewal,
            reason: reason.trim(),
            expected_revision: preview.expected_revision,
          }
        }
        saveOperation(storageKey, { ...request, payment_id: payment.id })
        operation.current = request
        setSubmitted(true)
        setRequestAbsent(false)
        const sendRefund = () => {
          posted = true
          return refundTossPayment(workspace, payment.id, request)
        }
        const result = existing
          ? await getAdminBillingRequest(workspace, request.operation_id).catch(
              (cause: unknown) => {
                if (!(cause instanceof ApiError) || cause.status !== 404) throw cause
                if (resend && requestAbsent) return sendRefund()
                setRequestAbsent(true)
                return null
              },
            )
          : await sendRefund()
        if (!result) return
        if (result.status === 'completed' || result.status === 'failed')
          finishOperation(result.status)
        onChanged()
      } else {
        const { receipt_url: url } = await getTossReceipt(workspace, payment.id)
        if (new URL(url).protocol !== 'https:') throw new Error('Invalid receipt URL')
        setReceipt(url)
      }
    } catch (cause) {
      let confirmedAbsent = false
      if (posted && cause instanceof ApiError && cause.status === 409 && operation.current) {
        try {
          const result = await getAdminBillingRequest(workspace, operation.current.operation_id)
          if (result.status === 'completed' || result.status === 'failed') {
            finishOperation(result.status)
            onChanged()
            return
          }
        } catch (lookupError) {
          confirmedAbsent = lookupError instanceof ApiError && lookupError.status === 404
        }
        onChanged()
      }
      if (posted && cause instanceof ApiError && (cause.status === 422 || confirmedAbsent)) {
        clearOperation(true)
        onChanged()
      }
      setError(
        confirmedAbsent
          ? '결제 또는 사용 내역이 변경되었습니다. 환불 예상 내역을 다시 확인해 주세요.'
          : cause instanceof ApiError
            ? cause.message
            : '결과를 확인하지 못했습니다. 같은 요청으로 다시 확인하세요.',
      )
    } finally {
      acting.current = false
      setBusy(false)
    }
  }
  if (!['toss_test', 'toss_live'].includes(payment.provider ?? '') || payment.status === 'failed')
    return null
  const statusMessage = message ?? (refundFailed ? failedRefundMessage : null)
  const locked = busy || submitted
  const adminControls = admin && payment.status !== 'refunded' && (
    <div className="space-y-3">
      <p>
        원 결제 {(preview?.original_amount ?? payment.amount).toLocaleString('ko-KR')}원 · 누적 환불{' '}
        {(payment.refunded_amount ?? 0).toLocaleString('ko-KR')}원
      </p>
      {expanded && (
        <p className="break-all text-sm text-muted-foreground">
          결제 {payment.id} · {payment.plan_id}
        </p>
      )}
      {preview && (
        <dl className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-x-4 gap-y-2 break-words rounded-lg bg-muted p-3">
          <dt>지급 크레딧</dt>
          <dd>{formatCredits(preview.granted_credits)}크레딧</dd>
          <dt>사용 크레딧</dt>
          <dd>{formatCredits(preview.used_credits)}크레딧</dd>
          {preview.allowed && (
            <>
              <dt>예상 환불 금액</dt>
              <dd>{preview.amount.toLocaleString('ko-KR')}원</dd>
              <dt>회수 크레딧</dt>
              <dd>{formatCredits(preview.recovery_credits)}크레딧</dd>
              <dt>다음 갱신</dt>
              <dd>{preview.stop_renewal ? '중단' : '유지'}</dd>
            </>
          )}
        </dl>
      )}
      {preview && !preview.allowed && (
        <p role="status">{preview.blocked_reason ?? '이 결제는 수동 검토가 필요합니다.'}</p>
      )}
      {submitted && !message && (
        <>
          <p role="status">이전 환불 요청의 결과 확인이 필요합니다.</p>
          <Button className="min-h-11" disabled={busy} onClick={() => void act()}>
            같은 환불 요청 결과 확인
          </Button>
          {requestAbsent && (
            <Button className="min-h-11" disabled={busy} onClick={() => void act(true)}>
              기존 환불 요청 다시 전송
            </Button>
          )}
        </>
      )}
      {!submitted && !preview?.allowed && (
        <Button className="min-h-11" disabled={busy || pending} onClick={() => void review()}>
          환불 예상 내역 확인
        </Button>
      )}
      {preview?.allowed && !submitted && (
        <>
          <label className="field max-w-xl">
            처리 사유
            <input
              maxLength={200}
              autoComplete="off"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              disabled={locked}
            />
          </label>
          <label className="flex min-h-11 items-start gap-2">
            <input
              type="checkbox"
              className="mt-1 shrink-0"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
              disabled={locked}
            />
            환불액, 회수량, 갱신 중단 여부와 사유를 확인했습니다.
          </label>
          <Button
            className="min-h-11"
            disabled={busy || pending || !confirmed || !reason.trim()}
            onClick={() => void act()}
          >
            {live ? '실결제 환불 실행' : '테스트 환불 실행'}
          </Button>
        </>
      )}
    </div>
  )
  return (
    <div className="mt-2 min-w-0 space-y-2">
      {admin ? (
        expanded ? (
          adminControls
        ) : (
          adminControls && (
            <details>
              <summary className="cursor-pointer">
                {live ? '실결제 환불 관리' : '테스트 환불'}
              </summary>
              {adminControls}
            </details>
          )
        )
      ) : receipt ? (
        <a href={receipt} target="_blank" rel="noopener noreferrer" className="underline">
          {live ? '카드 영수증 열기' : '결제 기록 열기'}
        </a>
      ) : (
        <Button variant="ghost" disabled={busy} onClick={() => void act()}>
          {live ? '카드 영수증 확인' : '결제 기록 확인'}
        </Button>
      )}
      {statusMessage && <p role="status">{statusMessage}</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  )
}
