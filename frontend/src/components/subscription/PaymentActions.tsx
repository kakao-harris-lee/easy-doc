import { useEffect, useRef, useState } from 'react'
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
export function PaymentActions({
  workspace,
  payment,
  admin,
  pending,
  onChanged,
}: {
  workspace: string
  payment: Payment
  admin: boolean
  pending?: boolean
  onChanged: (view?: SubscriptionOverview) => void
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
  useEffect(() => {
    if (!restored || message) return
    const controller = new AbortController()
    void getAdminBillingRequest(workspace, restored.operation_id, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return
        if (['completed', 'failed'].includes(result.status)) {
          saveOperation(storageKey, null)
          setMessage(
            result.status === 'completed'
              ? '환불 관리 작업이 완료되었습니다.'
              : '환불이 거절되었습니다. 관리 작업 내역을 확인하세요.',
          )
          onChanged()
        }
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setError('이전 환불 요청의 결과를 확인하지 못했습니다. 같은 요청으로 다시 확인하세요.')
      })
    return () => controller.abort()
  }, [restored, workspace, storageKey, onChanged, message])
  const live = payment.provider === 'toss_live'
  async function review() {
    setBusy(true)
    setError(null)
    setConfirmed(false)
    try {
      setPreview(await previewTossRefund(workspace, payment.id))
    } catch (cause) {
      setPreview(null)
      setError(cause instanceof ApiError ? cause.message : '환불 예상 내역을 불러오지 못했습니다.')
    } finally {
      setBusy(false)
    }
  }
  async function act() {
    setBusy(true)
    setError(null)
    try {
      if (admin) {
        let request = operation.current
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
        const result = await refundTossPayment(workspace, payment.id, request)
        if (['completed', 'failed'].includes(result.status)) saveOperation(storageKey, null)
        setMessage(
          result.status === 'completed'
            ? '환불 관리 작업이 완료되었습니다.'
            : result.status === 'failed'
              ? '환불이 거절되었습니다. 관리 작업 내역을 확인하세요.'
              : null,
        )
        onChanged()
      } else {
        const { receipt_url: url } = await getTossReceipt(workspace, payment.id)
        if (new URL(url).protocol !== 'https:') throw new Error('Invalid receipt URL')
        setReceipt(url)
      }
    } catch (cause) {
      let confirmedAbsent = false
      if (admin && cause instanceof ApiError && cause.status === 409 && operation.current) {
        try {
          const result = await getAdminBillingRequest(workspace, operation.current.operation_id)
          if (['completed', 'failed'].includes(result.status)) {
            saveOperation(storageKey, null)
            setMessage(
              result.status === 'completed'
                ? '환불 관리 작업이 완료되었습니다.'
                : '환불이 거절되었습니다. 관리 작업 내역을 확인하세요.',
            )
            onChanged()
            return
          }
        } catch (lookupError) {
          confirmedAbsent = lookupError instanceof ApiError && lookupError.status === 404
        }
        onChanged()
      }
      if (admin && cause instanceof ApiError && (cause.status === 422 || confirmedAbsent)) {
        saveOperation(storageKey, null)
        operation.current = null
        setSubmitted(false)
        setPreview(null)
        setConfirmed(false)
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
      setBusy(false)
    }
  }
  if (!['toss_test', 'toss_live'].includes(payment.provider ?? '') || payment.status === 'failed')
    return null
  const locked = busy || submitted
  return (
    <div className="mt-2 space-y-2">
      {admin ? (
        payment.status !== 'refunded' && (
          <details>
            <summary className="cursor-pointer">
              {live ? '실결제 환불 관리' : '테스트 환불'}
            </summary>
            <p>
              원 결제 {payment.amount.toLocaleString('ko-KR')}원 · 누적 환불{' '}
              {(payment.refunded_amount ?? 0).toLocaleString('ko-KR')}원
            </p>
            {preview && (
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1">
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
                <Button disabled={busy} onClick={() => void act()}>
                  같은 환불 요청 결과 확인
                </Button>
              </>
            )}
            {!submitted && !preview?.allowed && (
              <Button disabled={busy || pending} onClick={() => void review()}>
                환불 예상 내역 확인
              </Button>
            )}
            {preview?.allowed && !submitted && (
              <>
                <label className="block">
                  처리 사유
                  <input
                    maxLength={200}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    disabled={locked}
                  />
                </label>
                <label className="block">
                  <input
                    type="checkbox"
                    checked={confirmed}
                    onChange={(e) => setConfirmed(e.target.checked)}
                    disabled={locked}
                  />
                  환불액, 회수량, 갱신 중단 여부와 사유를 확인했습니다.
                </label>
                <Button
                  disabled={busy || pending || !confirmed || !reason.trim()}
                  onClick={() => void act()}
                >
                  {live ? '실결제 환불 실행' : '테스트 환불 실행'}
                </Button>
              </>
            )}
          </details>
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
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  )
}
