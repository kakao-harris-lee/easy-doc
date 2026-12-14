import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, it, vi } from 'vitest'
import { listAdminOperations } from '../../api/admin'
import { AdminDashboard } from './AdminDashboard'
import { AdminOperationsTab } from './AdminOperationsTab'
vi.mock('../../api/admin', () => ({ listAdminOperations: vi.fn() }))
vi.mock('./AdminMetricsTab', () => ({ AdminMetricsCard: () => null }))
beforeEach(() => {
  window.history.replaceState({}, '', '/admin')
  vi.mocked(listAdminOperations).mockReset()
})
it('counts tasks and routes invoice and notification work to their specific details', async () => {
  vi.mocked(listAdminOperations).mockResolvedValue({
    items: [
      {
        id: '42',
        kind: 'notification',
        state: 'uncertain',
        environment: 'toss_test',
        workspace_id: 'w1',
        workspace_name: '고객',
        created_at: '2026-10-01T00:00:00Z',
        severity: 2,
        next_action: '전달 여부 확인',
      },
    ],
    total: 1,
    page: 1,
    size: 20,
    counts: { notification: 1 },
  })
  render(<AdminOperationsTab />)
  expect(await screen.findByText('총 1건')).toBeVisible()
  expect(screen.getByRole('link', { name: '상세 확인' })).toHaveAttribute(
    'href',
    '/admin?tab=notifications&notification=42',
  )
  await userEvent.setup().selectOptions(screen.getByLabelText('결제 환경'), 'toss_test')
  await waitFor(() =>
    expect(listAdminOperations).toHaveBeenLastCalledWith(
      expect.objectContaining({ environment: 'toss_test', page: 1 }),
      expect.anything(),
    ),
  )
  expect(window.location.search).toContain('operations_environment=toss_test')
})

it('does not invent elapsed time for legacy card deletion without a recorded transition', async () => {
  vi.mocked(listAdminOperations).mockResolvedValue({
    items: [
      {
        id: 'card-legacy',
        kind: 'card_deletion',
        state: 'delete_pending',
        environment: 'toss_test',
        workspace_id: 'w1',
        workspace_name: '고객',
        created_at: null,
        severity: 2,
        next_action: '카드 삭제 재처리',
      },
    ],
    total: 1,
    page: 1,
    size: 20,
    counts: { card_deletion: 1 },
  })
  render(<AdminOperationsTab />)
  expect(await screen.findByText('시각 기록 없음 · 경과 시간 확인 불가')).toBeVisible()
  expect(screen.queryByText(/1970|NaN|Invalid Date/)).not.toBeInTheDocument()
  expect(screen.getByRole('link', { name: '상세 확인' })).toHaveAttribute(
    'href',
    '/admin?tab=workspaces&workspace=w1&operation=card-legacy&operation_kind=card_deletion',
  )
})

it('keeps a manual-review refund visible through its state filter and links to billing', async () => {
  vi.mocked(listAdminOperations).mockResolvedValue({
    items: [
      {
        id: 'refund-uncertain',
        kind: 'refund',
        state: 'manual_review',
        environment: 'toss_test',
        workspace_id: 'w1',
        workspace_name: '환불 고객',
        created_at: '2026-10-08T00:00:00Z',
        severity: 2,
        next_action: '환불 결과 재조회·확인',
      },
    ],
    total: 1,
    page: 1,
    size: 20,
    counts: { refund: 1 },
  })
  render(<AdminOperationsTab />)
  expect(await screen.findByText('환불 · 운영자 확인 필요 · 테스트')).toBeVisible()
  expect(screen.getByText('다음 조치 · 환불 결과 재조회·확인')).toBeVisible()
  const user = userEvent.setup()
  await user.selectOptions(screen.getByLabelText('작업 상태'), 'manual_review')
  await waitFor(() =>
    expect(listAdminOperations).toHaveBeenLastCalledWith(
      expect.objectContaining({ state: 'manual_review', page: 1 }),
      expect.anything(),
    ),
  )
  expect(await screen.findByRole('link', { name: '상세 확인' })).toHaveAttribute(
    'href',
    '/admin?tab=workspaces&workspace=w1&operation=refund-uncertain&operation_kind=refund',
  )
})

it('복사한 우선순위와 페이지를 읽고 변경하면 1쪽부터 요청한다', async () => {
  window.history.replaceState(
    {},
    '',
    '/admin?tab=operations&operations_severity=2&operations_page=3',
  )
  vi.mocked(listAdminOperations).mockResolvedValue({
    items: [],
    total: 0,
    page: 1,
    size: 20,
    counts: {},
  })
  render(<AdminOperationsTab />)
  await waitFor(() =>
    expect(listAdminOperations).toHaveBeenCalledWith(
      expect.objectContaining({ severity: 2, page: 3 }),
      expect.anything(),
    ),
  )
  expect(screen.getByLabelText('확인 우선순위')).toHaveValue('2')
  await userEvent.setup().selectOptions(screen.getByLabelText('확인 우선순위'), '1')
  await waitFor(() =>
    expect(listAdminOperations).toHaveBeenLastCalledWith(
      expect.objectContaining({ severity: 1, page: 1 }),
      expect.anything(),
    ),
  )
})

const elapsedFixture: Awaited<ReturnType<typeof listAdminOperations>> = {
  items: [
    {
      id: 'elapsed-task',
      kind: 'refund',
      state: 'manual_review',
      environment: 'toss_test',
      workspace_id: 'w1',
      workspace_name: '환불 고객',
      created_at: '2026-10-08T00:00:00Z',
      severity: 2,
      next_action: '환불 결과 재조회·확인',
    },
  ],
  total: 1,
  page: 1,
  size: 20,
  counts: { refund: 1 },
  review_count: 1,
}

it('대시보드의 모바일 요약과 작업 목록은 재조회 응답 시각부터 경과 시간을 갱신한다', async () => {
  vi.useFakeTimers()
  try {
    vi.setSystemTime(new Date('2026-10-08T00:01:00Z'))
    vi.mocked(listAdminOperations)
      .mockRejectedValueOnce(new Error('조회 실패'))
      .mockResolvedValue(elapsedFixture)
    const { unmount } = render(<AdminDashboard focusSearch={vi.fn()} />)
    await act(async () => {})
    expect(vi.getTimerCount()).toBe(0)

    vi.setSystemTime(new Date('2026-10-08T00:04:00Z'))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '작업 재조회' }))
    })

    const mobile = within(screen.getByRole('region', { name: '먼저 확인할 작업' }))
    const list = within(screen.getByRole('list', { name: '긴급 작업 목록' }))
    expect(mobile.getByText(/경과 4분/)).toBeInTheDocument()
    expect(list.getByText(/경과 4분/)).toBeInTheDocument()
    expect(vi.getTimerCount()).toBe(1)

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000)
    })
    expect(mobile.getByText(/경과 5분/)).toBeInTheDocument()
    expect(list.getByText(/경과 5분/)).toBeInTheDocument()
    expect(listAdminOperations).toHaveBeenCalledTimes(2)
    unmount()
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    vi.useRealTimers()
  }
})

it('처리할 일에서 경과 시간은 추가 조회 없이 흐르고 재조회 응답을 받으면 바로 갱신된다', async () => {
  vi.useFakeTimers()
  try {
    vi.setSystemTime(new Date('2026-10-08T00:01:00Z'))
    vi.mocked(listAdminOperations).mockResolvedValue(elapsedFixture)
    const { unmount } = render(<AdminOperationsTab />)
    await act(async () => {})
    expect(screen.getByText(/경과 1분/)).toBeInTheDocument()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000)
    })
    expect(screen.getByText(/경과 2분/)).toBeInTheDocument()
    expect(listAdminOperations).toHaveBeenCalledTimes(1)

    vi.setSystemTime(new Date('2026-10-08T00:04:00Z'))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '재조회' }))
    })
    expect(screen.getByText(/경과 4분/)).toBeInTheDocument()
    expect(listAdminOperations).toHaveBeenCalledTimes(2)
    unmount()
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    vi.useRealTimers()
  }
})
