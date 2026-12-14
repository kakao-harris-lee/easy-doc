import { useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ApiError } from '../../api/client'
import { getAdminBillingRequest, refundTossPayment } from '../../api/subscriptions'
import { Button } from '../../components/ui/Button'
import { readOperation, saveOperation, useAdminOperationKey } from './adminOperationStorage'

type Pending = Parameters<typeof refundTossPayment>[2] & { payment_id: string }
export function AdminPendingRefunds({
  workspaceId,
  onChanged,
  selectedOperationId,
  excludedOperationId,
  excludedPaymentId,
  fallback,
}: {
  workspaceId: string
  onChanged: () => void
  selectedOperationId?: string
  excludedOperationId?: string
  excludedPaymentId?: string
  fallback?: ReactNode
}) {
  const prefix = useAdminOperationKey(workspaceId, 'refund:')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [absent, setAbsent] = useState<string | null>(null)
  const acting = useRef(false)
  let entries: Array<[string, Pending]> = []
  try {
    entries = Object.keys(sessionStorage)
      .filter((key) => key.startsWith(prefix))
      .flatMap((key) => {
        const value = readOperation<Pending>(key)
        return value?.operation_id && value.payment_id ? [[key, value] as [string, Pending]] : []
      })
  } catch {
    /* Individual forms retain their request in memory. */
  }
  entries = entries.filter(
    ([, value]) =>
      value.operation_id !== excludedOperationId &&
      value.payment_id !== excludedPaymentId &&
      (!selectedOperationId || value.operation_id === selectedOperationId),
  )
  async function recover(key: string, request: Pending, resend = false) {
    if (acting.current || (resend && absent !== request.operation_id)) return
    acting.current = true
    setBusy(true)
    setError(null)
    setAbsent(null)
    let resending = false
    try {
      let result
      try {
        result = await getAdminBillingRequest(workspaceId, request.operation_id)
      } catch (cause) {
        if (!(cause instanceof ApiError) || cause.status !== 404) throw cause
        if (!resend) {
          setAbsent(request.operation_id)
          setError('접수된 환불 요청을 찾지 못했습니다. 기존 요청을 다시 전송할 수 있습니다.')
          return
        }
        const { payment_id, ...payload } = request
        resending = true
        result = await refundTossPayment(workspaceId, payment_id, payload)
      }
      if (['completed', 'failed'].includes(result.status)) saveOperation(key, null)
      else setError('요청이 처리 중입니다. 잠시 후 결과를 다시 확인하세요.')
      onChanged()
    } catch (cause) {
      if (
        resending &&
        cause instanceof ApiError &&
        (cause.status === 409 || cause.status === 422)
      ) {
        let confirmedAbsent = cause.status === 422
        let resolved = false
        if (cause.status === 409) {
          try {
            const result = await getAdminBillingRequest(workspaceId, request.operation_id)
            resolved = ['completed', 'failed'].includes(result.status)
          } catch (lookupError) {
            confirmedAbsent = lookupError instanceof ApiError && lookupError.status === 404
          }
        }
        if (confirmedAbsent || resolved) {
          saveOperation(key, null)
          if (confirmedAbsent) {
            setError(
              '기존 요청을 반영할 수 없습니다. 최신 상태에서 환불 예상 내역을 다시 확인하세요.',
            )
          }
          onChanged()
          return
        }
      }
      setError(
        cause instanceof ApiError
          ? cause.message
          : '환불 결과를 확인하지 못했습니다. 요청은 보존됩니다.',
      )
    } finally {
      acting.current = false
      setBusy(false)
    }
  }
  if (!entries.length)
    return (
      <>
        {error && <p role="alert">{error}</p>}
        {fallback}
      </>
    )
  return (
    <section
      aria-label="미확정 환불 복구"
      className="space-y-2 rounded-lg border border-border p-3"
    >
      <h4 className="font-semibold">이전 환불 요청 확인</h4>
      <p>조회 월과 관계없이 아직 확인되지 않은 요청입니다.</p>
      {entries.map(([key, value]) => (
        <div key={key} className="space-y-2">
          <p className="break-words">
            결제 {value.payment_id} · 요청 {value.operation_id} ·{' '}
            {value.amount.toLocaleString('ko-KR')}원 · {value.reason}
          </p>
          <Button className="min-h-11" disabled={busy} onClick={() => void recover(key, value)}>
            {selectedOperationId ? '이전 요청 결과 조회' : '같은 환불 요청 결과 확인'}
          </Button>
          {absent === value.operation_id && (
            <Button
              className="min-h-11"
              disabled={busy}
              onClick={() => void recover(key, value, true)}
            >
              기존 환불 요청 다시 전송
            </Button>
          )}
        </div>
      ))}
      {error && <p role="alert">{error}</p>}
    </section>
  )
}
