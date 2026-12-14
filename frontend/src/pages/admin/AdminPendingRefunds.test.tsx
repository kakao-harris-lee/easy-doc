import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { ApiError } from '../../api/client'
import { getAdminBillingRequest, refundTossPayment } from '../../api/subscriptions'
import { AdminPendingRefunds } from './AdminPendingRefunds'
import { clearToken } from '../../api/token'
vi.mock('../../api/subscriptions', () => ({
  getAdminBillingRequest: vi.fn(),
  refundTossPayment: vi.fn(),
}))
const key = 'admin-operation:anonymous:workspace:refund:payment'
const request = {
  operation_id: 'request',
  amount: 100,
  recovery_credits: 2,
  stop_renewal: true,
  reason: '고객 요청',
  expected_revision: 3,
}
beforeEach(() => {
  vi.resetAllMocks()
  sessionStorage.clear()
  sessionStorage.setItem(key, JSON.stringify({ ...request, payment_id: 'payment' }))
})
it('recovers a pending refund independently of month without sending a second mutation', async () => {
  vi.mocked(getAdminBillingRequest).mockResolvedValue({
    operation_id: 'request',
    kind: 'refund',
    status: 'pending',
    created_at: '',
    updated_at: '',
  })
  const user = userEvent.setup()
  render(<AdminPendingRefunds workspaceId="workspace" onChanged={vi.fn()} />)
  await user.click(screen.getByRole('button', { name: '같은 환불 요청 결과 확인' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('처리 중')
  expect(refundTossPayment).not.toHaveBeenCalled()
  expect(sessionStorage.getItem(key)).not.toBeNull()
})
it('replays exactly the original financial payload only when no request was found', async () => {
  vi.mocked(getAdminBillingRequest).mockRejectedValue(new ApiError(404, 'not found'))
  vi.mocked(refundTossPayment).mockResolvedValue({
    ...request,
    workspace_id: 'workspace',
    payment_id: 'payment',
    status: 'completed',
    created_at: '',
    updated_at: '',
  })
  const user = userEvent.setup()
  render(<AdminPendingRefunds workspaceId="workspace" onChanged={vi.fn()} />)
  await user.click(screen.getByRole('button', { name: '같은 환불 요청 결과 확인' }))
  const resend = await screen.findByRole('button', { name: '기존 환불 요청 다시 전송' })
  expect(refundTossPayment).not.toHaveBeenCalled()
  expect(sessionStorage.getItem(key)).not.toBeNull()
  await user.click(resend)
  await waitFor(() =>
    expect(refundTossPayment).toHaveBeenCalledWith('workspace', 'payment', request),
  )
  expect(sessionStorage.getItem(key)).toBeNull()
})

it('unlocks a stale refund only after a conflict and a second confirmed lookup miss', async () => {
  vi.mocked(getAdminBillingRequest).mockRejectedValue(new ApiError(404, 'not found'))
  vi.mocked(refundTossPayment).mockRejectedValue(new ApiError(409, 'stale revision'))
  const user = userEvent.setup()
  const changed = vi.fn()
  render(<AdminPendingRefunds workspaceId="workspace" onChanged={changed} />)
  await user.click(screen.getByRole('button', { name: '같은 환불 요청 결과 확인' }))
  expect(refundTossPayment).not.toHaveBeenCalled()
  await user.click(await screen.findByRole('button', { name: '기존 환불 요청 다시 전송' }))
  expect(refundTossPayment).toHaveBeenCalledWith('workspace', 'payment', request)
  expect(getAdminBillingRequest).toHaveBeenCalledTimes(3)
  expect(sessionStorage.getItem(key)).toBeNull()
  expect(await screen.findByRole('alert')).toHaveTextContent('환불 예상 내역을 다시 확인')
  expect(changed).toHaveBeenCalledOnce()
})

it('keeps the request when either the resend or the lookup after a conflict is unavailable', async () => {
  vi.mocked(getAdminBillingRequest)
    .mockRejectedValueOnce(new ApiError(404, 'not found'))
    .mockRejectedValueOnce(new ApiError(404, 'not found'))
    .mockRejectedValueOnce(new ApiError(404, 'not found'))
    .mockRejectedValueOnce(new ApiError(404, 'not found'))
    .mockRejectedValueOnce(new ApiError(503, 'unavailable'))
  vi.mocked(refundTossPayment)
    .mockRejectedValueOnce(new ApiError(503, 'unavailable'))
    .mockRejectedValueOnce(new ApiError(409, 'revision check'))
  const user = userEvent.setup()
  render(<AdminPendingRefunds workspaceId="workspace" onChanged={vi.fn()} />)
  const check = screen.getByRole('button', { name: '같은 환불 요청 결과 확인' })
  await user.click(check)
  await user.click(await screen.findByRole('button', { name: '기존 환불 요청 다시 전송' }))
  expect(sessionStorage.getItem(key)).not.toBeNull()
  await user.click(check)
  await user.click(await screen.findByRole('button', { name: '기존 환불 요청 다시 전송' }))
  expect(getAdminBillingRequest).toHaveBeenCalledTimes(5)
  expect(vi.mocked(refundTossPayment).mock.calls).toEqual([
    ['workspace', 'payment', request],
    ['workspace', 'payment', request],
  ])
  expect(sessionStorage.getItem(key)).not.toBeNull()
})
it('clears financial recovery data on logout but preserves unrelated browser state', () => {
  sessionStorage.setItem('unrelated', 'keep')
  clearToken()
  expect(sessionStorage.getItem(key)).toBeNull()
  expect(sessionStorage.getItem('unrelated')).toBe('keep')
})
