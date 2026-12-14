import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { readAdminMetrics, type AdminMetrics } from '../../api/admin'
import { AdminMetricsCard, AdminMetricsTab } from './AdminMetricsTab'

vi.mock('../../api/admin', () => ({ readAdminMetrics: vi.fn() }))
vi.mock('./adminMonths', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./adminMonths')>()),
  currentMonth: () => '2027-01',
}))

const workspace = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'
const metric = vi.mocked(readAdminMetrics)
const counts = { consumed: 12.5, documents: 4, known_cost_usd: null, unknown_cost_calls: 3 }
const money = {
  paid_krw: 99_000,
  refunded_krw: 1_000,
  test_paid_krw: 4_000,
  test_refunded_krw: 500,
  unknown_environment_paid_krw: 7_000,
  unknown_environment_refunded_krw: 1_000,
}
const result: AdminMetrics = {
  month: '2027-01',
  timezone: 'Asia/Seoul',
  as_of: '2027-01-02T08:00:00Z',
  workspace_id: null,
  months: ['2027-01', '2026-12', '2026-11'].map((month) => ({ month, ...counts, ...money })),
  items: [{ workspace_id: workspace, workspace_name: '다온 문서실', ...counts }],
  page: 1,
  size: 20,
  total: 23,
  unknown_date_paid_krw: 2_000,
  unknown_date_refund_krw: 0,
  test_unknown_date_paid_krw: 0,
  test_unknown_date_refund_krw: 1_000,
  unknown_environment_unknown_date_paid_krw: 15_000,
  unknown_environment_unknown_date_refund_krw: 2_500,
}

beforeEach(() => {
  metric.mockReset().mockResolvedValue(result)
  window.history.replaceState({}, '', '/admin?tab=metrics')
})

describe('AdminMetricsTab', () => {
  it('shows three months, separate payment environments, unknown costs and undated amounts', async () => {
    render(<AdminMetricsTab />)
    const comparison = await screen.findByRole('region', { name: '최근 3개월 비교' })
    const month = within(comparison).getByRole('heading', { name: '2027-01' }).closest('li')!
    expect(within(month).getByText('운영 결제')).toBeVisible()
    expect(within(month).getByText('테스트 결제')).toBeVisible()
    expect(within(month).getByText('환경 미상 결제')).toBeVisible()
    expect(within(month).getByText('98,000원')).toBeVisible()
    expect(within(month).getByText('3,500원')).toBeVisible()
    expect(within(month).getByText('6,000원')).toBeVisible()
    expect(within(comparison).getAllByRole('heading', { level: 3 })).toHaveLength(3)
    expect(within(month).getByText('미상 호출 3건')).toBeVisible()
    expect(within(month).getByText('집계된 금액 없음')).toBeVisible()
    const undated = screen.getByRole('region', { name: '발생일 미상 결제' })
    expect(within(undated).getByText('2,000원')).toBeVisible()
    expect(within(undated).getByText('환경 미상 결제')).toBeVisible()
    expect(within(undated).getByText('15,000원')).toBeVisible()
    expect(screen.getByText('집계 기준 시각').closest('p')?.querySelector('time')).toHaveAttribute(
      'datetime',
      '2027-01-02T08:00:00Z',
    )
    expect(screen.getByRole('table', { name: /작업공간별 이용/ })).toBeVisible()
  })

  it('keeps scope when the selected workspace is outside the requested page and resets on month change', async () => {
    window.history.replaceState(
      {},
      '',
      `/admin?tab=metrics&metrics_month=2026-12&metrics_workspace=${workspace}&metrics_page=99`,
    )
    metric.mockResolvedValueOnce({
      ...result,
      month: '2026-12',
      workspace_id: workspace,
      page: 99,
      total: 1,
      items: [],
    })
    render(<AdminMetricsTab />)
    await screen.findByText('이 페이지에 작업공간이 없습니다.')
    expect(metric).toHaveBeenCalledWith(
      { month: '2026-12', workspace_id: workspace, page: 99 },
      expect.any(AbortSignal),
    )
    fireEvent.change(screen.getByLabelText('조회 월'), { target: { value: '2026-11' } })
    await waitFor(() =>
      expect(metric).toHaveBeenLastCalledWith(
        { month: '2026-11', workspace_id: workspace, page: 1 },
        expect.any(AbortSignal),
      ),
    )
    await userEvent.click(screen.getByRole('button', { name: '전체 작업공간 보기' }))
    await waitFor(() =>
      expect(metric).toHaveBeenLastCalledWith(
        { month: '2026-11', workspace_id: undefined, page: 1 },
        expect.any(AbortSignal),
      ),
    )
  })

  it('jumps to workspace usage without changing metrics history and expands older months on demand', async () => {
    window.history.replaceState({}, '', '/admin?tab=metrics&metrics_month=2027-01&metrics_page=2')
    render(<AdminMetricsTab />)
    const jump = await screen.findByRole('link', { name: '작업공간별 이용 바로가기' })
    await userEvent.click(jump)
    expect(screen.getByRole('heading', { name: '작업공간별 이용' })).toHaveFocus()
    expect(window.location.search).toBe('?tab=metrics&metrics_month=2027-01&metrics_page=2')
    expect(window.location.hash).toBe('')
    expect(metric).toHaveBeenCalledTimes(1)

    const prior = screen.getByRole('button', { name: '2026-12 결제 상세 펼치기' })
    expect(prior).toHaveAttribute('aria-expanded', 'false')
    await userEvent.click(prior)
    expect(screen.getByRole('button', { name: '2026-12 결제 상세 접기' })).toHaveAttribute(
      'aria-expanded',
      'true',
    )
  })

  it('lets the operator narrow from a later page and carries month and scope into customer detail', async () => {
    window.history.replaceState(
      {},
      '',
      '/admin?tab=metrics&metrics_month=2027-01&metrics_page=2&operation=old&payment_page=4&credit_page=6&credit_kind=consume&workspace_page=3',
    )
    metric.mockResolvedValueOnce({ ...result, page: 2 })
    render(<AdminMetricsTab />)
    await userEvent.click(await screen.findByRole('button', { name: '다온 문서실만 집계' }))
    await waitFor(() =>
      expect(metric).toHaveBeenLastCalledWith(
        { month: '2027-01', workspace_id: workspace, page: 1 },
        expect.any(AbortSignal),
      ),
    )

    const link = await screen.findByRole('link', { name: '다온 문서실' })
    expect(link).toHaveAttribute('data-admin-focus', `metrics-workspace-${workspace}`)
    await userEvent.click(link)
    const params = new URLSearchParams(window.location.search)
    expect(Object.fromEntries(params)).toMatchObject({
      tab: 'workspaces',
      origin: 'metrics',
      workspace,
      month: '2027-01',
      metrics_month: '2027-01',
      metrics_workspace: workspace,
    })
    expect(params.has('operation')).toBe(false)
    expect(params.has('payment_page')).toBe(false)
    expect(params.has('credit_page')).toBe(false)
    expect(params.has('credit_kind')).toBe(false)
    expect(params.has('workspace_page')).toBe(false)
  })

  it('shows no stale values on failure and retries the same request', async () => {
    metric.mockRejectedValueOnce(new Error('unavailable'))
    render(<AdminMetricsTab />)
    expect(await screen.findByRole('alert')).toHaveTextContent('월별 지표를 불러오지 못했습니다.')
    expect(screen.queryByText('98,000원')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '다시 조회' }))
    expect(await screen.findByRole('table')).toBeVisible()
    expect(metric).toHaveBeenCalledTimes(2)
  })
})

it('loads a current-month overview independently of a previously selected metrics scope', async () => {
  window.history.replaceState(
    {},
    '',
    `/admin?metrics_month=2026-11&metrics_workspace=${workspace}&metrics_page=3`,
  )
  render(<AdminMetricsCard />)
  expect(await screen.findByText('98,000원')).toBeVisible()
  expect(screen.getByText('99,000원')).toBeVisible()
  expect(screen.getByText('1,000원')).toBeVisible()
  expect(metric).toHaveBeenCalledWith(
    { month: '2027-01', workspace_id: undefined, page: 1, size: 1 },
    expect.any(AbortSignal),
  )
  const destination = screen.getByRole('link', { name: '월별 지표 상세' })
  expect(destination).toHaveAttribute('href', '/admin?tab=metrics')
  await userEvent.click(destination)
  expect(window.location.search).toBe('?tab=metrics')
  render(<AdminMetricsTab />)
  expect(await screen.findByRole('table')).toBeVisible()
  expect(metric).toHaveBeenLastCalledWith(
    { month: '2027-01', workspace_id: undefined, page: 1 },
    expect.any(AbortSignal),
  )
})
