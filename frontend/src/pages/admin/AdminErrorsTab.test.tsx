import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { listAdminErrorEvents, readAdminErrors } from '../../api/admin'
import { ApiError } from '../../api/client'
import {
  adminErrorItem,
  adminErrorsResponse,
  adminFailureCount,
  adminProviderFailureCount,
} from '../../test/factories'
import { AdminErrorsTab } from './AdminErrorsTab'

vi.mock('../../api/admin', () => ({
  listAdminErrorEvents: vi.fn(),
  readAdminErrors: vi.fn(),
}))

beforeEach(() => {
  window.history.replaceState({}, '', '/admin')
  vi.mocked(readAdminErrors).mockReset()
  vi.mocked(listAdminErrorEvents).mockResolvedValue({ items: [], total: 0, page: 1, size: 20 })
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('AdminErrorsTab — 오류 (어드민 최소, 계약 2.25.0)', () => {
  it('이번 달 기본값으로 코드별 건수와 최근 목록을 보여준다', async () => {
    vi.mocked(readAdminErrors).mockResolvedValue(
      adminErrorsResponse({
        counts: [adminFailureCount({ failure_code: 'llm_error', count: 3 })],
        recent: [adminErrorItem({ id: 'c1', failure_code: 'llm_error' })],
      }),
    )

    render(<AdminErrorsTab />)

    vi.mocked(listAdminErrorEvents).mockResolvedValue({
      items: [
        {
          conversion_id: 'c1',
          workspace_id: 'w1',
          failure_code: 'llm_error',
          created_at: '2026-10-01T00:00:00Z',
        },
      ],
      total: 1,
      page: 1,
      size: 20,
    })
    // 코드별 건수 표와 최근 목록 표 둘 다 'llm_error'를 담는다.
    await waitFor(() => expect(screen.getAllByText('llm_error')).toHaveLength(2))
    expect(screen.getByText('3')).toBeInTheDocument()
    expect(vi.mocked(readAdminErrors)).toHaveBeenCalledWith({}, expect.anything())
  })

  it('llm_calls provider 실패도 failure_class별 건수 표로 보여준다 (계약 2.26.0)', async () => {
    vi.mocked(readAdminErrors).mockResolvedValue(
      adminErrorsResponse({
        provider_failures: [
          adminProviderFailureCount({ failure_class: 'LlmProviderException', count: 5 }),
        ],
      }),
    )

    render(<AdminErrorsTab />)

    expect(await screen.findByText('LlmProviderException')).toBeInTheDocument()
    expect(screen.getByText('5')).toBeInTheDocument()
  })

  it('직접 입력으로 바꾸고 두 날짜를 채우면 그 기간으로 조회한다', async () => {
    const user = userEvent.setup()
    vi.mocked(readAdminErrors).mockResolvedValue(adminErrorsResponse())

    render(<AdminErrorsTab />)
    await waitFor(() => expect(vi.mocked(readAdminErrors)).toHaveBeenCalledTimes(1))

    await user.click(screen.getByRole('radio', { name: '직접 입력' }))
    await user.type(screen.getByLabelText('시작일'), '2026-08-01')
    await user.type(screen.getByLabelText('종료일'), '2026-08-31')

    await waitFor(() =>
      expect(vi.mocked(readAdminErrors)).toHaveBeenLastCalledWith(
        { from: '2026-08-01', to: '2026-08-31' },
        expect.anything(),
      ),
    )
  })

  it('직접 입력으로 바꿨는데 날짜가 하나만 채워지면 빈 패널 대신 안내를 보여준다', async () => {
    const user = userEvent.setup()
    vi.mocked(readAdminErrors).mockResolvedValue(adminErrorsResponse())

    render(<AdminErrorsTab />)
    await waitFor(() => expect(vi.mocked(readAdminErrors)).toHaveBeenCalledTimes(1))

    await user.click(screen.getByRole('radio', { name: '직접 입력' }))
    await user.type(screen.getByLabelText('시작일'), '2026-08-01')

    expect(screen.getByText('시작일과 종료일을 모두 입력하면 조회합니다.')).toBeInTheDocument()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    // 두 날짜가 다 채워지기 전에는 서버를 다시 부르지 않는다.
    expect(vi.mocked(readAdminErrors)).toHaveBeenCalledTimes(1)
  })

  it('실패가 없으면 안내 문구를 보여준다', async () => {
    vi.mocked(readAdminErrors).mockResolvedValue(
      adminErrorsResponse({ counts: [], recent: [], provider_failures: [] }),
    )

    render(<AdminErrorsTab />)

    expect(await screen.findAllByText('이 기간에 실패한 변환이 없습니다.')).toHaveLength(1)
    expect(screen.getByText('이 기간에 실패한 LLM 호출이 없습니다.')).toBeInTheDocument()
  })

  it('조회가 실패하면 서버 문구를 보여준다', async () => {
    vi.mocked(readAdminErrors).mockRejectedValue(new ApiError(403, '관리자 권한이 필요합니다'))

    render(<AdminErrorsTab />)

    expect(await screen.findByText('관리자 권한이 필요합니다')).toBeInTheDocument()
  })
})

it('제공자 호출 실패를 구분하고 집계에 없는 오류 코드로도 목록을 필터링한다', async () => {
  const user = userEvent.setup()
  vi.mocked(readAdminErrors).mockResolvedValue(adminErrorsResponse())
  render(<AdminErrorsTab />)
  expect(await screen.findByRole('heading', { name: '최종 변환 실패' })).toBeVisible()
  expect(screen.getByRole('heading', { name: '제공자 호출 실패' })).toBeVisible()
  await user.type(screen.getByLabelText('오류 코드'), 'LegacyFailure')
  await user.click(screen.getByRole('button', { name: '필터 적용' }))
  await waitFor(() =>
    expect(listAdminErrorEvents).toHaveBeenLastCalledWith(
      expect.objectContaining({ failure_code: 'LegacyFailure', page: 1 }),
      expect.any(AbortSignal),
    ),
  )
  expect(readAdminErrors).toHaveBeenCalledTimes(1)
})

it('다른 작업공간의 오류에서 이전 고객의 환불 상세 조건을 이어받지 않는다', async () => {
  window.history.replaceState(
    {},
    '',
    '/admin?tab=errors&workspace=customer-a&operation=refund-a&operation_kind=refund&origin=metrics&month=2026-10&workspace_page=4&credit_page=3&credit_kind=consumption&payment_page=2&errors_code=LegacyFailure',
  )
  vi.mocked(readAdminErrors).mockResolvedValue(adminErrorsResponse())
  vi.mocked(listAdminErrorEvents).mockResolvedValue({
    items: [
      {
        conversion_id: 'conversion-b',
        workspace_id: 'customer-b',
        failure_code: 'LegacyFailure',
        created_at: '2026-10-01T00:00:00Z',
      },
    ],
    total: 1,
    page: 1,
    size: 20,
  })

  render(<AdminErrorsTab />)
  const target = await screen.findByRole('link', { name: 'customer-b' })
  await userEvent.click(target)

  const expected = { tab: 'workspaces', workspace: 'customer-b', errors_code: 'LegacyFailure' }
  expect(Object.fromEntries(new URLSearchParams(window.location.search))).toEqual(expected)
  expect(Object.fromEntries(new URL((target as HTMLAnchorElement).href).searchParams)).toEqual(
    expected,
  )
})
