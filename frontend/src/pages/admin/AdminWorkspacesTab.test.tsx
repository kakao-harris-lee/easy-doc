import { act, render, screen, waitFor, within, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as admin from '../../api/admin'
import {
  getAdminBilling,
  getAdminBillingRequest,
  getSubscription,
  previewTossRefund,
  refundTossPayment,
} from '../../api/subscriptions'
import { ApiError } from '../../api/client'
import type { AdminMonthlySummary } from '../../api/adminMonthlyTypes'
import {
  adminWorkspaceDetail,
  adminWorkspaceListResponse,
  adminWorkspaceSummary,
} from '../../test/factories'
import { AdminWorkspacesTab } from './AdminWorkspacesTab'
import { currentMonth, shiftMonth, validMonth } from './adminMonths'

vi.mock('../../api/admin', () => ({
  listAdminWorkspaces: vi.fn(),
  readAdminWorkspace: vi.fn(),
  adjustAdminWorkspaceCredits: vi.fn(),
  readAdminMonthlySummary: vi.fn(),
  readAdminMonthlyHistory: vi.fn(),
  listAdminCreditTransactions: vi.fn(),
  listAdminPayments: vi.fn(),
}))
vi.mock('../../api/subscriptions', () => ({
  getAdminBilling: vi.fn(),
  getAdminBillingRequest: vi.fn(),
  adminBillingAction: vi.fn(),
  getSubscription: vi.fn(),
  previewTossRefund: vi.fn(),
  refundTossPayment: vi.fn(),
}))

function monthly(month = currentMonth()): AdminMonthlySummary {
  return {
    workspace_id: 'w1',
    month,
    timezone: 'Asia/Seoul',
    is_current_month: month === currentMonth(),
    current: {
      balance: 100,
      reserved: 10,
      available: 90,
      allowance: 200,
      cycle_started_at: null,
      cycle_ends_at: null,
      subscription_status: null,
      as_of: '2026-09-01T01:00:00Z',
      revision: 4,
    },
    credits: {
      opening: 100,
      granted: 20,
      consumed: 10,
      expired: 10,
      adjustment: 0,
      cycle_net: 0,
      closing: 100,
      reserved: 10,
      available: 90,
      legacy_cycle_count: 0,
    },
    usage: {
      documents: 3,
      input_tokens: 1000,
      output_tokens: 500,
      known_cost_usd: '0.12',
      unknown_cost_calls: 1,
      credits_by_reason: { illustration_suggestion: 10 },
      estimated_legacy_credits: 0,
    },
    payments: {
      paid_krw: 5000,
      refunded_krw: 1000,
      net_krw: 4000,
      test_paid_krw: 2000,
      test_refunded_krw: 0,
      unknown_date_paid_krw: 0,
      unknown_date_refund_krw: 0,
      test_unknown_date_paid_krw: 0,
      test_unknown_date_refund_krw: 0,
    },
    completeness: { ledger_matches_account: true, monthly_equation_matches: true, warnings: [] },
  }
}
const page = { items: [], page: 1, size: 20, total: 0 }
beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(getAdminBilling).mockResolvedValue({ revision: 3, orders: [], operations: [] })
  sessionStorage.clear()
  window.history.replaceState({}, '', '/admin?tab=workspaces')
  vi.mocked(admin.listAdminWorkspaces).mockResolvedValue(
    adminWorkspaceListResponse({
      items: [
        adminWorkspaceSummary({
          selected_month: {
            month: currentMonth(),
            credits: 10,
            paid_krw: 5000,
            refunded_krw: 1000,
          },
        }),
      ],
    }),
  )
  vi.mocked(admin.readAdminWorkspace).mockResolvedValue(adminWorkspaceDetail())
  vi.mocked(admin.readAdminMonthlySummary).mockImplementation((_id, month) =>
    Promise.resolve(monthly(month)),
  )
  vi.mocked(admin.readAdminMonthlyHistory).mockResolvedValue({
    workspace_id: 'w1',
    year: 2026,
    timezone: 'Asia/Seoul',
    items: [monthly()],
  })
  vi.mocked(admin.listAdminCreditTransactions).mockResolvedValue(page)
  vi.mocked(admin.listAdminPayments).mockResolvedValue(page)
  vi.mocked(getSubscription).mockResolvedValue({
    mock_enabled: false,
    plans: [],
    subscription: null,
    payments: [],
  })
})
async function open() {
  const user = userEvent.setup()
  render(<AdminWorkspacesTab />)
  await user.click(await screen.findByRole('button', { name: /의 .* 관리/ }))
  await screen.findByRole('form', { name: '크레딧 부여 및 조정' })
  return user
}
describe('월별 관리자 작업공간', () => {
  it('관리자는 production 가용성을 보지만 구매 버튼은 없다', async () => {
    vi.mocked(getSubscription).mockResolvedValue({
      mock_enabled: false,
      toss_enabled: true,
      billing_environment: 'toss_live',
      purchase_enabled: true,
      auto_charge_enabled: true,
      plans: [{ id: 'start', name: 'Start', allowance: 50, monthly_price: 99_000 }],
      subscription: null,
      payments: [],
    })
    await open()
    expect(await screen.findByText('선택한 플랜 없음')).toBeInTheDocument()
    expect(screen.queryByText('구독 서비스 준비 중')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /정기결제 시작/ })).not.toBeInTheDocument()
  })

  it('결산 장애 중에도 결제 운영과 현재 구독을 확인할 수 있다', async () => {
    vi.mocked(admin.readAdminMonthlySummary).mockRejectedValue(new Error('report unavailable'))
    const user = userEvent.setup()
    render(<AdminWorkspacesTab />)
    await user.click(await screen.findByRole('button', { name: /의 .* 관리/ }))
    expect(await screen.findByRole('region', { name: '결제 운영 관리' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '상태 새로고침' })).toBeEnabled()
    expect(screen.getByRole('button', { name: '결산 다시 조회' })).toBeInTheDocument()
    expect(getSubscription).toHaveBeenCalled()
  })
  it('직접 링크와 뒤로 가기로 작업공간 월과 쪽을 복원한다', async () => {
    window.history.replaceState({}, '', '/admin?month=2026-09&workspace=w1&workspace_page=2')
    render(<AdminWorkspacesTab />)
    await screen.findByRole('form', { name: '크레딧 부여 및 조정' })
    expect(screen.getByLabelText('조회 월')).toHaveValue('2026-09')
    expect(admin.listAdminWorkspaces).not.toHaveBeenCalled()
    act(() => {
      window.history.replaceState({}, '', '/admin?month=2026-10&workspace_page=1')
      window.dispatchEvent(new PopStateEvent('popstate'))
    })
    await waitFor(() =>
      expect(admin.listAdminWorkspaces).toHaveBeenCalledWith(
        expect.objectContaining({ page: 1 }),
        expect.anything(),
      ),
    )
    expect(screen.getByLabelText('조회 월')).toHaveValue('2026-10')
    expect(screen.queryByRole('form', { name: '크레딧 부여 및 조정' })).not.toBeInTheDocument()
  })

  it('고객 검색을 메모리에 두고 목록에서 선택하면 현재 상세를 먼저 표시한다', async () => {
    const user = userEvent.setup()
    render(<AdminWorkspacesTab />)
    const manage = await screen.findByRole('button', { name: /의 .* 관리/ })
    expect(screen.getByRole('columnheader', { name: '가용/사용 크레딧' })).toBeInTheDocument()
    expect(screen.queryByText('가용/잔액/예약')).not.toBeInTheDocument()
    await user.type(screen.getByLabelText('이름·소유자 이메일 검색'), 'owner')
    await user.click(screen.getByRole('button', { name: '검색' }))
    expect(new URLSearchParams(window.location.search).has('q')).toBe(false)
    await waitFor(() =>
      expect(admin.listAdminWorkspaces).toHaveBeenLastCalledWith(
        expect.objectContaining({ q: 'owner' }),
        expect.anything(),
      ),
    )
    expect(manage).toHaveAttribute('data-admin-focus', 'workspace-w1')
    await user.click(await screen.findByRole('button', { name: /의 .* 관리/ }))
    expect(await screen.findByText('처리 중 확보 크레딧')).toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: '가용/사용 크레딧' })).not.toBeInTheDocument()
    expect(new URLSearchParams(window.location.search).get('workspace')).toBe('w1')
    await user.click(screen.getByRole('button', { name: '이전 달' }))
    await waitFor(() =>
      expect(admin.readAdminMonthlySummary).toHaveBeenLastCalledWith(
        'w1',
        shiftMonth(currentMonth(), -1),
        expect.anything(),
      ),
    )
    expect(new URLSearchParams(window.location.search).get('month')).toBe(
      shiftMonth(currentMonth(), -1),
    )
    await user.click(screen.getByRole('button', { name: '고객 목록으로 돌아가기' }))
    expect(await screen.findByLabelText('이름·소유자 이메일 검색')).toHaveValue('owner')
  })
  it('출발 내역이 없는 지표 상세 링크는 방문 기록을 건드리지 않고 월별 지표를 연다', async () => {
    window.history.replaceState(
      {},
      '',
      '/admin?tab=workspaces&workspace=w1&origin=metrics&metrics_month=2026-10&metrics_page=2',
    )
    const historyGo = vi.spyOn(window.history, 'go')
    render(<AdminWorkspacesTab />)
    await userEvent.click(await screen.findByRole('button', { name: '월별 지표로 돌아가기' }))
    expect(historyGo).not.toHaveBeenCalled()
    expect(window.location.search).toBe('?tab=metrics&metrics_month=2026-10&metrics_page=2')
    historyGo.mockRestore()
  })

  it('직접 링크의 환불 작업을 현재 월 결제 페이지와 별도로 찾는다', async () => {
    window.history.replaceState(
      {},
      '',
      '/admin?tab=workspaces&workspace=w1&month=2026-10&operation=refund-request&operation_kind=refund',
    )
    vi.mocked(getAdminBillingRequest).mockResolvedValue({
      operation_id: 'refund-request',
      kind: 'refund',
      status: 'pending',
      created_at: '2026-12-14T01:00:00Z',
      updated_at: '2026-12-14T01:00:00Z',
    })
    const user = userEvent.setup()
    render(<AdminWorkspacesTab />)
    await user.click(await screen.findByRole('button', { name: '이전 요청 결과 조회' }))
    expect(getAdminBillingRequest).toHaveBeenCalledWith(
      'w1',
      'refund-request',
      expect.any(AbortSignal),
    )
    expect(screen.getByLabelText('조회 월')).toHaveValue('2026-10')
    expect(refundTossPayment).not.toHaveBeenCalled()
  })
  it('기본 시작일이 있어도 종료일이 없으면 이용 주기가 없다고 표시한다', async () => {
    vi.mocked(admin.readAdminMonthlySummary).mockResolvedValue({
      ...monthly(),
      current: {
        ...monthly().current,
        cycle_started_at: '2026-01-01T00:00:00Z',
        cycle_ends_at: null,
      },
    })
    await open()
    const current = screen.getByRole('region', { name: '현재 크레딧' })
    expect(within(current).getByText('현재 이용 주기 없음')).toBeInTheDocument()
    expect(current).not.toHaveTextContent('2026. 1. 1.')
  })
  it.each(['2026-08-31T23:00:00Z', '2026-09-01T01:00:00Z'])(
    '조회 시각 이전 또는 같은 종료일 %s은 종료된 주기로 표시한다',
    async (end) => {
      vi.mocked(admin.readAdminMonthlySummary).mockResolvedValue({
        ...monthly(),
        current: {
          ...monthly().current,
          cycle_started_at: '2026-08-01T00:00:00Z',
          cycle_ends_at: end,
        },
      })
      await open()
      const current = screen.getByRole('region', { name: '현재 크레딧' })
      expect(current).toHaveTextContent('종료된 이용 주기:')
      expect(current).not.toHaveTextContent('현재 이용 주기:')
    },
  )
  it('아직 종료되지 않은 주기는 현재 이용 주기로 표시한다', async () => {
    vi.mocked(admin.readAdminMonthlySummary).mockResolvedValue({
      ...monthly(),
      current: {
        ...monthly().current,
        cycle_started_at: '2026-08-01T00:00:00Z',
        cycle_ends_at: '2026-09-01T01:00:01Z',
      },
    })
    await open()
    expect(screen.getByRole('region', { name: '현재 크레딧' })).toHaveTextContent('현재 이용 주기:')
  })
  it('연도 경계·미래 월·잘못된 월을 처리한다', () => {
    expect(shiftMonth('2026-01', -1)).toBe('2025-12')
    expect(shiftMonth('2024-12', 1)).toBe('2025-01')
    expect(shiftMonth('0001-01', -1)).toBe('0001-01')
    expect(validMonth('2026-13')).toBeNull()
    expect(validMonth(shiftMonth(currentMonth(), 1))).toBeNull()
  })
  it('URL의 월과 작업공간을 복원하고 현재 월 다음 버튼을 막는다', async () => {
    window.history.replaceState({}, '', `/admin?month=${currentMonth()}&workspace=w1&q=owner`)
    render(<AdminWorkspacesTab />)
    await screen.findByRole('form', { name: '크레딧 부여 및 조정' })
    expect(screen.getByRole('button', { name: '다음 달' })).toBeDisabled()
    expect(screen.queryByLabelText('이름·소유자 이메일 검색')).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '고객 목록으로 돌아가기' }))
    expect(await screen.findByLabelText('이름·소유자 이메일 검색')).toHaveValue('owner')
  })
  it('오래된 목록 응답이 새 월의 목록을 덮어쓰지 않는다', async () => {
    let resolveOld!: (value: ReturnType<typeof adminWorkspaceListResponse>) => void
    vi.mocked(admin.listAdminWorkspaces).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveOld = resolve
        }),
    )
    const user = userEvent.setup()
    render(<AdminWorkspacesTab />)
    await user.click(screen.getByRole('button', { name: '이전 달' }))
    await screen.findByRole('button', { name: /의 .* 관리/ })
    await act(async () =>
      resolveOld(
        adminWorkspaceListResponse({ items: [adminWorkspaceSummary({ name: '오래된 월' })] }),
      ),
    )
    expect(screen.queryByText('오래된 월')).not.toBeInTheDocument()
  })
  it('과거 월 상세의 늦은 응답이 새 월 결산을 덮어쓰지 않는다', async () => {
    let resolveOld!: (value: AdminMonthlySummary) => void
    vi.mocked(admin.readAdminMonthlySummary).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveOld = resolve
        }),
    )
    const user = userEvent.setup()
    render(<AdminWorkspacesTab />)
    await user.click(await screen.findByRole('button', { name: /의 .* 관리/ }))
    await screen.findByText('월별 결산을 불러오는 중입니다…')
    await user.click(screen.getByRole('button', { name: '이전 달' }))
    const expected = shiftMonth(currentMonth(), -1)
    await screen.findByRole('heading', { name: `${expected} 크레딧 결산` })
    await act(async () => resolveOld(monthly()))
    expect(screen.getByRole('heading', { name: `${expected} 크레딧 결산` })).toBeInTheDocument()
  })
  it('거래 페이지·종류 필터를 서버에 보내며 필터 변경 시 첫 페이지로 돌아간다', async () => {
    vi.mocked(admin.listAdminCreditTransactions).mockResolvedValue({ ...page, total: 55 })
    const user = await open()
    await user.click(
      within(screen.getByRole('navigation', { name: '크레딧 거래 페이지' })).getByRole('button', {
        name: '다음',
      }),
    )
    await waitFor(() =>
      expect(admin.listAdminCreditTransactions).toHaveBeenLastCalledWith(
        'w1',
        expect.objectContaining({ page: 2 }),
        expect.anything(),
      ),
    )
    await user.selectOptions(screen.getByLabelText('거래 종류'), 'consume')
    await waitFor(() =>
      expect(admin.listAdminCreditTransactions).toHaveBeenLastCalledWith(
        'w1',
        expect.objectContaining({ page: 1, kind: 'consume' }),
        expect.anything(),
      ),
    )
  })
  it('필수 메모·확보량 보호·정확한 변경 미리보기를 적용한다', async () => {
    const user = await open()
    await user.selectOptions(screen.getByLabelText('조정 종류'), 'withdraw')
    await user.type(screen.getByLabelText('크레딧 수량'), '91')
    await user.type(screen.getByLabelText('메모 (필수)'), '오지급 회수')
    await user.click(screen.getByRole('button', { name: '변경 내용 확인' }))
    expect(screen.getByRole('alert')).toHaveTextContent('현재 사용 가능 크레딧')
    expect(admin.adjustAdminWorkspaceCredits).not.toHaveBeenCalled()
    await user.clear(screen.getByLabelText('크레딧 수량'))
    await user.type(screen.getByLabelText('크레딧 수량'), '0.1')
    await user.click(screen.getByRole('button', { name: '변경 내용 확인' }))
    expect(within(screen.getByLabelText('조정 미리보기')).getByText('90 → 89.9')).toBeVisible()
    expect(admin.adjustAdminWorkspaceCredits).not.toHaveBeenCalled()
    await user.click(screen.getByRole('button', { name: '확인 후 크레딧 반영' }))
    await waitFor(() =>
      expect(admin.adjustAdminWorkspaceCredits).toHaveBeenCalledWith('w1', {
        credits: -0.1,
        reason: 'manual',
        note: '오지급 회수',
        operation_id: expect.any(String),
        expected_balance: 100,
        expected_reserved: 10,
        expected_revision: 4,
      }),
    )
  })
  it('0.3 보유에서 0.2 확보 중일 때 0.1 회수를 허용한다', async () => {
    vi.mocked(admin.readAdminMonthlySummary).mockResolvedValue({
      ...monthly(),
      current: { ...monthly().current, balance: 0.3, reserved: 0.2, available: 0.1 },
    })
    const user = await open()
    await user.selectOptions(screen.getByLabelText('조정 종류'), 'withdraw')
    await user.type(screen.getByLabelText('크레딧 수량'), '0.1')
    await user.type(screen.getByLabelText('메모 (필수)'), '소수 회수')
    await user.click(screen.getByRole('button', { name: '변경 내용 확인' }))
    expect(screen.getByRole('button', { name: '확인 후 크레딧 반영' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })
  it('네트워크 오류 후 같은 요청 식별자로 재시도한다', async () => {
    vi.mocked(admin.adjustAdminWorkspaceCredits).mockRejectedValue(new Error('offline'))
    const user = await open()
    await user.type(screen.getByLabelText('크레딧 수량'), '2')
    await user.type(screen.getByLabelText('메모 (필수)'), '지원 지급')
    await user.click(screen.getByRole('button', { name: '변경 내용 확인' }))
    await user.click(screen.getByRole('button', { name: '확인 후 크레딧 반영' }))
    await screen.findByRole('alert')
    await user.click(screen.getByRole('button', { name: '확인 후 크레딧 반영' }))
    await waitFor(() => expect(admin.adjustAdminWorkspaceCredits).toHaveBeenCalledTimes(2))
    expect(vi.mocked(admin.adjustAdminWorkspaceCredits).mock.calls[0]?.[1]).toEqual(
      vi.mocked(admin.adjustAdminWorkspaceCredits).mock.calls[1]?.[1],
    )
  })
  it('요청 없음이 확인된 계정 상태 충돌은 다시 조회하고 확인을 다시 받는다', async () => {
    vi.mocked(getAdminBillingRequest).mockRejectedValue(new ApiError(404, 'not found'))
    vi.mocked(admin.adjustAdminWorkspaceCredits).mockRejectedValue(
      new ApiError(409, '계정 상태가 바뀌었습니다'),
    )
    const user = await open()
    await user.type(screen.getByLabelText('크레딧 수량'), '1')
    await user.type(screen.getByLabelText('메모 (필수)'), '지원 지급')
    await user.click(screen.getByRole('button', { name: '변경 내용 확인' }))
    await user.click(screen.getByRole('button', { name: '확인 후 크레딧 반영' }))
    await waitFor(() => expect(admin.readAdminMonthlySummary).toHaveBeenCalledTimes(2))
    expect(screen.queryByLabelText('조정 미리보기')).not.toBeInTheDocument()
  })
  it('미확정 조정은 월 전환 뒤에도 같은 요청으로만 재시도한다', async () => {
    vi.mocked(admin.adjustAdminWorkspaceCredits).mockRejectedValue(new Error('offline'))
    const user = await open()
    await user.type(screen.getByLabelText('크레딧 수량'), '2')
    await user.type(screen.getByLabelText('메모 (필수)'), '지원 지급')
    await user.click(screen.getByRole('button', { name: '변경 내용 확인' }))
    await user.click(screen.getByRole('button', { name: '확인 후 크레딧 반영' }))
    await screen.findByRole('alert')
    const request = vi.mocked(admin.adjustAdminWorkspaceCredits).mock.calls[0]?.[1]
    await user.click(screen.getByRole('button', { name: '이전 달' }))
    await screen.findByRole('button', { name: '확인 후 크레딧 반영' })
    expect(screen.getByLabelText('크레딧 수량')).toBeDisabled()
    await user.click(screen.getByRole('button', { name: '확인 후 크레딧 반영' }))
    await waitFor(() =>
      expect(admin.adjustAdminWorkspaceCredits).toHaveBeenLastCalledWith('w1', request),
    )
    expect(admin.adjustAdminWorkspaceCredits).toHaveBeenCalledTimes(2)
  })
  it('결제 내역은 테스트·실제를 구분하고 진행 중 결제에는 기존 환불 제한을 유지한다', async () => {
    vi.mocked(getSubscription).mockResolvedValue({
      mock_enabled: false,
      pending: true,
      plans: [],
      subscription: null,
      payments: [],
    })
    vi.mocked(admin.listAdminPayments).mockResolvedValue({
      ...page,
      total: 25,
      items: [
        {
          id: 'event-1',
          payment_id: 'payment-1',
          kind: 'payment',
          amount_krw: 2000,
          is_test: true,
          occurred_at: null,
          original_created_at: '2026-08-01T00:00:00Z',
          plan_id: 'start',
          status: 'paid',
          credit_transaction_id: null,
          original_amount_krw: 2000,
          refunded_amount_krw: 0,
          provider: 'toss_test',
        },
      ],
    })
    const user = await open()
    expect(screen.getByText('실제 결제 5,000원 · 환불 1,000원 · 차액 4,000원')).toBeInTheDocument()
    await user.click(await screen.findByRole('button', { name: 'payment-1 환불 관리' }))
    expect(screen.getByRole('button', { name: '환불 예상 내역 확인' })).toBeDisabled()
    await user.click(
      within(screen.getByRole('navigation', { name: '결제 내역 페이지' })).getByRole('button', {
        name: '다음',
      }),
    )
    await waitFor(() =>
      expect(admin.listAdminPayments).toHaveBeenLastCalledWith(
        'w1',
        expect.objectContaining({ page: 2 }),
        expect.anything(),
      ),
    )
  })
  it('서버 산정값으로 부분 환불하고 미연결 회수 내역을 표시한다', async () => {
    const payment = {
      id: 'event-1',
      payment_id: 'payment-1',
      kind: 'payment' as const,
      amount_krw: 2000,
      is_test: true,
      occurred_at: null,
      original_created_at: '2026-08-01T00:00:00Z',
      plan_id: 'start',
      status: 'paid',
      credit_transaction_id: null,
      original_amount_krw: 2000,
      refunded_amount_krw: 0,
      provider: 'toss_test',
    }
    let detailReads = 0
    vi.mocked(admin.listAdminPayments).mockImplementation((_id, params) => {
      if (params.size === 100) return Promise.resolve(page)
      detailReads += 1
      return Promise.resolve({
        ...page,
        items: [
          detailReads === 1
            ? payment
            : { ...payment, status: 'partially_refunded', refunded_amount_krw: 500 },
          ...(detailReads > 1
            ? [
                {
                  ...payment,
                  id: 'refund-event',
                  kind: 'refund' as const,
                  amount_krw: 500,
                  status: 'partially_refunded',
                  refunded_amount_krw: 500,
                },
                {
                  ...payment,
                  id: 'linked-refund-event',
                  kind: 'refund' as const,
                  amount_krw: 100,
                  status: 'partially_refunded',
                  credit_transaction_id: 'recovery-transaction',
                },
              ]
            : []),
        ],
        total: detailReads > 1 ? 3 : 1,
      })
    })
    vi.mocked(previewTossRefund).mockResolvedValue({
      payment_id: 'payment-1',
      original_amount: 2000,
      granted_credits: 50,
      used_credits: 37.5,
      recovery_credits: 12.5,
      amount: 500,
      stop_renewal: true,
      expected_revision: 4,
      allowed: true,
      blocked_reason: null,
    })
    vi.mocked(refundTossPayment).mockResolvedValue({
      operation_id: 'op',
      workspace_id: 'w1',
      payment_id: 'payment-1',
      amount: 500,
      recovery_credits: 12.5,
      stop_renewal: true,
      reason: '고객 요청',
      status: 'completed',
      created_at: '',
      updated_at: '',
    })
    const user = await open()
    const refundTrigger = await screen.findByRole('button', { name: 'payment-1 환불 관리' })
    await user.click(refundTrigger)
    const refundRegion = screen.getByRole('region', { name: '테스트 카드 환불 미리보기' })
    expect(refundRegion.closest('td')).toBeNull()
    expect(within(refundRegion).getByRole('heading')).toHaveFocus()
    await user.click(within(refundRegion).getByRole('button', { name: '닫기' }))
    expect(refundTrigger).toHaveFocus()
    await user.click(refundTrigger)
    await user.click(screen.getByRole('button', { name: '환불 예상 내역 확인' }))
    await user.type(await screen.findByLabelText('처리 사유'), '고객 요청')
    await user.click(screen.getByLabelText('환불액, 회수량, 갱신 중단 여부와 사유를 확인했습니다.'))
    expect(screen.getByText('500원')).toBeInTheDocument()
    expect(screen.getByText('12.5크레딧')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '테스트 환불 실행' }))
    await waitFor(() => expect(detailReads).toBeGreaterThan(1))
    expect(await screen.findByText('크레딧 회수 확인 필요')).toBeVisible()
    expect(screen.getByRole('row', { name: /linked-refund-event/ })).toHaveTextContent(
      '크레딧 recovery-transaction',
    )
    expect(refundTossPayment).toHaveBeenCalledWith(
      'w1',
      'payment-1',
      expect.objectContaining({
        operation_id: expect.any(String),
        amount: 500,
        recovery_credits: 12.5,
        stop_renewal: true,
        expected_revision: 4,
      }),
    )
  })
  it('월별 환불이 최종 실패하면 열린 패널에서 새 예상 내역과 확인을 요구한다', async () => {
    const payment = {
      id: 'event-failed-refund',
      payment_id: 'payment-failed-refund',
      kind: 'payment' as const,
      amount_krw: 2000,
      is_test: true,
      occurred_at: null,
      original_created_at: '2026-08-01T00:00:00Z',
      plan_id: 'start',
      status: 'paid',
      credit_transaction_id: null,
      original_amount_krw: 2000,
      refunded_amount_krw: 0,
      provider: 'toss_test',
    }
    vi.mocked(admin.listAdminPayments).mockResolvedValue({
      ...page,
      items: [payment],
      total: 1,
    })
    vi.mocked(previewTossRefund)
      .mockResolvedValueOnce({
        payment_id: payment.payment_id,
        original_amount: 2000,
        granted_credits: 50,
        used_credits: 30,
        recovery_credits: 20,
        amount: 500,
        stop_renewal: true,
        expected_revision: 4,
        allowed: true,
        blocked_reason: null,
      })
      .mockResolvedValueOnce({
        payment_id: payment.payment_id,
        original_amount: 2000,
        granted_credits: 50,
        used_credits: 40,
        recovery_credits: 10,
        amount: 300,
        stop_renewal: true,
        expected_revision: 5,
        allowed: true,
        blocked_reason: null,
      })
    vi.mocked(refundTossPayment).mockResolvedValue({
      operation_id: 'failed-refund-operation',
      workspace_id: 'w1',
      payment_id: payment.payment_id,
      amount: 500,
      recovery_credits: 20,
      stop_renewal: true,
      reason: '실패한 환불',
      status: 'failed',
      created_at: '',
      updated_at: '',
    })

    const user = await open()
    await user.click(await screen.findByRole('button', { name: `${payment.payment_id} 환불 관리` }))
    const refundRegion = () => screen.getByRole('region', { name: '테스트 카드 환불 미리보기' })
    await user.click(within(refundRegion()).getByRole('button', { name: '환불 예상 내역 확인' }))
    await user.type(await within(refundRegion()).findByLabelText('처리 사유'), '실패한 환불')
    await user.click(
      within(refundRegion()).getByLabelText(
        '환불액, 회수량, 갱신 중단 여부와 사유를 확인했습니다.',
      ),
    )
    const paymentReadsBeforeRefund = vi.mocked(admin.listAdminPayments).mock.calls.length
    await user.click(within(refundRegion()).getByRole('button', { name: '테스트 환불 실행' }))

    expect(refundTossPayment).toHaveBeenCalledTimes(1)
    await waitFor(() =>
      expect(vi.mocked(admin.listAdminPayments).mock.calls.length).toBeGreaterThan(
        paymentReadsBeforeRefund,
      ),
    )
    expect(
      await screen.findByRole('button', { name: `${payment.payment_id} 환불 관리` }),
    ).toBeVisible()
    // The monthly summary refresh can remount this panel while the payment amount stays the
    // same. Query the current DOM so this proves the open payment can be reviewed again.
    expect(
      await within(refundRegion()).findByRole('button', { name: '환불 예상 내역 확인' }),
    ).toBeVisible()
    expect(within(refundRegion()).getByText(/환불이 거절되었습니다/)).toBeVisible()

    await user.click(within(refundRegion()).getByRole('button', { name: '환불 예상 내역 확인' }))
    expect(await within(refundRegion()).findByText('300원')).toBeVisible()
    expect(within(refundRegion()).queryByText(/환불이 거절되었습니다/)).toBeNull()
    expect(previewTossRefund).toHaveBeenCalledTimes(2)
    expect(
      within(refundRegion()).getByLabelText(
        '환불액, 회수량, 갱신 중단 여부와 사유를 확인했습니다.',
      ),
    ).not.toBeChecked()
    expect(within(refundRegion()).getByRole('button', { name: '테스트 환불 실행' })).toBeDisabled()
    expect(refundTossPayment).toHaveBeenCalledTimes(1)

    await user.type(within(refundRegion()).getByLabelText('처리 사유'), '재검토한 환불')
    await user.click(
      within(refundRegion()).getByLabelText(
        '환불액, 회수량, 갱신 중단 여부와 사유를 확인했습니다.',
      ),
    )
    await user.click(within(refundRegion()).getByRole('button', { name: '테스트 환불 실행' }))
    expect(await screen.findByText(/환불이 거절되었습니다/)).toBeVisible()
    expect(refundTossPayment).toHaveBeenCalledTimes(2)
    await user.click(within(refundRegion()).getByRole('button', { name: '닫기' }))
    await user.click(await screen.findByRole('button', { name: `${payment.payment_id} 환불 관리` }))
    expect(within(refundRegion()).queryByText(/환불이 거절되었습니다/)).toBeNull()
  })
  it('기본 조회 월과 시간대를 서버 응답으로 정한다', async () => {
    vi.mocked(admin.listAdminWorkspaces).mockResolvedValue({
      ...adminWorkspaceListResponse(),
      timezone: 'UTC',
      current_month: currentMonth('UTC'),
    })
    render(<AdminWorkspacesTab />)
    await screen.findByRole('table')
    expect(vi.mocked(admin.listAdminWorkspaces).mock.calls[0]?.[0]?.month).toBeUndefined()
    expect(screen.getByLabelText('조회 월')).toHaveValue(currentMonth('UTC'))
  })
  it('목록 응답의 결제와 환불일을 표시하며 원장을 행마다 조회하지 않는다', async () => {
    window.history.replaceState({}, '', '/admin?month=2026-09')
    const response = adminWorkspaceListResponse()
    response.items[0]!.selected_month = {
      month: '2026-09',
      credits: 0,
      paid_krw: 5000,
      refunded_krw: 1000,
      recent_events: [
        { id: 'paid', kind: 'payment', amount_krw: 5000, occurred_at: '2026-08-31T15:30:00Z' },
        { id: 'refund', kind: 'refund', amount_krw: 1000, occurred_at: '2026-09-02T15:30:00Z' },
      ],
    }
    vi.mocked(admin.listAdminWorkspaces).mockResolvedValue(response)
    render(<AdminWorkspacesTab />)
    expect(await screen.findByText('결제 5,000원 (2026-09-01)')).toBeInTheDocument()
    expect(screen.getByText('환불 1,000원 (2026-09-03)')).toBeInTheDocument()
    expect(admin.listAdminPayments).not.toHaveBeenCalled()
  })
  it('운영 시작 월보다 이전인 URL과 직접 입력을 허용하지 않는다', async () => {
    window.history.replaceState({}, '', '/admin?month=2026-08')
    render(<AdminWorkspacesTab />)
    await screen.findByRole('table')
    expect(screen.getByLabelText('조회 월')).toHaveAttribute('min', '2026-09')
    expect(new URLSearchParams(window.location.search).get('month')).not.toBe('2026-08')
    fireEvent.change(screen.getByLabelText('조회 월'), { target: { value: '2026-09' } })
    await waitFor(() => expect(screen.getByLabelText('조회 월')).toHaveValue('2026-09'))
    expect(screen.getByRole('button', { name: '이전 달' })).toBeDisabled()
    fireEvent.change(screen.getByLabelText('조회 월'), { target: { value: '2026-08' } })
    expect(screen.getByLabelText('조회 월')).toHaveValue('2026-09')
    expect(admin.listAdminWorkspaces).not.toHaveBeenCalledWith(
      expect.objectContaining({ month: '2026-08' }),
      expect.anything(),
    )
  })
  it('연간 비교에서도 운영 시작 전 월을 표시하지 않는다', async () => {
    vi.mocked(admin.readAdminMonthlyHistory).mockResolvedValue({
      workspace_id: 'w1',
      year: 2026,
      timezone: 'Asia/Seoul',
      items: [monthly('2026-08'), monthly('2026-09')],
    })
    const user = await open()
    await user.click(screen.getByText('2026년 월별 비교', { selector: 'summary' }))
    expect(await screen.findByRole('button', { name: '2026-09' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '2026-08' })).not.toBeInTheDocument()
  })
  it('미래 월 입력을 무시한다', async () => {
    render(<AdminWorkspacesTab />)
    await screen.findByRole('table')
    fireEvent.change(screen.getByLabelText('조회 월'), {
      target: { value: shiftMonth(currentMonth(), 1) },
    })
    expect(screen.getByLabelText('조회 월')).toHaveValue(currentMonth())
  })
  it('같은 이메일의 작업공간을 묶어 선택한 작업공간에만 상세를 연다', async () => {
    vi.mocked(admin.listAdminWorkspaces).mockResolvedValue(
      adminWorkspaceListResponse({
        items: [
          adminWorkspaceSummary(),
          adminWorkspaceSummary({ workspace_id: 'w2', name: '두 번째' }),
        ],
      }),
    )
    const user = userEvent.setup()
    render(<AdminWorkspacesTab />)
    await user.selectOptions(
      await screen.findByRole('combobox', { name: 'owner@example.test의 작업 공간 선택' }),
      'w2',
    )
    await user.click(screen.getByRole('button', { name: 'owner@example.test의 두 번째 관리' }))
    await waitFor(() =>
      expect(admin.readAdminWorkspace).toHaveBeenCalledWith('w2', expect.anything()),
    )
  })
})
