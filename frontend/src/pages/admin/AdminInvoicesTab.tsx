import { Fragment, useEffect, useId, useRef, useState } from 'react'
import type { FormEvent } from 'react'

import { ApiError } from '../../api/client'
import { handleAdminInvoiceRequest, listAdminInvoiceRequests } from '../../api/admin'
import type { InvoiceRequestResponse, InvoiceRequestStatus } from '../../api/types'
import { useAdminQuery, adminPageNumber } from './useAdminQuery'
import { Button } from '../../components/ui/Button'
import { Badge } from '../../components/ui/Badge'
import './adminSecondaryTabs.css'

const PAGE_SIZE = 20

const LIST_ERROR_MESSAGE = '세금계산서 요청 목록을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.'
const HANDLE_ERROR_MESSAGE = '세금계산서 요청을 처리하지 못했습니다. 잠시 후 다시 시도해 주세요.'

/** 상태 필터 값 — `undefined`는 「전체」다(계약 `status` 파라미터 생략과 같다). */
type StatusFilter = InvoiceRequestStatus | 'all'

const STATUS_LABEL: Record<string, string> = {
  requested: '요청됨',
  issued: '발급됨',
  rejected: '거절됨',
}

/** 처리 폼이 관리하는 입력값. */
interface HandleFormState {
  status: 'issued' | 'rejected'
  note: string
}

function defaultHandleFormState(): HandleFormState {
  return { status: 'issued', note: '' }
}

/**
 * 요청 한 건의 처리 폼 — 발급·거절 + 메모.
 *
 * 이미 처리된 요청(`requested`가 아닌 요청)에는 폼을 그리지 않는다 — 서버가 409로
 * 거절할 조작을 화면이 먼저 걸러 헛된 왕복을 줄인다.
 */
function HandleForm({
  request,
  onHandled,
  onReconcile,
}: {
  request: InvoiceRequestResponse
  onReconcile: (message: string) => void
  onHandled: (handled: InvoiceRequestResponse) => void
}) {
  const [form, setForm] = useState<HandleFormState>(defaultHandleFormState)
  const [submitting, setSubmitting] = useState(false)
  const submitLock = useRef(false)
  const [error, setError] = useState<string | null>(null)

  const statusId = useId()
  const noteId = useId()

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (submitLock.current) return
    submitLock.current = true
    setError(null)
    setSubmitting(true)
    try {
      const handled = await handleAdminInvoiceRequest(request.id, {
        status: form.status,
        note: form.note.trim() === '' ? null : form.note,
      })
      onHandled(handled)
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : HANDLE_ERROR_MESSAGE)
      onReconcile(caught instanceof ApiError ? caught.message : HANDLE_ERROR_MESSAGE)
    } finally {
      submitLock.current = false
      setSubmitting(false)
    }
  }

  return (
    <form
      className="flex flex-wrap items-end gap-3 rounded-[10px] border border-border p-3"
      // 같은 상호로 기간이 다른 요청이 여러 건 나란히 나올 수 있다 — 상호만으로는
      // 어떤 요청의 폼인지 구분되지 않으므로 기간을 이름에 싣는다.
      aria-label={`${request.company_name} 요청 처리 (${request.period_from}~${request.period_to})`}
      onSubmit={(event) => void handleSubmit(event)}
    >
      {error !== null && (
        <p className="form-error basis-full" role="alert">
          {error}
        </p>
      )}

      <p className="basis-full text-sm text-muted-foreground">
        공급 기간 {request.period_from} ~ {request.period_to}의 처리 결과를 기록합니다.
      </p>
      <div className="field">
        <label htmlFor={statusId}>처리 결과</label>
        <select
          id={statusId}
          disabled={submitting}
          value={form.status}
          onChange={(event) =>
            setForm((current) => ({
              ...current,
              status: event.target.value as HandleFormState['status'],
            }))
          }
        >
          <option value="issued">발급</option>
          <option value="rejected">거절</option>
        </select>
      </div>

      <div className="field">
        <label htmlFor={noteId}>메모 (선택)</label>
        <input
          id={noteId}
          disabled={submitting}
          type="text"
          maxLength={500}
          value={form.note}
          onChange={(event) => setForm((current) => ({ ...current, note: event.target.value }))}
        />
      </div>

      <Button type="submit" loading={submitting}>
        {submitting
          ? '처리하는 중…'
          : form.status === 'issued'
            ? '발급 완료로 기록'
            : '거절로 기록'}
      </Button>
    </form>
  )
}

/** 「세금계산서」 탭 — 상태 필터·목록·처리 (어드민 최소, 계약 2.25.0). */
export function AdminInvoicesTab() {
  const [query, updateQuery] = useAdminQuery()
  const requestedStatus = query.get('invoice_status') ?? 'requested'
  const statusFilter: StatusFilter = ['requested', 'issued', 'rejected', 'all'].includes(
    requestedStatus,
  )
    ? (requestedStatus as StatusFilter)
    : 'requested'
  const page = query.get('invoice') ? 1 : adminPageNumber(query.get('invoice_page'))
  const selected = query.get('invoice')
  const setPage = (value: number) => updateQuery({ invoice_page: String(value) })
  const setStatusFilter = (value: StatusFilter) =>
    updateQuery({ invoice_status: value, invoice_page: '1', invoice: undefined })
  const [items, setItems] = useState<InvoiceRequestResponse[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [statusMessage, setStatusMessage] = useState<string | null>(null)
  const [reloadToken, setReloadToken] = useState(0)
  const handledRequests = useRef(new Map<string, InvoiceRequestResponse>())

  const filterId = useId()

  // 필터·쪽·새로고침 신호가 바뀌었는지 렌더 중에 잰다("렌더 중 상태 조정" 패턴) —
  // effect 안에서 곧바로 setLoading(true)를 부르면 안 된다는 규칙을 지킨다.
  const queryKey = `${statusFilter}|${page}|${reloadToken}|${selected}`
  const [renderedQueryKey, setRenderedQueryKey] = useState(queryKey)
  if (renderedQueryKey !== queryKey) {
    setRenderedQueryKey(queryKey)
    setLoading(true)
  }

  useEffect(() => {
    const controller = new AbortController()
    listAdminInvoiceRequests(
      {
        id: selected || undefined,
        status: selected || statusFilter === 'all' ? undefined : statusFilter,
        page,
        size: PAGE_SIZE,
      },
      controller.signal,
    )
      .then((response) => {
        if (controller.signal.aborted) return
        // A successful command is authoritative if the immediate list read still shows a pending row.
        const reconciled = response.items.flatMap((item) => {
          const handled =
            item.status === 'requested' ? handledRequests.current.get(item.id) : undefined
          if (!handled) return [item]
          return selected || statusFilter === 'all' || statusFilter === handled.status
            ? [handled]
            : []
        })
        setItems(reconciled)
        setTotal(response.total)
        setError(null)
      })
      .catch((caught: unknown) => {
        if (
          controller.signal.aborted ||
          (caught instanceof DOMException && caught.name === 'AbortError')
        ) {
          return
        }
        setError(caught instanceof ApiError ? caught.message : LIST_ERROR_MESSAGE)
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [statusFilter, page, reloadToken, selected])

  function handleHandled(handled: InvoiceRequestResponse): void {
    handledRequests.current.set(handled.id, handled)
    setStatusMessage(
      `‘${handled.company_name}’ 요청을 ${STATUS_LABEL[handled.status] ?? handled.status} 처리했습니다.`,
    )
    setReloadToken((token) => token + 1)
  }

  const hasMore = page * PAGE_SIZE < total

  return (
    <div className="admin-secondary-tab flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">
        상호와 공급 기간으로 요청을 확인하세요. 요청 중인 건에만 발급 또는 거절을 기록할 수
        있습니다.
      </p>
      <div className="field max-w-xs">
        <label htmlFor={filterId}>상태</label>
        <select
          id={filterId}
          value={statusFilter}
          onChange={(event) => {
            setStatusMessage(null)
            setStatusFilter(event.target.value as StatusFilter)
          }}
        >
          <option value="requested">요청됨</option>
          <option value="issued">발급됨</option>
          <option value="rejected">거절됨</option>
          <option value="all">전체</option>
        </select>
      </div>

      {selected && (
        <Button
          variant="outline"
          className="self-start"
          onClick={() => updateQuery({ invoice: undefined })}
        >
          요청 목록으로
        </Button>
      )}

      {statusMessage !== null && (
        <p className="form-success" role="status">
          {statusMessage}
        </p>
      )}

      {error !== null && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {error !== null && (
        <Button
          variant="outline"
          className="self-start"
          onClick={() => setReloadToken((token) => token + 1)}
        >
          목록 다시 조회
        </Button>
      )}

      {loading && (
        <p className="py-6 text-center text-sm text-primary" role="status">
          불러오는 중입니다…
        </p>
      )}

      {!loading && error === null && (
        <div className="flex flex-col gap-4">
          <div className="admin-secondary-card">
            <div
              className="admin-secondary-table"
              role="region"
              aria-label="세금계산서 요청 표"
              // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- 키보드로 가로 스크롤하는 표입니다.
              tabIndex={0}
            >
              <table className="usage-table">
                <caption>세금계산서 요청 목록입니다.</caption>
                <thead>
                  <tr>
                    <th scope="col">상호</th>
                    <th scope="col">공급 기간</th>
                    <th scope="col">상태</th>
                    <th scope="col">다음 행동</th>
                  </tr>
                </thead>
                <tbody>
                  {items.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="text-muted-foreground">
                        요청이 없습니다.
                      </td>
                    </tr>
                  ) : (
                    items.map((item) => (
                      <Fragment key={item.id}>
                        <tr>
                          <th scope="row">
                            <button
                              className="admin-secondary-link"
                              data-admin-focus={`invoice:${item.id}`}
                              aria-label={`${item.company_name}, 공급 기간 ${item.period_from} ~ ${item.period_to}`}
                              aria-expanded={selected === item.id}
                              onClick={() =>
                                updateQuery({ invoice: selected === item.id ? undefined : item.id })
                              }
                            >
                              {item.company_name}
                            </button>
                          </th>
                          <td>
                            {item.period_from} ~ {item.period_to}
                          </td>
                          <td>
                            <Badge
                              tone={
                                item.status === 'requested'
                                  ? 'warning'
                                  : item.status === 'issued'
                                    ? 'success'
                                    : 'neutral'
                              }
                            >
                              {STATUS_LABEL[item.status] ?? '상태 미상'}
                            </Badge>
                          </td>
                          <td>
                            {item.status === 'requested' ? '발급·거절 검토' : '처리 결과 확인'}
                          </td>
                        </tr>
                        {selected === item.id && (
                          <tr>
                            <td colSpan={4}>
                              <section
                                aria-label={`${item.company_name} 요청 상세`}
                                className="space-y-2 p-3"
                              >
                                <p>
                                  상호: {item.company_name} · 사업자번호: {item.business_number}
                                </p>
                                <p>
                                  공급 기간: {item.period_from} ~ {item.period_to} · 요청 시각:{' '}
                                  {new Date(item.requested_at).toLocaleString('ko-KR')}
                                </p>
                                <p>담당자 이메일: {item.contact_email}</p>
                                <p>
                                  대표자: {item.representative_name} · 주소: {item.address}
                                </p>
                                <p>
                                  처리 메모: {item.operator_note ?? '없음'} · 처리 시각:{' '}
                                  {item.handled_at
                                    ? new Date(item.handled_at).toLocaleString('ko-KR')
                                    : '미처리'}
                                </p>
                                {item.status === 'requested' && (
                                  <HandleForm
                                    request={item}
                                    onHandled={handleHandled}
                                    onReconcile={(message) => {
                                      setStatusMessage(message)
                                      setReloadToken((n) => n + 1)
                                    }}
                                  />
                                )}
                              </section>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="mt-4 flex items-center justify-between gap-3">
              <Button
                type="button"
                variant="outline"
                onClick={() => setPage(Math.max(1, page - 1))}
                disabled={page <= 1}
              >
                이전
              </Button>
              <span className="text-sm text-muted-foreground">{page}쪽</span>
              <Button
                type="button"
                variant="outline"
                onClick={() => setPage(page + 1)}
                disabled={!hasMore}
              >
                다음
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
