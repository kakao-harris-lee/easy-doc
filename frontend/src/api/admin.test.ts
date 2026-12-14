import { afterEach, expect, it, vi } from 'vitest'
import {
  listAdminErrorEvents,
  listAdminFeedback,
  listAdminInvoiceRequests,
  listAdminNotifications,
  listAdminOperations,
  readAdminMetrics,
  resolveAdminNotification,
  retryAdminNotification,
} from './admin'
import { adminBillingAction, getAdminBillingRequest } from './subscriptions'

afterEach(() => vi.unstubAllGlobals())

function captureRequests(body: unknown = { items: [], page: 1, size: 20, total: 0 }, status = 200) {
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(() =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      }),
    ),
  )
  vi.stubGlobal('fetch', fetch)
  return fetch
}

it('sends feedback and error filters to the server and retains pagination', async () => {
  const fetch = captureRequests()
  await listAdminFeedback({
    publish_intent: 'not_usable',
    max_quality_score: 2,
    from: '2026-10-01T00:00:00Z',
    to: '2026-10-07T00:00:00Z',
    page: 3,
  })
  const feedback = new URL(String(fetch.mock.calls[0]![0]), 'http://localhost')
  expect(Object.fromEntries(feedback.searchParams)).toEqual({
    publish_intent: 'not_usable',
    max_quality_score: '2',
    from: '2026-10-01T00:00:00Z',
    to: '2026-10-07T00:00:00Z',
    page: '3',
    size: '20',
  })
  await listAdminErrorEvents({
    failure_code: 'MODEL_TIMEOUT',
    from: '2026-10-01T00:00:00Z',
    page: 2,
  })
  const errors = new URL(String(fetch.mock.calls[1]![0]), 'http://localhost')
  expect(errors.pathname).toBe('/admin/errors/events')
  expect(errors.searchParams.get('failure_code')).toBe('MODEL_TIMEOUT')
  expect(errors.searchParams.get('page')).toBe('2')
})

it('preserves queue environment and direct notification and invoice target filters', async () => {
  const fetch = captureRequests()
  await listAdminOperations({
    environment: 'toss_test',
    kind: 'notification',
    state: 'manual_review',
    severity: 2,
    page: 2,
  })
  await listAdminNotifications({ id: 93 })
  await listAdminInvoiceRequests({ id: 'invoice-id' })
  expect(String(fetch.mock.calls[0]![0])).toContain('environment=toss_test')
  expect(String(fetch.mock.calls[0]![0])).toContain('severity=2')
  expect(String(fetch.mock.calls[1]![0])).toContain('/admin/notifications?id=93')
  expect(String(fetch.mock.calls[2]![0])).toContain('/admin/invoice-requests?id=invoice-id')
})

it('keeps the review count supplied for the whole filtered queue', async () => {
  captureRequests({
    items: [],
    page: 3,
    size: 20,
    total: 43,
    counts: { payment: 43 },
    review_count: 32,
  })
  await expect(listAdminOperations({ kind: 'payment', page: 3 })).resolves.toMatchObject({
    review_count: 32,
  })
})

it('leaves an unavailable review count unknown for older queue responses', async () => {
  captureRequests({ items: [], page: 2, size: 20, total: 3, counts: { refund: 3 } })
  expect((await listAdminOperations()).review_count).toBeUndefined()
})

it('requests workspace-scoped metrics for the selected month and preserves nullable cost', async () => {
  const workspaceId = '306c521e-ec50-4c78-83c9-b1d0e7cd5f79'
  const month = {
    month: '2026-01',
    paid_krw: 99_000,
    refunded_krw: 0,
    test_paid_krw: 0,
    test_refunded_krw: 0,
    unknown_environment_paid_krw: 1000,
    unknown_environment_refunded_krw: 500,
    consumed: 2.5,
    documents: 1,
    known_cost_usd: null,
    unknown_cost_calls: 3,
  }
  const response = {
    month: '2026-01',
    timezone: 'Asia/Seoul',
    as_of: '2026-01-30T13:45:00Z',
    workspace_id: workspaceId,
    unknown_date_paid_krw: 3000,
    unknown_date_refund_krw: 0,
    test_unknown_date_paid_krw: 1000,
    test_unknown_date_refund_krw: 1000,
    unknown_environment_unknown_date_paid_krw: 5000,
    unknown_environment_unknown_date_refund_krw: 2500,
    months: [month, { ...month, month: '2025-12' }, { ...month, month: '2025-11' }],
    items: [
      {
        workspace_id: workspaceId,
        workspace_name: '예시 작업공간',
        consumed: 2.5,
        documents: 1,
        known_cost_usd: null,
        unknown_cost_calls: 3,
      },
    ],
    page: 1,
    size: 5,
    total: 1,
  }
  const fetch = captureRequests(response)
  const { signal } = new AbortController()
  await expect(
    readAdminMetrics({ month: '2026-01', workspace_id: workspaceId, page: 1, size: 5 }, signal),
  ).resolves.toEqual(response)
  const request = new URL(String(fetch.mock.calls[0]![0]), 'http://localhost')
  expect(request.pathname).toBe('/admin/metrics')
  expect(Object.fromEntries(request.searchParams)).toEqual({
    month: '2026-01',
    workspace_id: workspaceId,
    page: '1',
    size: '5',
  })
  expect(fetch.mock.calls[0]![1]?.signal).toBe(signal)
})

it('omits optional metrics parameters to use the server defaults', async () => {
  const fetch = captureRequests()
  await readAdminMetrics({ month: '2026-01' })
  const request = new URL(String(fetch.mock.calls[0]![0]), 'http://localhost')
  expect(request.pathname).toBe('/admin/metrics')
  expect(Object.fromEntries(request.searchParams)).toEqual({ month: '2026-01' })
})

it('keeps an explicitly empty workspace in the query so the backend rejects that scope', async () => {
  const fetch = captureRequests({ detail: '작업공간을 확인해 주세요' }, 422)
  await expect(readAdminMetrics({ month: '2026-01', workspace_id: '' })).rejects.toMatchObject({
    status: 422,
  })
  const request = new URL(String(fetch.mock.calls[0]![0]), 'http://localhost')
  expect(request.searchParams.get('workspace_id')).toBe('')
})

it.each([
  [401, '인증이 필요합니다'],
  [403, '관리자 권한이 필요합니다'],
  [404, '작업공간을 찾을 수 없습니다'],
  [422, '조회 월을 확인해 주세요'],
])('passes through metrics error %s without supplying fake data', async (status, message) => {
  captureRequests({ detail: message }, status)
  await expect(readAdminMetrics({ month: '2026-01' })).rejects.toMatchObject({ status, message })
})

it('sends the same UUID and revision unchanged for notification recovery', async () => {
  const fetch = captureRequests()
  const command = { operation_id: 'operation-id', expected_revision: 7, reason: '미전달 확인' }
  await resolveAdminNotification(42, { ...command, resolution: 'not_delivered' })
  await retryAdminNotification(42, command)
  await retryAdminNotification(42, command)
  expect(JSON.parse(fetch.mock.calls[0]![1]!.body as string)).toEqual({
    ...command,
    resolution: 'not_delivered',
  })
  expect(fetch.mock.calls[1]![1]!.body as string).toBe(fetch.mock.calls[2]![1]!.body as string)
  expect(String(fetch.mock.calls[2]![0])).toContain('/admin/notifications/42/retry')
})

it('scopes financial request lookup to workspace and includes observed billing revision', async () => {
  const fetch = captureRequests()
  await getAdminBillingRequest('workspace-id', 'operation-id')
  await adminBillingAction('workspace-id', 'stop-renewal', 'operation-id', '고객 요청', 9)
  expect(String(fetch.mock.calls[0]![0])).toContain(
    '/admin/workspaces/workspace-id/billing/requests/operation-id',
  )
  expect(JSON.parse(fetch.mock.calls[1]![1]!.body as string)).toEqual({
    operation_id: 'operation-id',
    reason: '고객 요청',
    expected_revision: 9,
  })
})
