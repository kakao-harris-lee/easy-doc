import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  handleAdminInvoiceRequest,
  listAdminOperations,
  listAdminNotifications,
  listAdminErrorEvents,
  listAdminFeedback,
  listAdminAnnouncements,
  listAdminInvoiceRequests,
  listAdminRetainedTransactions,
  getAdminRetainedTransaction,
  listAdminWorkspaces,
  readAdminWorkspace,
  readAdminErrors,
} from '../api/admin'
import {
  adminWorkspaceListResponse,
  adminWorkspaceSummary,
  invoiceRequest,
} from '../test/factories'
import { AdminPage } from './AdminPage'

vi.mock('../api/admin', () => ({
  listAdminOperations: vi.fn(),
  listAdminNotifications: vi.fn(),
  listAdminErrorEvents: vi.fn(),
  listAdminFeedback: vi.fn(),
  listAdminWorkspaces: vi.fn(),
  readAdminWorkspace: vi.fn(),
  adjustAdminWorkspaceCredits: vi.fn(),
  listAdminInvoiceRequests: vi.fn(),
  listAdminRetainedTransactions: vi.fn(),
  getAdminRetainedTransaction: vi.fn(),
  postAdminRefundDecision: vi.fn(),
  postAdminComplaintDecision: vi.fn(),
  handleAdminInvoiceRequest: vi.fn(),
  readAdminErrors: vi.fn(),
  listAdminAnnouncements: vi.fn(),
  createAdminAnnouncement: vi.fn(),
  updateAdminAnnouncement: vi.fn(),
}))

vi.mock('./admin/AdminMetricsTab', () => ({
  AdminMetricsCard: () => <section aria-label="월별 지표 카드" />,
  AdminMetricsTab: () => <section aria-label="월별 지표 조회" />,
}))

beforeEach(() => {
  vi.clearAllMocks()
  window.history.replaceState({}, '', '/admin')
  vi.mocked(listAdminNotifications).mockResolvedValue({ items: [], total: 0, page: 1, size: 20 })
  vi.mocked(listAdminOperations).mockResolvedValue({
    items: [],
    total: 0,
    page: 1,
    size: 20,
    counts: {},
  })
  vi.mocked(listAdminErrorEvents).mockResolvedValue({ items: [], total: 0, page: 1, size: 20 })
  vi.mocked(listAdminFeedback).mockResolvedValue({ items: [], page: 1, size: 20, total: 0 })
  vi.mocked(listAdminWorkspaces).mockResolvedValue(adminWorkspaceListResponse())
  vi.mocked(readAdminWorkspace).mockRejectedValue(new Error('상세 테스트 응답 없음'))
  vi.mocked(listAdminInvoiceRequests).mockResolvedValue({
    items: [],
    page: 1,
    size: 20,
    total: 0,
  })
  vi.mocked(listAdminRetainedTransactions).mockResolvedValue({
    items: [],
    page: 1,
    size: 20,
    total: 0,
  })
  vi.mocked(readAdminErrors).mockResolvedValue({ counts: [], recent: [], provider_failures: [] })
  vi.mocked(listAdminAnnouncements).mockResolvedValue({ items: [] })
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('관리자 메뉴와 탐색', () => {
  const navigation = () => within(screen.getByRole('navigation', { name: '관리자 메뉴' }))

  it('관리 개요와 세 업무를 제공하고 미방문 메뉴 조회를 미룬다', async () => {
    render(<AdminPage />)

    const links = navigation().getAllByRole('link')
    expect(links.map((link) => link.textContent?.trim())).toEqual([
      '관리 개요',
      '월별 지표',
      '처리할 일',
      '메일',
      '세금계산서',
      '워크스페이스',
      '보존 거래',
      '사용자 의견',
      '오류',
      '공지',
    ])
    expect(links[0]).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('heading', { name: '고객 조회' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '처리할 일' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: '월별 지표 카드' })).toBeInTheDocument()
    await waitFor(() => expect(listAdminOperations).toHaveBeenCalled())
    expect(listAdminWorkspaces).not.toHaveBeenCalled()
    expect(listAdminInvoiceRequests).not.toHaveBeenCalled()
    expect(listAdminRetainedTransactions).not.toHaveBeenCalled()
    expect(listAdminNotifications).not.toHaveBeenCalled()
  })

  it('메뉴 링크를 열면 처음으로 목록을 조회하고 제목으로 초점을 옮긴다', async () => {
    const user = userEvent.setup()
    render(<AdminPage />)
    const invoices = navigation().getByRole('link', { name: '세금계산서' })
    expect(invoices).toHaveAttribute('href', '/admin?tab=invoices')

    await user.click(invoices)

    expect(invoices).toHaveAttribute('aria-current', 'page')
    expect(screen.getByRole('heading', { name: '세금계산서', level: 1 })).toHaveFocus()
    await waitFor(() => expect(listAdminInvoiceRequests).toHaveBeenCalled())
  })

  it('요청 처리 초안은 메뉴 왕복 때 유지하고 다른 세금계산서 요청과 섞이지 않는다', async () => {
    const user = userEvent.setup()
    const first = invoiceRequest({
      id: 'invoice-first',
      status: 'requested',
      company_name: '첫 번째 회사',
    })
    const second = invoiceRequest({
      id: 'invoice-second',
      status: 'requested',
      company_name: '두 번째 회사',
    })
    vi.mocked(listAdminInvoiceRequests).mockImplementation(async (params) => {
      const items = [first, second].filter((row) => !params?.id || row.id === params.id)
      return { items, page: 1, size: 20, total: items.length }
    })
    render(<AdminPage />)
    expect(listAdminInvoiceRequests).not.toHaveBeenCalled()

    await user.click(navigation().getByRole('link', { name: '세금계산서' }))
    await user.click(await screen.findByRole('button', { name: /첫 번째 회사, 공급 기간/ }))
    const firstForm = () => within(screen.getByRole('form', { name: /첫 번째 회사 요청 처리/ }))
    await user.selectOptions(firstForm().getByLabelText('처리 결과'), 'rejected')
    await user.type(firstForm().getByLabelText('메모 (선택)'), '공급 기간을 다시 확인해야 합니다.')

    await user.click(navigation().getByRole('link', { name: '메일' }))
    expect(screen.queryByRole('form', { name: /첫 번째 회사 요청 처리/ })).not.toBeInTheDocument()
    await user.click(navigation().getByRole('link', { name: '세금계산서' }))
    expect(new URLSearchParams(window.location.search).get('invoice')).toBe(first.id)
    expect(firstForm().getByLabelText('처리 결과')).toHaveValue('rejected')
    expect(firstForm().getByLabelText('메모 (선택)')).toHaveValue(
      '공급 기간을 다시 확인해야 합니다.',
    )

    await user.click(screen.getByRole('button', { name: '요청 목록으로' }))
    await user.click(await screen.findByRole('button', { name: /두 번째 회사, 공급 기간/ }))
    const secondForm = within(await screen.findByRole('form', { name: /두 번째 회사 요청 처리/ }))
    expect(new URLSearchParams(window.location.search).get('invoice')).toBe(second.id)
    expect(secondForm.getByLabelText('처리 결과')).toHaveValue('issued')
    expect(secondForm.getByLabelText('메모 (선택)')).toHaveValue('')
    expect(handleAdminInvoiceRequest).not.toHaveBeenCalled()
  })

  it('보존 거래의 직접 링크에서 해당 목록만 조회한다', async () => {
    window.history.replaceState({}, '', '/admin?tab=retained-transactions')
    render(<AdminPage />)

    expect(navigation().getByRole('link', { name: '보존 거래' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    await waitFor(() => expect(listAdminRetainedTransactions).toHaveBeenCalled())
    expect(listAdminOperations).not.toHaveBeenCalled()
    expect(listAdminWorkspaces).not.toHaveBeenCalled()
  })

  it('키보드로 메뉴를 탐색하고 선택하며 접이 메뉴 Esc는 실행 버튼에 초점을 되돌린다', async () => {
    const user = userEvent.setup()
    render(<AdminPage />)

    const toggle = screen.getByRole('button', { name: '관리자 메뉴 열기' })
    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    navigation().getByRole('link', { name: '관리 개요' }).focus()
    await user.keyboard('{ArrowRight}')
    expect(navigation().getByRole('link', { name: '월별 지표' })).toHaveFocus()
    expect(navigation().getByRole('link', { name: '관리 개요' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    await user.keyboard('{Escape}')
    expect(toggle).toHaveFocus()
    expect(toggle).toHaveAttribute('aria-expanded', 'false')

    await user.click(toggle)
    navigation().getByRole('link', { name: '관리 개요' }).focus()
    await user.keyboard('{End}{Enter}')
    expect(navigation().getByRole('link', { name: '공지' })).toHaveAttribute('aria-current', 'page')
    await waitFor(() => expect(listAdminAnnouncements).toHaveBeenCalled())
  })

  it('다른 메뉴에 갔다 돌아와도 워크스페이스의 검색 입력이 남는다', async () => {
    const user = userEvent.setup()
    render(<AdminPage />)

    await user.click(navigation().getByRole('link', { name: '워크스페이스' }))
    const search = screen.getByLabelText('이름·소유자 이메일 검색')
    await user.type(search, '복지')
    await user.click(navigation().getByRole('link', { name: '세금계산서' }))
    await user.click(navigation().getByRole('link', { name: '워크스페이스' }))

    expect(new URLSearchParams(window.location.search).get('tab')).toBe('workspaces')
    expect(await screen.findByLabelText('이름·소유자 이메일 검색')).toHaveValue('복지')
  })

  it('이전 링크의 q를 주소에서 제거하고 고객 검색과 뒤로 가기에서 메모리로 복원한다', async () => {
    const user = userEvent.setup()
    const first = 'first@example.invalid'
    const second = 'second@example.invalid'
    window.history.replaceState(
      {},
      '',
      '/admin?tab=workspaces&workspace_page=3&q=' + encodeURIComponent(first),
    )
    render(<AdminPage />)
    const search = () => within(screen.getByRole('search', { name: '고객 검색' }))
    const input = () => search().getByRole('searchbox')

    await waitFor(() =>
      expect(listAdminWorkspaces).toHaveBeenCalledWith(
        expect.objectContaining({ q: first, page: 3 }),
        expect.anything(),
      ),
    )
    expect(window.location.search).not.toContain('q=')
    expect(input()).toHaveValue(first)
    await user.clear(input())
    await user.type(input(), second)
    await user.click(search().getByRole('button', { name: '검색' }))

    await waitFor(() =>
      expect(listAdminWorkspaces).toHaveBeenCalledWith(
        expect.objectContaining({ q: second, page: 1 }),
        expect.anything(),
      ),
    )
    expect(window.location.search).not.toContain('q=')
    expect(JSON.stringify(window.history.state)).not.toMatch(/first|second|example/)
    expect(
      navigation()
        .getAllByRole('link')
        .every((link) => !link.getAttribute('href')?.includes('q=')),
    ).toBe(true)

    window.history.back()
    await waitFor(() => expect(input()).toHaveValue(first))
    expect(window.location.search).toContain('workspace_page=3')
    window.history.forward()
    await waitFor(() => expect(input()).toHaveValue(second))
  })

  it('보존 거래 조회 조건·쪽·선택은 브라우저 뒤로 돌아와도 유지한다', async () => {
    const user = userEvent.setup()
    const transaction = {
      id: 'tx-1',
      type: 'payment',
      occurred_at: null,
      retained_until: '2029-10-11T00:00:00Z',
      payment_id: null,
      environment: null,
      manual_review: true,
    }
    vi.mocked(listAdminRetainedTransactions).mockResolvedValue({
      items: [transaction],
      page: 0,
      size: 20,
      total: 25,
    })
    vi.mocked(getAdminRetainedTransaction).mockResolvedValue({ ...transaction, payload: {} })
    render(<AdminPage />)

    await user.click(navigation().getByRole('link', { name: '보존 거래' }))
    const filter = screen.getByLabelText(/거래 종류 코드/)
    await user.type(filter, 'payment')
    await user.click(screen.getByRole('button', { name: '조회' }))
    await user.click(await screen.findByRole('button', { name: '다음' }))
    expect(await screen.findByText('25건 · 2/2쪽')).toBeVisible()
    await user.click(screen.getByRole('button', { name: '상세 보기' }))
    expect(await screen.findByRole('heading', { name: '보존 거래 상세' })).toBeVisible()
    await user.click(navigation().getByRole('link', { name: '메일' }))

    window.history.back()
    expect(await screen.findByRole('heading', { name: '보존 거래 상세' })).toBeVisible()
    expect(filter).toHaveValue('payment')
    expect(screen.getByText('25건 · 2/2쪽')).toBeVisible()
    expect(screen.getByRole('button', { name: '상세 보기' })).toHaveAttribute(
      'aria-expanded',
      'true',
    )
  })

  it('워크스페이스 선택은 탭을 떠났다 돌아와도 유지하고 상세 뒤로 가기는 같은 행에 초점을 돌린다', async () => {
    const user = userEvent.setup()
    vi.mocked(listAdminWorkspaces).mockResolvedValue(
      adminWorkspaceListResponse({
        items: [
          adminWorkspaceSummary(),
          adminWorkspaceSummary({ workspace_id: 'w2', name: '두 번째' }),
        ],
      }),
    )
    window.history.replaceState({}, '', '/admin?tab=workspaces')
    render(<AdminPage />)
    const select = () => screen.findByRole('combobox', { name: /작업 공간 선택/ })
    await user.selectOptions(await select(), 'w2')
    await user.click(navigation().getByRole('link', { name: '메일' }))
    window.history.back()
    expect(await select()).toHaveValue('w2')

    const manage = () => screen.getByRole('button', { name: /두 번째 관리/ })
    await user.click(manage())
    expect(window.location.search).toContain('workspace=w2')
    window.history.back()
    await waitFor(() => expect(manage()).toHaveFocus())
    expect(await select()).toHaveValue('w2')
  })

  it('상세에서 오류 메뉴를 거친 후 워크스페이스 메뉴는 같은 검색과 페이지의 목록으로 이동한다', async () => {
    const user = userEvent.setup()
    window.history.replaceState(
      {},
      '',
      '/admin?tab=workspaces&workspace=w1&origin=metrics&operation=previous&operation_kind=refund&payment_page=4&workspace_page=3&q=owner',
    )
    render(<AdminPage />)
    expect(screen.getByRole('button', { name: '월별 지표로 돌아가기' })).toBeVisible()
    await user.click(navigation().getByRole('link', { name: '오류' }))
    const menu = navigation().getByRole('link', { name: '워크스페이스' })
    expect(menu).toHaveAttribute('href', '/admin?tab=workspaces&workspace_page=3')
    await user.click(menu)

    expect(await screen.findByLabelText('이름·소유자 이메일 검색')).toHaveValue('owner')
    expect(window.location.search).toBe('?tab=workspaces&workspace_page=3')
    expect(screen.queryByRole('button', { name: /돌아가기/ })).not.toBeInTheDocument()
    expect(listAdminWorkspaces).toHaveBeenCalledWith(
      expect.objectContaining({ q: 'owner', page: 3 }),
      expect.anything(),
    )
  })

  it('작업 큐에서 연 상세에 출발지를 표시하고 그 큐로 돌아갈 수 있다', async () => {
    const user = userEvent.setup()
    window.history.replaceState({}, '', '/admin?tab=operations&operations_kind=refund')
    vi.mocked(listAdminOperations).mockResolvedValue({
      items: [
        {
          id: 'refund-review',
          kind: 'refund',
          state: 'manual_review',
          severity: 2,
          environment: 'toss_live',
          workspace_id: 'w1',
          workspace_name: '고객',
          created_at: null,
          next_action: '결과 재조회',
        },
      ],
      total: 1,
      page: 1,
      size: 20,
      review_count: 1,
      counts: { refund: 1 },
    })
    render(<AdminPage />)
    await user.click(await screen.findByRole('link', { name: '상세 확인' }))
    expect(screen.getByRole('button', { name: '고객 목록 보기' })).toBeVisible()
    await user.click(screen.getByRole('button', { name: '처리할 일로 돌아가기' }))
    expect(await screen.findByRole('heading', { name: '처리할 일', level: 1 })).toBeVisible()
    expect(window.location.search).toBe('?tab=operations&operations_kind=refund')
  })

  it('작업 큐를 다시 열면 최신 목록을 다시 요청한다', async () => {
    const user = userEvent.setup()
    window.history.replaceState({}, '', '/admin?tab=operations')
    render(<AdminPage />)
    expect(await screen.findByText('처리할 일이 없습니다.')).toBeVisible()
    expect(listAdminOperations).toHaveBeenCalledTimes(1)
    await user.click(navigation().getByRole('link', { name: '메일' }))
    vi.mocked(listAdminOperations).mockResolvedValue({
      items: [],
      total: 15,
      review_count: 3,
      page: 1,
      size: 20,
      counts: { refund: 15 },
    })
    await user.click(navigation().getByRole('link', { name: '처리할 일' }))
    expect(await screen.findByText('총 15건')).toBeVisible()
    expect(listAdminOperations).toHaveBeenCalledTimes(2)
  })

  it('작업 상세에서 브라우저 뒤로 가면 목록 필터와 행 초점을 복원한다', async () => {
    const user = userEvent.setup()
    window.history.replaceState({}, '', '/admin?tab=operations&operations_state=manual_review')
    const refund = {
      items: [
        {
          id: 'refund-review',
          kind: 'refund',
          state: 'manual_review',
          severity: 2,
          environment: 'toss_live',
          workspace_id: 'w1',
          workspace_name: '고객',
          created_at: null,
          next_action: '결과 재조회',
        },
      ],
      total: 1,
      page: 1,
      size: 20,
      review_count: 1,
      counts: { refund: 1 },
    }
    let deliver: (value: typeof refund) => void = () => {}
    const delayed = new Promise<typeof refund>((resolve) => {
      deliver = resolve
    })
    vi.mocked(listAdminOperations).mockResolvedValueOnce(refund).mockReturnValueOnce(delayed)
    render(<AdminPage />)
    await user.click(await screen.findByRole('link', { name: '상세 확인' }))
    expect(window.location.search).toContain('operation=refund-review')

    window.history.back()
    await waitFor(() => expect(listAdminOperations).toHaveBeenCalledTimes(2))
    await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()))
    expect(screen.getByRole('heading', { name: '처리할 일', level: 1 })).toHaveFocus()
    deliver(refund)
    await waitFor(() => expect(screen.getByRole('link', { name: '상세 확인' })).toHaveFocus())
    expect(screen.getByLabelText('작업 상태')).toHaveValue('manual_review')
  })
})
