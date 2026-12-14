import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import {
  getAdminBillingRequest,
  getTossReceipt,
  previewTossRefund,
  refundTossPayment,
} from '../../api/subscriptions'
import { ApiError } from '../../api/client'
import { PaymentActions } from './PaymentActions'

vi.mock('../../api/subscriptions', () => ({
  getAdminBillingRequest: vi.fn(),
  getTossReceipt: vi.fn(),
  previewTossRefund: vi.fn(),
  refundTossPayment: vi.fn(),
}))
const preview = {
  payment_id: 'payment',
  original_amount: 1000,
  granted_credits: 50,
  used_credits: 30,
  recovery_credits: 20,
  amount: 400,
  stop_renewal: true,
  expected_revision: 1,
  allowed: true,
  blocked_reason: null,
}
beforeEach(() => {
  vi.resetAllMocks()
  sessionStorage.clear()
  vi.mocked(previewTossRefund).mockResolvedValue(preview)
})
const payment = {
  id: 'payment',
  plan_id: 'start',
  amount: 1000,
  status: 'paid' as const,
  created_at: '2026-09-13',
  provider: 'toss_test' as const,
  refunded_amount: 0,
}
const failedRefund = {
  operation_id: 'prior-refund',
  workspace_id: 'workspace',
  payment_id: 'payment',
  amount: 400,
  recovery_credits: 20,
  stop_renewal: true,
  reason: '고객 요청',
  status: 'failed' as const,
  created_at: '',
  updated_at: '',
}
const refundStorageKey = 'admin-operation:anonymous:workspace:refund:payment'
const confirmation = '환불액, 회수량, 갱신 중단 여부와 사유를 확인했습니다.'
const recheck = '환불 예상 내역 확인'
const submit = '테스트 환불 실행'

it.each(['submission', 'status check', 'conflict lookup'] as const)(
  'reopens the mounted refund panel after a final failure from %s',
  async (source) => {
    vi.mocked(previewTossRefund)
      .mockResolvedValueOnce(preview)
      .mockResolvedValueOnce({
        ...preview,
        amount: 300,
        recovery_credits: 15,
        expected_revision: 2,
      })
    vi.mocked(refundTossPayment).mockImplementation(async (_workspace, _payment, request) => {
      if (request.expected_revision === 2)
        return { ...failedRefund, operation_id: request.operation_id, status: 'pending' }
      if (source === 'conflict lookup') throw new ApiError(409, '충돌')
      return {
        ...failedRefund,
        operation_id: request.operation_id,
        status: source === 'status check' ? 'pending' : 'failed',
      }
    })
    vi.mocked(getAdminBillingRequest).mockImplementation(async (_workspace, operation_id) => ({
      operation_id,
      kind: 'refund',
      status: 'failed',
      created_at: '',
      updated_at: '',
    }))
    const user = userEvent.setup()
    render(
      <PaymentActions workspace="workspace" payment={payment} admin expanded onChanged={vi.fn()} />,
    )
    await user.click(screen.getByRole('button', { name: recheck }))
    await user.type(await screen.findByLabelText('처리 사유'), '고객 요청')
    await user.click(screen.getByLabelText(confirmation))
    await user.click(screen.getByRole('button', { name: submit }))
    if (source === 'status check')
      await user.click(screen.getByRole('button', { name: '같은 환불 요청 결과 확인' }))

    expect(await screen.findByRole('status')).toHaveTextContent('환불이 거절되었습니다')
    expect(sessionStorage.getItem(refundStorageKey)).toBeNull()
    const firstOperationId = vi.mocked(refundTossPayment).mock.calls[0]?.[2].operation_id
    expect(firstOperationId).toEqual(expect.any(String))
    if (source !== 'submission')
      expect(getAdminBillingRequest).toHaveBeenCalledWith('workspace', firstOperationId)
    expect(screen.queryByRole('button', { name: '같은 환불 요청 결과 확인' })).toBeNull()
    expect(screen.queryByRole('button', { name: submit })).toBeNull()
    await user.click(screen.getByRole('button', { name: recheck }))
    expect(screen.queryByText(/환불이 거절되었습니다/)).toBeNull()
    expect(await screen.findByText('300원')).toBeInTheDocument()
    expect(screen.getByLabelText(confirmation)).not.toBeChecked()
    expect(screen.getByRole('button', { name: submit })).toBeDisabled()
    expect(refundTossPayment).toHaveBeenCalledTimes(1)
    await user.click(screen.getByLabelText(confirmation))
    await user.click(screen.getByRole('button', { name: submit }))
    expect(refundTossPayment).toHaveBeenCalledTimes(2)
    expect(refundTossPayment).toHaveBeenLastCalledWith(
      'workspace',
      'payment',
      expect.objectContaining({ amount: 300, recovery_credits: 15, expected_revision: 2 }),
    )
    expect(vi.mocked(refundTossPayment).mock.calls[1]?.[2].operation_id).not.toBe(firstOperationId)
  },
)

it('does not reread a failed restored refund when starting a new preview', async () => {
  sessionStorage.setItem(
    refundStorageKey,
    JSON.stringify({ ...failedRefund, expected_revision: 1 }),
  )
  vi.mocked(getAdminBillingRequest).mockResolvedValue({ ...failedRefund, kind: 'refund' })
  const user = userEvent.setup()
  render(
    <PaymentActions workspace="workspace" payment={payment} admin expanded onChanged={vi.fn()} />,
  )
  expect(await screen.findByText(/환불이 거절되었습니다/)).toBeInTheDocument()
  expect(sessionStorage.getItem(refundStorageKey)).toBeNull()

  await user.click(screen.getByRole('button', { name: recheck }))
  expect(await screen.findByRole('button', { name: submit })).toBeDisabled()
  expect(getAdminBillingRequest).toHaveBeenCalledTimes(1)
  expect(refundTossPayment).not.toHaveBeenCalled()
})

it('ignores a late restore response after a replacement refund is submitted', async () => {
  const storedResult = { ...failedRefund, kind: 'refund' }
  sessionStorage.setItem(
    refundStorageKey,
    JSON.stringify({ ...failedRefund, expected_revision: 1 }),
  )
  let resolveRestored!: (result: typeof storedResult) => void
  vi.mocked(getAdminBillingRequest)
    .mockReturnValueOnce(new Promise((resolve) => (resolveRestored = resolve)))
    .mockResolvedValueOnce(storedResult)
  vi.mocked(refundTossPayment).mockImplementation(async (_workspace, _payment, request) => ({
    ...failedRefund,
    operation_id: request.operation_id,
    status: 'pending',
  }))
  const user = userEvent.setup()
  render(
    <PaymentActions workspace="workspace" payment={payment} admin expanded onChanged={vi.fn()} />,
  )
  await user.click(screen.getByRole('button', { name: '같은 환불 요청 결과 확인' }))
  await user.click(screen.getByRole('button', { name: recheck }))
  await user.click(screen.getByLabelText(confirmation))
  await user.click(screen.getByRole('button', { name: submit }))
  const replacementId = vi.mocked(refundTossPayment).mock.calls[0]?.[2].operation_id
  expect(replacementId).toEqual(expect.any(String))
  expect(replacementId).not.toBe(failedRefund.operation_id)

  await act(async () => resolveRestored(storedResult))
  expect(sessionStorage.getItem(refundStorageKey)).toContain(replacementId)
  expect(screen.getByRole('button', { name: '같은 환불 요청 결과 확인' })).toBeVisible()
  expect(screen.queryByText(/환불이 거절되었습니다/)).toBeNull()
})

it('keeps the refund operation id when a response is lost', async () => {
  vi.mocked(getAdminBillingRequest)
    .mockRejectedValueOnce(new ApiError(422, '요청 결과를 조회할 수 없습니다.'))
    .mockRejectedValue(new ApiError(404, '요청 없음'))
  vi.mocked(refundTossPayment).mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce({
    operation_id: 'op',
    workspace_id: 'workspace',
    payment_id: 'payment',
    amount: 400,
    recovery_credits: 20,
    stop_renewal: true,
    reason: '고객 요청',
    status: 'pending',
    created_at: '',
    updated_at: '',
  })
  const changed = vi.fn(),
    user = userEvent.setup()
  render(<PaymentActions workspace="workspace" payment={payment} admin onChanged={changed} />)
  await user.click(screen.getByText('테스트 환불'))
  await user.click(screen.getByRole('button', { name: '환불 예상 내역 확인' }))
  await user.type(await screen.findByLabelText('처리 사유'), '고객 요청')
  await user.click(screen.getByLabelText('환불액, 회수량, 갱신 중단 여부와 사유를 확인했습니다.'))
  expect(screen.getByText('400원')).toBeInTheDocument()
  expect(screen.getByText('20크레딧')).toBeInTheDocument()
  expect(screen.queryByRole('spinbutton')).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: '테스트 환불 실행' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('결과를 확인하지 못했습니다')
  await user.click(screen.getByRole('button', { name: '같은 환불 요청 결과 확인' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('요청 결과를 조회할 수 없습니다.')
  const storageKey = 'admin-operation:anonymous:workspace:refund:payment'
  expect(sessionStorage.getItem(storageKey)).toContain(
    vi.mocked(refundTossPayment).mock.calls[0]?.[2].operation_id,
  )
  expect(screen.queryByRole('button', { name: '테스트 환불 실행' })).not.toBeInTheDocument()
  expect(refundTossPayment).toHaveBeenCalledTimes(1)
  await user.click(screen.getByRole('button', { name: '같은 환불 요청 결과 확인' }))
  expect(refundTossPayment).toHaveBeenCalledTimes(1)
  await user.click(await screen.findByRole('button', { name: '기존 환불 요청 다시 전송' }))
  expect(vi.mocked(refundTossPayment).mock.calls[1]).toEqual(
    vi.mocked(refundTossPayment).mock.calls[0],
  )
  expect(refundTossPayment).toHaveBeenCalledWith(
    'workspace',
    'payment',
    expect.objectContaining({
      operation_id: expect.any(String),
      amount: 400,
      recovery_credits: 20,
      expected_revision: 1,
    }),
  )
  expect(changed).toHaveBeenCalledOnce()
})
it('rejects a non-HTTPS receipt and opens a verified link without sending a referrer', async () => {
  vi.mocked(getTossReceipt)
    .mockResolvedValueOnce({ receipt_url: 'javascript:alert(1)' })
    .mockResolvedValueOnce({ receipt_url: 'https://receipt.tosspayments.com/test' })
  const user = userEvent.setup()
  render(
    <PaymentActions workspace="workspace" payment={payment} admin={false} onChanged={vi.fn()} />,
  )
  await user.click(screen.getByRole('button', { name: '결제 기록 확인' }))
  expect(await screen.findByRole('alert')).toBeInTheDocument()
  expect(screen.queryByRole('link')).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: '결제 기록 확인' }))
  expect(await screen.findByRole('link')).toHaveAttribute('rel', 'noopener noreferrer')
})

it('shows the server review reason and prevents submitting a blocked refund', async () => {
  vi.mocked(previewTossRefund).mockResolvedValue({
    ...preview,
    allowed: false,
    amount: 0,
    recovery_credits: 0,
    blocked_reason: '과거 결제는 수동 검토가 필요합니다.',
  })
  const user = userEvent.setup()
  render(<PaymentActions workspace="workspace" payment={payment} admin onChanged={vi.fn()} />)
  await user.click(screen.getByText('테스트 환불'))
  await user.click(screen.getByRole('button', { name: '환불 예상 내역 확인' }))
  expect(await screen.findByRole('status')).toHaveTextContent('과거 결제는 수동 검토가 필요합니다.')
  expect(screen.queryByRole('button', { name: '테스트 환불 실행' })).not.toBeInTheDocument()
  expect(refundTossPayment).not.toHaveBeenCalled()
})

it('requires a fresh preview and confirmation when a stale request was never accepted', async () => {
  vi.mocked(refundTossPayment).mockRejectedValue(new ApiError(409, '사용량이 변경되었습니다.'))
  vi.mocked(getAdminBillingRequest).mockRejectedValue(new ApiError(404, '요청 없음'))
  vi.mocked(previewTossRefund)
    .mockResolvedValueOnce(preview)
    .mockResolvedValueOnce({
      ...preview,
      expected_revision: 2,
      amount: 300,
      used_credits: 35,
      recovery_credits: 15,
    })
  const user = userEvent.setup()
  render(<PaymentActions workspace="workspace" payment={payment} admin onChanged={vi.fn()} />)
  await user.click(screen.getByText('테스트 환불'))
  await user.click(screen.getByRole('button', { name: '환불 예상 내역 확인' }))
  await user.type(await screen.findByLabelText('처리 사유'), '고객 요청')
  await user.click(screen.getByLabelText('환불액, 회수량, 갱신 중단 여부와 사유를 확인했습니다.'))
  await user.click(screen.getByRole('button', { name: '테스트 환불 실행' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('환불 예상 내역을 다시 확인')
  await user.click(screen.getByRole('button', { name: '환불 예상 내역 확인' }))
  expect(await screen.findByText('300원')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: '테스트 환불 실행' })).toBeDisabled()
})
