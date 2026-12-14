import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import {
  adminBillingAction,
  getAdminBilling,
  getAdminBillingRequest,
} from '../../api/subscriptions'
import { ApiError } from '../../api/client'
import { AdminBillingPanel } from './AdminBillingPanel'
vi.mock('../../api/subscriptions', () => ({
  adminBillingAction: vi.fn(),
  getAdminBilling: vi.fn(),
  getAdminBillingRequest: vi.fn(),
}))
beforeEach(() => {
  vi.resetAllMocks()
  sessionStorage.clear()
  vi.mocked(getAdminBillingRequest).mockResolvedValue({
    operation_id: 'request',
    kind: 'management',
    status: 'completed',
    created_at: '',
    updated_at: '',
  })
  vi.mocked(getAdminBilling).mockResolvedValue({
    revision: 3,
    card_state: 'active',
    allowed_actions: [
      { action: 'stop_renewal', allowed: true, reason: null },
      { action: 'retry_card_deletion', allowed: true, reason: null },
    ],
    orders: [
      {
        id: 'order',
        kind: 'renewal',
        status: 'manual_review',
        amount: 99000,
        created_at: '',
        environment: 'toss_live',
        needs_review: true,
        can_sync: true,
      },
    ],
    operations: [],
  })
})
it('requires a reason and retries uncertain recovery with identical request identity', async () => {
  vi.mocked(getAdminBillingRequest).mockRejectedValueOnce(new ApiError(404, 'not found'))
  vi.mocked(adminBillingAction)
    .mockRejectedValueOnce(new Error('lost'))
    .mockResolvedValueOnce(undefined)
  const user = userEvent.setup()
  const changed = vi.fn()
  render(<AdminBillingPanel workspaceId="w" onChanged={changed} />)
  const sync = await screen.findByRole('button', { name: '결과 재조회' })
  expect(sync).toBeDisabled()
  expect(screen.getByText('관리자 확인 필요')).toBeInTheDocument()
  await user.type(screen.getByLabelText('관리 조치 사유'), '승인 응답 유실 확인')
  await user.click(sync)
  expect(await screen.findByRole('alert')).toHaveTextContent('결과를 확인하지 못했습니다')
  expect(screen.getByRole('button', { name: '갱신 중단' })).toBeDisabled()
  await user.click(sync)
  expect(vi.mocked(adminBillingAction).mock.calls[1]).toEqual(
    vi.mocked(adminBillingAction).mock.calls[0],
  )
  expect(changed).toHaveBeenCalledOnce()
})

it('restores the same request and reason after remount', async () => {
  vi.mocked(getAdminBillingRequest).mockRejectedValueOnce(new ApiError(404, 'not found'))
  vi.mocked(adminBillingAction)
    .mockRejectedValueOnce(new Error('lost'))
    .mockResolvedValueOnce(undefined)
  const user = userEvent.setup()
  const first = render(<AdminBillingPanel workspaceId="w" onChanged={vi.fn()} />)
  await screen.findByRole('button', { name: '결과 재조회' })
  await user.type(screen.getByLabelText('관리 조치 사유'), '응답 유실 복구')
  await user.click(screen.getByRole('button', { name: '결과 재조회' }))
  await screen.findByRole('alert')
  const before = vi.mocked(adminBillingAction).mock.calls[0]
  first.unmount()
  const observed = await getAdminBilling('w')
  vi.mocked(getAdminBilling).mockResolvedValue({
    ...observed,
    orders: observed.orders.map((order) => ({ ...order, can_sync: false })),
  })
  render(<AdminBillingPanel workspaceId="w" onChanged={vi.fn()} />)
  await screen.findByRole('button', { name: '결과 재조회' })
  expect(screen.getByLabelText('관리 조치 사유')).toHaveValue('응답 유실 복구')
  await user.click(screen.getByRole('button', { name: '결과 재조회' }))
  expect(vi.mocked(adminBillingAction).mock.calls[1]).toEqual(before)
})

it('replays the same pending action after response loss and keeps it until completion is confirmed', async () => {
  vi.mocked(adminBillingAction)
    .mockRejectedValueOnce(new Error('lost'))
    .mockResolvedValue(undefined)
  const pending = {
    operation_id: 'request',
    kind: 'management',
    status: 'pending',
    created_at: '',
    updated_at: '',
  }
  vi.mocked(getAdminBillingRequest)
    .mockResolvedValueOnce(pending)
    .mockResolvedValueOnce(pending)
    .mockResolvedValueOnce(pending)
  const user = userEvent.setup()
  render(<AdminBillingPanel workspaceId="w" onChanged={vi.fn()} />)
  await screen.findByRole('button', { name: '결과 재조회' })
  await user.type(screen.getByLabelText('관리 조치 사유'), '카드 삭제 확인')
  await user.click(screen.getByRole('button', { name: '카드 삭제 재처리' }))
  await user.click(screen.getByRole('button', { name: '확인 후 실행' }))
  await screen.findByRole('alert')
  const first = vi.mocked(adminBillingAction).mock.calls[0]
  await user.click(screen.getByRole('button', { name: '카드 삭제 재처리' }))
  await waitFor(() => expect(adminBillingAction).toHaveBeenCalledTimes(2))
  expect(vi.mocked(adminBillingAction).mock.calls[1]).toEqual(first)
  expect(sessionStorage.getItem('admin-operation:anonymous:w:billing')).not.toBeNull()
  expect(screen.getByRole('button', { name: '갱신 중단' })).toBeDisabled()
  await user.click(screen.getByRole('button', { name: '카드 삭제 재처리' }))
  await waitFor(() => expect(adminBillingAction).toHaveBeenCalledTimes(3))
  expect(vi.mocked(adminBillingAction).mock.calls[2]).toEqual(first)
  await waitFor(() => expect(screen.getByLabelText('관리 조치 사유')).toBeEnabled())
  expect(sessionStorage.getItem('admin-operation:anonymous:w:billing')).toBeNull()
})

it.each([
  ['갱신 중단', 'stop-renewal'],
  ['카드 삭제 재처리', 'retry-card-deletion'],
  ['결과 재조회', 'orders/order/sync'],
])('%s는 POST 성공 뒤 결과 조회에 실패해도 같은 요청으로 복구한다', async (label, action) => {
  const key = 'admin-operation:anonymous:w:billing'
  vi.mocked(adminBillingAction).mockResolvedValue(undefined)
  vi.mocked(getAdminBillingRequest)
    .mockRejectedValueOnce(new ApiError(422, '결과 응답 검증 실패'))
    .mockRejectedValueOnce(new ApiError(409, '결과를 아직 조회할 수 없음'))
    .mockImplementationOnce(async (_workspace, id) => ({
      operation_id: id,
      kind: 'management',
      status: 'completed',
      created_at: '',
      updated_at: '',
    }))
  const user = userEvent.setup()
  render(<AdminBillingPanel workspaceId="w" onChanged={vi.fn()} />)
  const trigger = await screen.findByRole('button', { name: label })
  await user.type(screen.getByLabelText('관리 조치 사유'), '기존 요청 복구 확인')
  await user.click(trigger)
  if (action !== 'orders/order/sync') {
    await user.click(screen.getByRole('button', { name: '확인 후 실행' }))
  }
  expect(await screen.findByRole('alert')).toHaveTextContent('결과 응답 검증 실패')
  const id = vi.mocked(adminBillingAction).mock.calls[0]?.[2]
  expect(id).toEqual(expect.any(String))
  const original = sessionStorage.getItem(key)
  expect(original).toContain(id)
  expect(screen.getByLabelText('관리 조치 사유')).toBeDisabled()

  await user.click(trigger)
  expect(await screen.findByRole('alert')).toHaveTextContent('결과를 아직 조회할 수 없음')
  expect(sessionStorage.getItem(key)).toBe(original)
  expect(adminBillingAction).toHaveBeenCalledTimes(1)
  await user.click(trigger)
  await waitFor(() => expect(sessionStorage.getItem(key)).toBeNull())
  expect(getAdminBillingRequest).toHaveBeenCalledTimes(3)
  expect(getAdminBillingRequest).toHaveBeenNthCalledWith(1, 'w', id)
  expect(getAdminBillingRequest).toHaveBeenNthCalledWith(2, 'w', id)
  expect(getAdminBillingRequest).toHaveBeenNthCalledWith(3, 'w', id)
  expect(adminBillingAction).toHaveBeenCalledExactlyOnceWith(
    'w',
    action,
    id,
    '기존 요청 복구 확인',
    3,
  )
})

it.each([422, 409])(
  '실제 관리 조치 POST의 %s 거절에 기존 잠금 해제 정책을 적용한다',
  async (status) => {
    vi.mocked(adminBillingAction).mockRejectedValue(new ApiError(status, '확정 거절'))
    vi.mocked(getAdminBillingRequest).mockRejectedValue(new ApiError(404, '기존 요청 없음'))
    const user = userEvent.setup()
    render(<AdminBillingPanel workspaceId="w" onChanged={vi.fn()} />)
    await user.type(screen.getByLabelText('관리 조치 사유'), '갱신 종료 확인')
    await user.click(screen.getByRole('button', { name: '갱신 중단' }))
    await user.click(screen.getByRole('button', { name: '확인 후 실행' }))
    await waitFor(() => expect(screen.getByLabelText('관리 조치 사유')).toBeEnabled())
    expect(sessionStorage.getItem('admin-operation:anonymous:w:billing')).toBeNull()
    expect(adminBillingAction).toHaveBeenCalledTimes(1)
    expect(getAdminBillingRequest).toHaveBeenCalledTimes(status === 409 ? 1 : 0)
  },
)

it('polls progressing card deletion and releases the recovered request once the action completes', async () => {
  const pendingRequest = {
    action: 'retry-card-deletion',
    id: 'operation',
    reason: '카드 삭제 복구',
    revision: 3,
  }
  sessionStorage.setItem('admin-operation:anonymous:w:billing', JSON.stringify(pendingRequest))
  const pendingAction = {
    operation_id: 'operation',
    action: 'retry_card_deletion',
    status: 'pending',
    reason: pendingRequest.reason,
    created_at: '',
    updated_at: '',
  }
  vi.mocked(getAdminBilling)
    .mockResolvedValueOnce({
      orders: [],
      operations: [],
      actions: [pendingAction],
      card_state: 'revoking',
      deletion_pending: true,
    })
    .mockResolvedValue({
      orders: [],
      operations: [],
      actions: [{ ...pendingAction, status: 'completed' }],
      card_state: 'revoked',
      deletion_pending: false,
    })
  vi.useFakeTimers()
  try {
    render(<AdminBillingPanel workspaceId="w" onChanged={vi.fn()} />)
    await act(async () => {
      await Promise.resolve()
    })
    expect(screen.getByLabelText('관리 조치 사유')).toBeDisabled()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000)
    })
    expect(getAdminBilling).toHaveBeenCalledTimes(2)
    expect(screen.getByLabelText('관리 조치 사유')).toBeEnabled()
    expect(sessionStorage.getItem('admin-operation:anonymous:w:billing')).toBeNull()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000)
    })
    expect(getAdminBilling).toHaveBeenCalledTimes(2)
  } finally {
    vi.useRealTimers()
  }
})

it('does not allow a new mutation before the server revision is known', async () => {
  vi.mocked(getAdminBilling).mockResolvedValue({ orders: [], operations: [] })
  const user = userEvent.setup()
  render(<AdminBillingPanel workspaceId="w" onChanged={vi.fn()} />)
  await user.type(screen.getByLabelText('관리 조치 사유'), '확인')
  expect(screen.getByRole('button', { name: '갱신 중단' })).toBeDisabled()
  expect(screen.getByRole('button', { name: '카드 삭제 재처리' })).toBeDisabled()
  expect(adminBillingAction).not.toHaveBeenCalled()
})

it.each([
  ['갱신 중단', 'stop-renewal', '다음 자동 갱신을 중단합니다.'],
  ['카드 삭제 재처리', 'retry-card-deletion', '미완료된 등록 카드 삭제를 다시 요청합니다.'],
])('%s 확인에서 대상과 효과를 검토한 뒤 한 번만 전송한다', async (label, action, effect) => {
  vi.mocked(adminBillingAction).mockResolvedValue(undefined)
  const user = userEvent.setup()
  render(<AdminBillingPanel workspaceId="w" onChanged={vi.fn()} />)
  await user.type(screen.getByLabelText('관리 조치 사유'), '고객 요청을 확인함')
  const trigger = screen.getByRole('button', { name: label })
  await user.click(trigger)
  let review = screen.getByRole('region', { name: label + ' 확인' })
  expect(review).toHaveTextContent('대상 워크스페이스')
  expect(within(review).getByText('w')).toBeVisible()
  expect(within(review).getByText('등록됨')).toBeVisible()
  expect(review).toHaveTextContent('고객 요청을 확인함')
  expect(review).toHaveTextContent(effect)
  expect(review).toHaveTextContent('카드 결제 환불은 별도 조치입니다.')
  expect(adminBillingAction).not.toHaveBeenCalled()
  await user.click(within(review).getByRole('button', { name: '취소' }))
  expect(review).not.toBeInTheDocument()
  expect(trigger).toHaveFocus()
  expect(adminBillingAction).not.toHaveBeenCalled()
  await user.click(trigger)
  review = screen.getByRole('region', { name: label + ' 확인' })
  await user.dblClick(within(review).getByRole('button', { name: '확인 후 실행' }))
  expect(adminBillingAction).toHaveBeenCalledExactlyOnceWith(
    'w',
    action,
    expect.any(String),
    '고객 요청을 확인함',
    3,
  )
})

it.each([
  { card_state: 'revoking' },
  { revision: 4 },
  { deletion_pending: true },
  { allowed_actions: [{ action: 'stop_renewal', allowed: true, reason: '안내 변경' }] },
  { allowed_actions: [{ action: 'stop_renewal', allowed: false, reason: '재검토 필요' }] },
])('확인 중 운영 상태 %j 변경은 이전 확인을 무효화한다', async (change) => {
  const user = userEvent.setup()
  const onChanged = vi.fn()
  const { rerender } = render(<AdminBillingPanel workspaceId="w" onChanged={onChanged} />)
  await user.type(screen.getByLabelText('관리 조치 사유'), '갱신을 중단해 주세요')
  await user.click(screen.getByRole('button', { name: '갱신 중단' }))
  const review = screen.getByRole('region', { name: '갱신 중단 확인' })
  await waitFor(() =>
    expect(within(review).getByRole('button', { name: '확인 후 실행' })).toBeEnabled(),
  )
  const current = await getAdminBilling('w')
  vi.mocked(getAdminBilling).mockResolvedValue({ ...current, ...change })
  rerender(<AdminBillingPanel workspaceId="w" onChanged={onChanged} refreshToken={1} />)
  expect(await within(review).findByText(/운영 상태가 바뀌었습니다/)).toBeVisible()
  expect(within(review).getByRole('button', { name: '확인 후 실행' })).toBeDisabled()
  expect(adminBillingAction).not.toHaveBeenCalled()

  vi.mocked(getAdminBilling).mockResolvedValueOnce(structuredClone(current))
  rerender(<AdminBillingPanel workspaceId="w" onChanged={onChanged} refreshToken={2} />)
  const trigger = screen.getByRole('button', { name: '갱신 중단' })
  await waitFor(() => expect(trigger).toBeEnabled())
  expect(within(review).getByRole('button', { name: '확인 후 실행' })).toBeDisabled()
  await user.click(trigger)
  expect(within(review).getByRole('button', { name: '확인 후 실행' })).toBeEnabled()
})

it('같은 운영 상태의 백그라운드 조회와 외부 새로고침은 열린 확인을 유지한다', async () => {
  const initial = await getAdminBilling('w')
  const observed = {
    ...initial,
    orders: initial.orders.map((order) => ({ ...order, status: 'pending' })),
  }
  vi.mocked(getAdminBilling)
    .mockClear()
    .mockImplementation(async () => structuredClone(observed))
  vi.mocked(adminBillingAction).mockResolvedValue(undefined)
  vi.useFakeTimers()
  try {
    const onChanged = vi.fn()
    const { rerender } = render(<AdminBillingPanel workspaceId="w" onChanged={onChanged} />)
    await act(async () => {})
    fireEvent.change(screen.getByLabelText('관리 조치 사유'), {
      target: { value: '갱신을 중단해 주세요' },
    })
    fireEvent.click(screen.getByRole('button', { name: '갱신 중단' }))
    const review = screen.getByRole('region', { name: '갱신 중단 확인' })
    const execute = within(review).getByRole('button', { name: '확인 후 실행' })

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000)
    })
    expect(getAdminBilling).toHaveBeenCalledTimes(2)
    expect(execute).toBeEnabled()
    expect(review).not.toHaveTextContent('운영 상태가 바뀌었습니다')

    vi.mocked(getAdminBilling).mockResolvedValueOnce({
      ...observed,
      allowed_actions: [
        { action: 'retry_card_deletion', allowed: false, reason: '정리 중' },
        { action: 'stop_renewal', allowed: true, reason: null },
      ],
    })
    rerender(<AdminBillingPanel workspaceId="w" onChanged={onChanged} refreshToken={1} />)
    await act(async () => {})
    expect(getAdminBilling).toHaveBeenCalledTimes(3)
    expect(execute).toBeEnabled()
    expect(adminBillingAction).not.toHaveBeenCalled()
    await act(async () => {
      fireEvent.click(execute)
      fireEvent.click(execute)
    })
    expect(adminBillingAction).toHaveBeenCalledExactlyOnceWith(
      'w',
      'stop-renewal',
      expect.any(String),
      '갱신을 중단해 주세요',
      3,
    )
  } finally {
    vi.useRealTimers()
  }
})

it('확인 중 조회 실패는 조치를 잠그고 동일한 상태를 다시 받으면 열어 준다', async () => {
  const observed = await getAdminBilling('w')
  const user = userEvent.setup()
  render(<AdminBillingPanel workspaceId="w" onChanged={vi.fn()} />)
  await user.type(screen.getByLabelText('관리 조치 사유'), '갱신을 중단해 주세요')
  await user.click(screen.getByRole('button', { name: '갱신 중단' }))
  const review = screen.getByRole('region', { name: '갱신 중단 확인' })
  const execute = within(review).getByRole('button', { name: '확인 후 실행' })
  const reload = screen.getByRole('button', { name: '상태 새로고침' })
  let rejectLoad: (cause: Error) => void = () => {}
  vi.mocked(getAdminBilling).mockImplementationOnce(
    () => new Promise((_resolve, reject) => (rejectLoad = reject)),
  )
  await user.click(reload)
  expect(execute).toBeDisabled()
  expect(review).not.toHaveTextContent('운영 상태가 바뀌었습니다')
  await act(async () => rejectLoad(new Error('조회 실패')))
  expect(await screen.findByRole('alert')).toHaveTextContent(
    '결제 운영 상태를 불러오지 못했습니다.',
  )
  expect(execute).toBeDisabled()
  expect(review).not.toHaveTextContent('운영 상태가 바뀌었습니다')
  expect(adminBillingAction).not.toHaveBeenCalled()

  vi.mocked(getAdminBilling).mockResolvedValueOnce(structuredClone(observed))
  await user.click(reload)
  expect(execute).toBeEnabled()
})

it('사유를 수정하면 이전 확인을 폐기하고 현재 사유로 다시 검토한다', async () => {
  const user = userEvent.setup()
  render(<AdminBillingPanel workspaceId="w" onChanged={vi.fn()} />)
  const reason = screen.getByLabelText('관리 조치 사유')
  await user.type(reason, '처음 사유')
  const trigger = screen.getByRole('button', { name: '갱신 중단' })
  await user.click(trigger)
  await user.clear(reason)
  await user.type(reason, '변경 사유')
  expect(screen.queryByRole('button', { name: '확인 후 실행' })).not.toBeInTheDocument()
  expect(adminBillingAction).not.toHaveBeenCalled()
  await user.click(trigger)
  expect(screen.getByRole('region', { name: '갱신 중단 확인' })).toHaveTextContent('변경 사유')
})

it.each([undefined, false])(
  '서버가 명시적으로 허용하지 않은 조치는 열 수 없다(%s)',
  async (allow) => {
    vi.mocked(getAdminBilling).mockResolvedValue({
      revision: 3,
      orders: [],
      operations: [],
      allowed_actions:
        allow === undefined
          ? undefined
          : [{ action: 'stop_renewal', allowed: allow, reason: '허용되지 않음' }],
    })
    const user = userEvent.setup()
    render(<AdminBillingPanel workspaceId="w" onChanged={vi.fn()} />)
    await user.type(screen.getByLabelText('관리 조치 사유'), '관리 요청')
    expect(screen.getByRole('button', { name: '갱신 중단' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '카드 삭제 재처리' })).toBeDisabled()
    expect(adminBillingAction).not.toHaveBeenCalled()
  },
)

it('backs off persistent deletion polling to thirty seconds without polling manual review orders', async () => {
  vi.mocked(getAdminBilling).mockResolvedValue({
    revision: 3,
    orders: [],
    operations: [],
    card_state: 'revoking',
    deletion_pending: true,
  })
  vi.useFakeTimers()
  try {
    const panel = render(<AdminBillingPanel workspaceId="w" onChanged={vi.fn()} />)
    await act(async () => {
      await Promise.resolve()
    })
    for (const delay of [5000, 10_000, 20_000, 30_000, 30_000]) {
      const before = vi.mocked(getAdminBilling).mock.calls.length
      await act(async () => {
        await vi.advanceTimersByTimeAsync(delay)
      })
      expect(getAdminBilling).toHaveBeenCalledTimes(before + 1)
    }
    panel.unmount()
    vi.mocked(getAdminBilling).mockResolvedValue({
      revision: 3,
      orders: [
        {
          id: 'order',
          kind: 'renewal',
          status: 'manual_review',
          amount: 99000,
          created_at: '',
          environment: 'toss_live',
          needs_review: true,
        },
      ],
      operations: [],
    })
    render(<AdminBillingPanel workspaceId="w" onChanged={vi.fn()} />)
    await act(async () => {
      await Promise.resolve()
    })
    const before = vi.mocked(getAdminBilling).mock.calls.length
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000)
    })
    expect(getAdminBilling).toHaveBeenCalledTimes(before)
  } finally {
    vi.useRealTimers()
  }
})

it('결제 원 승인과 환불 확인을 주문 종류별로 표시한다', async () => {
  vi.mocked(getAdminBilling).mockResolvedValue({
    orders: [
      {
        id: 'renewed',
        kind: 'renewal',
        status: 'paid',
        amount: 99000,
        created_at: '',
        environment: 'toss_test',
        needs_review: false,
      },
      {
        id: 'recovered',
        kind: 'refund',
        status: 'paid',
        amount: 99000,
        created_at: '',
        environment: 'toss_test',
        needs_review: false,
      },
    ],
    operations: [],
  })
  render(<AdminBillingPanel workspaceId="w" onChanged={vi.fn()} />)
  expect(
    await screen.findByText('테스트 · 갱신 결제 · renewed · 99,000원 · 원 승인 확인'),
  ).toBeVisible()
  expect(screen.getByText('테스트 · 환불 · recovered · 99,000원 · 카드 환불 확인')).toBeVisible()
})

it.each([false, undefined])(
  '일반 결제 주문도 can_sync=%s이면 신규 재조회를 막는다',
  async (canSync) => {
    vi.mocked(getAdminBilling).mockResolvedValue({
      revision: 3,
      orders: [
        {
          id: 'order',
          kind: 'renewal',
          status: 'manual_review',
          amount: 99_000,
          created_at: '',
          environment: 'toss_live',
          needs_review: true,
          can_sync: canSync,
        },
      ],
      operations: [],
    })
    const user = userEvent.setup()
    render(<AdminBillingPanel workspaceId="w" onChanged={vi.fn()} />)
    await user.type(screen.getByLabelText('관리 조치 사유'), '카드사 결과 확인')
    expect(await screen.findByRole('button', { name: '결과 재조회' })).toBeDisabled()
    expect(adminBillingAction).not.toHaveBeenCalled()
  },
)

it('환불 작업 링크는 지정된 작업 식별자의 상태만 조회한다', async () => {
  vi.mocked(getAdminBillingRequest).mockResolvedValue({
    operation_id: 'request',
    kind: 'refund',
    status: 'pending',
    created_at: '2026-12-14T01:00:00Z',
    updated_at: '2026-12-14T01:00:00Z',
  })
  const user = userEvent.setup()
  render(
    <AdminBillingPanel
      workspaceId="w"
      onChanged={vi.fn()}
      operation={{ id: 'request', kind: 'refund' }}
    />,
  )
  const targeted = screen.getByRole('region', { name: '선택한 환불 요청' })
  await user.click(within(targeted).getByRole('button', { name: '이전 요청 결과 조회' }))
  await waitFor(() =>
    expect(getAdminBillingRequest).toHaveBeenCalledWith('w', 'request', expect.any(AbortSignal)),
  )
  expect(within(targeted).getByRole('status')).toHaveTextContent('환불 결과 확인 필요')
  expect(adminBillingAction).not.toHaveBeenCalled()
})

it('다른 종류의 요청을 같은 ID의 환불로 표시하지 않는다', async () => {
  const user = userEvent.setup()
  render(
    <AdminBillingPanel
      workspaceId="w"
      onChanged={vi.fn()}
      operation={{ id: 'request', kind: 'refund' }}
    />,
  )
  await user.click(screen.getByRole('button', { name: '이전 요청 결과 조회' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(
    '선택한 환불 요청을 확인할 수 없습니다',
  )
  expect(screen.queryByText('환불 완료')).not.toBeInTheDocument()
})

it('원 주문 ID가 확인되지 않은 작업에는 승인 재조회 버튼을 만들지 않는다', async () => {
  render(
    <AdminBillingPanel
      workspaceId="w"
      onChanged={vi.fn()}
      operation={{ id: 'unknown-operation', kind: 'payment' }}
    />,
  )
  expect(await screen.findByText(/일치하는 원 주문을 확인할 수 없습니다/)).toBeVisible()
  expect(screen.queryByRole('button', { name: '원 승인 결과 조회' })).not.toBeInTheDocument()
  expect(adminBillingAction).not.toHaveBeenCalled()
})

it('정확한 주문에 대해 서버가 재조회를 허용하는 경우에만 조치한다', async () => {
  vi.mocked(getAdminBilling).mockResolvedValue({
    revision: 3,
    orders: [
      {
        id: 'order',
        kind: 'renewal',
        status: 'manual_review',
        amount: 99_000,
        created_at: '',
        environment: 'toss_live',
        needs_review: true,
        can_sync: true,
      },
    ],
    operations: [],
  })
  const user = userEvent.setup()
  render(
    <AdminBillingPanel
      workspaceId="w"
      onChanged={vi.fn()}
      operation={{ id: 'order', kind: 'payment' }}
    />,
  )
  const verify = await screen.findByRole('button', { name: '원 승인 결과 조회' })
  expect(verify).toBeDisabled()
  await user.type(screen.getByLabelText('관리 조치 사유'), '카드사 결과 확인')
  await user.click(verify)
  expect(adminBillingAction).toHaveBeenCalledWith(
    'w',
    'orders/order/sync',
    expect.any(String),
    '카드사 결과 확인',
    3,
  )
})
