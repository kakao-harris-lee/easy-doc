import { useEffect, useRef, useState } from 'react'
import { ApiError } from '../../api/client'
import type { AdminBillingRequest, BillingOperation } from '../../api/adminBillingTypes'
import { getAdminBillingRequest } from '../../api/subscriptions'
import { Button } from '../../components/ui/Button'
import { formatCredits } from '../../lib/credits'

import type { BillingFocus } from './adminBillingFocusData'

export function BillingRequestFocus({
  workspaceId,
  operation,
  refund,
  onChanged,
}: {
  workspaceId: string
  operation: BillingFocus
  refund?: BillingOperation
  onChanged: () => void
}) {
  const [result, setResult] = useState<AdminBillingRequest | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])
  const status = result?.status ?? refund?.status

  async function verify() {
    if (request.current) return
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setError(null)
    try {
      const response = await getAdminBillingRequest(workspaceId, operation.id, controller.signal)
      if (controller.signal.aborted) return
      if (response.operation_id !== operation.id || response.kind !== 'refund') {
        setError(
          '선택한 환불 요청을 확인할 수 없습니다. 결제 운영 관리에서 관련 이력을 확인하세요.',
        )
        return
      }
      setResult(response)
      if (response.status === 'completed' || response.status === 'failed') onChanged()
    } catch (cause) {
      if (controller.signal.aborted) return
      setError(
        cause instanceof ApiError && cause.status === 404
          ? '이 작업공간에서 해당 환불 요청을 찾을 수 없습니다. 결제 운영 관리의 환불 이력을 확인하세요.'
          : '환불 요청 결과를 확인하지 못했습니다. 같은 요청을 다시 조회하세요.',
      )
    } finally {
      request.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  return (
    <section
      aria-label="선택한 환불 요청"
      className="space-y-2 rounded-lg border border-border bg-muted p-3"
    >
      <h4 className="font-semibold">선택한 환불 요청</h4>
      <p className="break-all text-sm">요청 {operation.id}</p>
      {refund && (
        <>
          <p className="break-all text-sm">원 결제 {refund.payment_id}</p>
          <p className="text-sm">
            환불 {refund.amount.toLocaleString('ko-KR')}원 · 크레딧 회수{' '}
            {formatCredits(refund.recovery_credits)}
          </p>
        </>
      )}
      <p role="status">
        {status === 'completed'
          ? '환불 완료'
          : status === 'failed'
            ? '환불 실패'
            : '환불 결과 확인 필요'}
      </p>
      {result && (
        <p className="text-sm text-muted-foreground">
          마지막 처리{' '}
          {new Date(result.updated_at).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      <Button disabled={busy} onClick={() => void verify()}>
        이전 요청 결과 조회
      </Button>
    </section>
  )
}
