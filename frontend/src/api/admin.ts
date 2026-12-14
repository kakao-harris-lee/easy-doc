import { requestJson } from './client'
import type { AdminMetrics } from './adminMonthlyTypes'
import type {
  AdminComplaintDecisionRequest,
  AdminCreditAdjustmentRequest,
  AdminErrorsResponse,
  AdminInvoiceRequestHandleRequest,
  AdminInvoiceRequestListResponse,
  AdminRefundDecisionRequest,
  AdminRetainedTransactionDetail,
  AdminRetainedTransactionListResponse,
  AdminWorkspaceDetailResponse,
  AdminWorkspaceListResponse,
  AnnouncementCreateRequest,
  AnnouncementListResponse,
  AnnouncementResponse,
  AnnouncementUpdateRequest,
  InvoiceRequestResponse,
  InvoiceRequestStatus,
  WorkspaceCreditsResponse,
} from './types'

export type { AdminMetricMonth, AdminMetrics, AdminWorkspaceMetric } from './adminMonthlyTypes'

export type {
  AdminComplaintDecisionRequest,
  AdminRefundDecisionRequest,
  AdminRetainedTransactionDecision,
  AdminRetainedTransaction,
  AdminRetainedTransactionDetail,
  AdminRetainedTransactionListResponse,
} from './types'

/**
 * GET /admin/workspaces — 워크스페이스를 검색한다.
 *
 * `q`는 이름·소유자 이메일 부분 일치(대소문자 무시), 생략하면 전체다. 페이지 기본 1,
 * 크기 기본 20·최대 100.
 */
export function listAdminWorkspaces(
  params: { q?: string; page?: number; size?: number; month?: string } = {},
  signal?: AbortSignal,
): Promise<AdminWorkspaceListResponse> {
  const query = new URLSearchParams()
  if (params.month) query.set('month', params.month)
  if (params.q !== undefined && params.q !== '') {
    query.set('q', params.q)
  }
  if (params.page !== undefined) {
    query.set('page', String(params.page))
  }
  if (params.size !== undefined) {
    query.set('size', String(params.size))
  }
  const suffix = query.size > 0 ? `?${query.toString()}` : ''
  return requestJson<AdminWorkspaceListResponse>(`/admin/workspaces${suffix}`, { signal })
}

/** 보존 거래의 안전한 메타데이터를 기간·종류별로 조회한다. */
export function listAdminRetainedTransactions(
  params: {
    page?: number
    size?: number
    type?: string
    from?: string
    to?: string
  } = {},
  signal?: AbortSignal,
): Promise<AdminRetainedTransactionListResponse> {
  const query = new URLSearchParams()
  query.set('page', String(params.page ?? 0))
  query.set('size', String(params.size ?? 20))
  if (params.type) query.set('type', params.type)
  if (params.from) query.set('from', params.from)
  if (params.to) query.set('to', params.to)
  return requestJson<AdminRetainedTransactionListResponse>(
    `/admin/retained-transactions?${query.toString()}`,
    { signal },
  )
}

/** 보존 거래 한 건의 선별된 payload를 읽는다. 카드 원문·인증값은 서버가 반환하지 않는다. */
export function getAdminRetainedTransaction(
  id: string,
  signal?: AbortSignal,
): Promise<AdminRetainedTransactionDetail> {
  return requestJson<AdminRetainedTransactionDetail>(`/admin/retained-transactions/${id}`, {
    signal,
  })
}

/** 환불 판단을 기록한다. 실제 결제 환불은 기존 billing refund API가 별도로 담당한다. */
export function postAdminRefundDecision(
  id: string,
  request: AdminRefundDecisionRequest,
): Promise<AdminRetainedTransactionDetail> {
  return requestJson<AdminRetainedTransactionDetail>(
    `/admin/retained-transactions/${id}/refund-decision`,
    { method: 'POST', body: request },
  )
}

/** 소비자 불만 판단을 기록한다. 이 API는 외부 결제·계정 상태를 변경하지 않는다. */
export function postAdminComplaintDecision(
  id: string,
  request: AdminComplaintDecisionRequest,
): Promise<AdminRetainedTransactionDetail> {
  return requestJson<AdminRetainedTransactionDetail>(
    `/admin/retained-transactions/${id}/complaint-decision`,
    { method: 'POST', body: request },
  )
}

/**
 * GET /admin/workspaces/{workspace_id} — 워크스페이스 상세를 읽는다.
 *
 * 요약 + 최근 거래 50건 + 세금계산서 요청 + 최근 변환 20건(본문·프롬프트 없음). 없으면
 * 404다(관리자 전용이라 존재 은닉이 아니라 진짜 404).
 */
export function readAdminWorkspace(
  workspaceId: string,
  signal?: AbortSignal,
): Promise<AdminWorkspaceDetailResponse> {
  return requestJson<AdminWorkspaceDetailResponse>(`/admin/workspaces/${workspaceId}`, { signal })
}

/**
 * POST /admin/workspaces/{workspace_id}/credits — 워크스페이스 크레딧을 수동으로
 * 조정한다. 0이 아닌 0.1 단위, 필수 메모와 operation_id 및 확인한 계정 상태를 보낸다.
 * 같은 작업 식별자는 같은 요청 재시도에만 사용한다. 현재 상태가 달라지면 409다.
 * 회수는 가용량을 넘을 수 없고, refund는 양수인 크레딧 복구에만 사용한다.
 */
export function adjustAdminWorkspaceCredits(
  workspaceId: string,
  request: AdminCreditAdjustmentRequest,
): Promise<WorkspaceCreditsResponse> {
  return requestJson<WorkspaceCreditsResponse>(`/admin/workspaces/${workspaceId}/credits`, {
    method: 'POST',
    body: request,
  })
}

/**
 * GET /admin/invoice-requests — 워크스페이스를 가로질러 전체 세금계산서 요청을
 * 조회한다. `status`(선택)로 좁힐 수 있다. 최신순.
 */
export function listAdminInvoiceRequests(
  params: { status?: InvoiceRequestStatus; page?: number; size?: number; id?: string } = {},
  signal?: AbortSignal,
): Promise<AdminInvoiceRequestListResponse> {
  const query = new URLSearchParams()
  if (params.id) query.set('id', params.id)
  if (params.status !== undefined) {
    query.set('status', params.status)
  }
  if (params.page !== undefined) {
    query.set('page', String(params.page))
  }
  if (params.size !== undefined) {
    query.set('size', String(params.size))
  }
  const suffix = query.size > 0 ? `?${query.toString()}` : ''
  return requestJson<AdminInvoiceRequestListResponse>(`/admin/invoice-requests${suffix}`, {
    signal,
  })
}

/**
 * POST /admin/invoice-requests/{id}/handle — 세금계산서 요청을 발급·거절 처리한다.
 *
 * `InvoiceRequestService.handle`(운영 프로필과 같은 유스케이스)을 재사용한다 —
 * `status`는 `issued`·`rejected`만 허용한다. 처리된 요청에 호출한 관리자의
 * `handled_by`가 남고, 요청자에게 상태 안내 메일이 최선 노력으로 간다.
 */
export function handleAdminInvoiceRequest(
  id: string,
  request: AdminInvoiceRequestHandleRequest,
): Promise<InvoiceRequestResponse> {
  return requestJson<InvoiceRequestResponse>(`/admin/invoice-requests/${id}/handle`, {
    method: 'POST',
    body: request,
  })
}

/**
 * GET /admin/errors — 기간 내 실패한 변환을 코드별로 집계한다.
 *
 * `from`·`to`(생략 시 이번 달 1일~오늘, `readWorkspaceUsage`와 같은 기본값·범위 규칙)
 * 안의 `failed` 변환. **본문·프롬프트는 어디에도 없다.**
 */
export function readAdminErrors(
  params: { from?: string; to?: string } = {},
  signal?: AbortSignal,
): Promise<AdminErrorsResponse> {
  const query = new URLSearchParams()
  if (params.from !== undefined) {
    query.set('from', params.from)
  }
  if (params.to !== undefined) {
    query.set('to', params.to)
  }
  const suffix = query.size > 0 ? `?${query.toString()}` : ''
  return requestJson<AdminErrorsResponse>(`/admin/errors${suffix}`, { signal })
}

/** GET /admin/announcements — 공지 전체(활성·비활성)를 최신순으로 조회한다. */
export function listAdminAnnouncements(signal?: AbortSignal): Promise<AnnouncementListResponse> {
  return requestJson<AnnouncementListResponse>('/admin/announcements', { signal })
}

/**
 * POST /admin/announcements — 공지를 만든다. `body`는 필수, 정규화 후(제어문자 제거 +
 * 앞뒤 공백 제거) 500자 이하다. 새로 만든 공지는 항상 `active: true`다.
 */
export function createAdminAnnouncement(
  request: AnnouncementCreateRequest,
): Promise<AnnouncementResponse> {
  return requestJson<AnnouncementResponse>('/admin/announcements', {
    method: 'POST',
    body: request,
  })
}

/**
 * PATCH /admin/announcements/{id} — 공지를 수정한다. `body`·`active` 둘 다 선택 —
 * 준 필드만 바꾼다(명시적 `null`은 생략과 같다).
 */
export function updateAdminAnnouncement(
  id: string,
  request: AnnouncementUpdateRequest,
): Promise<AnnouncementResponse> {
  return requestJson<AnnouncementResponse>(`/admin/announcements/${id}`, {
    method: 'PATCH',
    body: request,
  })
}

/** 검증된 관리자만 자유 의견을 읽는다. */
export function listAdminFeedback(
  params: {
    page?: number
    size?: number
    publish_intent?: import('./types').PublishIntent
    max_quality_score?: number
    from?: string
    to?: string
  } = {},
  signal?: AbortSignal,
): Promise<import('./types').AdminFeedbackListResponse> {
  const query = new URLSearchParams({
    page: String(params.page ?? 1),
    size: String(params.size ?? 20),
  })
  if (params.publish_intent !== undefined)
    query.set('publish_intent', String(params.publish_intent))
  if (params.max_quality_score !== undefined)
    query.set('max_quality_score', String(params.max_quality_score))
  if (params.from) query.set('from', params.from)
  if (params.to) query.set('to', params.to)
  return requestJson('/admin/feedback?' + query.toString(), { signal })
}

function adminQuery(params: Record<string, string | number | undefined>): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') query.set(key, String(value))
  }
  return query.size ? `?${query}` : ''
}

export function readAdminMetrics(
  {
    month,
    workspace_id,
    page,
    size,
  }: { month: string; workspace_id?: string; page?: number; size?: number },
  signal?: AbortSignal,
): Promise<AdminMetrics> {
  const query = new URLSearchParams({ month })
  if (workspace_id !== undefined) query.set('workspace_id', workspace_id)
  if (page !== undefined) query.set('page', String(page))
  if (size !== undefined) query.set('size', String(size))
  return requestJson<AdminMetrics>(`/admin/metrics?${query}`, { signal })
}

export function listAdminOperations(
  params: {
    kind?: string
    state?: string
    environment?: string
    severity?: number
    page?: number
    size?: number
  } = {},
  signal?: AbortSignal,
) {
  return requestJson<import('./adminOperationsTypes').AdminOperationsResponse>(
    `/admin/operations${adminQuery(params)}`,
    { signal },
  )
}

export function listAdminNotifications(
  params: {
    state?: string
    environment?: string
    event_type?: string
    page?: number
    size?: number
    id?: number
  } = {},
  signal?: AbortSignal,
) {
  return requestJson<
    import('./adminOperationsTypes').AdminPageResult<
      import('./adminOperationsTypes').AdminNotification
    >
  >(`/admin/notifications${adminQuery(params)}`, { signal })
}

export function resolveAdminNotification(
  id: number,
  request: import('./adminOperationsTypes').AdminNotificationCommand & {
    resolution: 'delivered' | 'not_delivered'
  },
) {
  return requestJson<import('./adminOperationsTypes').AdminNotification>(
    `/admin/notifications/${id}/resolve`,
    {
      method: 'POST',
      body: request,
    },
  )
}

export function retryAdminNotification(
  id: number,
  request: import('./adminOperationsTypes').AdminNotificationCommand,
) {
  return requestJson<import('./adminOperationsTypes').AdminNotification>(
    `/admin/notifications/${id}/retry`,
    {
      method: 'POST',
      body: request,
    },
  )
}

export function listAdminErrorEvents(
  params: { failure_code?: string; from?: string; to?: string; page?: number; size?: number } = {},
  signal?: AbortSignal,
) {
  return requestJson<
    import('./adminOperationsTypes').AdminPageResult<
      import('./adminOperationsTypes').AdminErrorEvent
    >
  >(`/admin/errors/events${adminQuery(params)}`, { signal })
}

export function readAdminMonthlySummary(workspaceId: string, month: string, signal?: AbortSignal) {
  return requestJson<import('./adminMonthlyTypes').AdminMonthlySummary>(
    `/admin/workspaces/${workspaceId}/monthly-summary?${new URLSearchParams({ month })}`,
    { signal },
  )
}
export function readAdminMonthlyHistory(workspaceId: string, year: number, signal?: AbortSignal) {
  return requestJson<import('./adminMonthlyTypes').AdminMonthlyHistory>(
    `/admin/workspaces/${workspaceId}/monthly-history?year=${year}`,
    { signal },
  )
}
export function listAdminCreditTransactions(
  workspaceId: string,
  params: { month: string; page: number; size?: number; kind?: string },
  signal?: AbortSignal,
) {
  const query = new URLSearchParams({
    month: params.month,
    page: String(params.page),
    size: String(params.size ?? 20),
  })
  if (params.kind) query.set('kind', params.kind)
  return requestJson<
    import('./adminMonthlyTypes').AdminReportPage<import('./adminMonthlyTypes').AdminCreditEvent>
  >(`/admin/workspaces/${workspaceId}/credit-transactions?${query}`, { signal })
}
export function listAdminPayments(
  workspaceId: string,
  params: { month: string; page: number; size?: number },
  signal?: AbortSignal,
) {
  const query = new URLSearchParams({
    month: params.month,
    page: String(params.page),
    size: String(params.size ?? 20),
  })
  return requestJson<
    import('./adminMonthlyTypes').AdminReportPage<import('./adminMonthlyTypes').AdminPaymentEvent>
  >(`/admin/workspaces/${workspaceId}/payments?${query}`, { signal })
}
