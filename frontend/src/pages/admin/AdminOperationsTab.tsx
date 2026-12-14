import { useEffect, useState } from 'react'
import { listAdminOperations } from '../../api/admin'
import type { AdminOperationItem } from '../../api/adminOperationsTypes'
import { Button } from '../../components/ui/Button'
import { AdminLink } from './AdminLink'
import {
  operationEnvironments,
  operationKinds,
  operationStates,
  operationTarget,
} from './adminOperationPresentation'
import { elapsedOperationMinutes, useAdminOperationClock } from './useAdminOperationClock'
import { adminPageNumber, useAdminQuery } from './useAdminQuery'

const workflowSeverities = new Map([
  ['2', '확인 필요'],
  ['1', '진행 중'],
])

function FilterOptions({
  options,
  current,
  unknown,
}: {
  options: Map<string, string>
  current?: string
  unknown: string
}) {
  return (
    <>
      <option value="">전체</option>
      {current && !options.has(current) && <option value={current}>{unknown}</option>}
      {Array.from(options, ([value, label]) => (
        <option key={value} value={value}>
          {label}
        </option>
      ))}
    </>
  )
}

export function AdminOperationList({
  items,
  label,
  now,
}: {
  items: AdminOperationItem[]
  label: string
  now: number
}) {
  return (
    <ul aria-label={label} className="space-y-2">
      {items.map((item) => {
        const destination = operationTarget(item)
        const occurred = Date.parse(item.created_at ?? '')
        return (
          <li key={`${item.kind}:${item.id}`} className="admin-task-row">
            <div className="min-w-0 space-y-1 break-words">
              <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
                <span className="admin-task-status" data-review={item.severity === 2}>
                  {workflowSeverities.get(String(item.severity)) ?? '우선순위 미상'}
                </span>
                <span>
                  {operationKinds.get(item.kind) ?? '기타 작업'} ·{' '}
                  {operationStates.get(item.state) ?? '상태 미상'} ·{' '}
                  {operationEnvironments.get(item.environment ?? '') ?? '환경 미상'}
                </span>
              </p>
              <p className="font-semibold">
                {item.workspace_name ?? item.workspace_id ?? '고객 정보 없음'}
              </p>
              <p className="text-sm text-muted-foreground">
                {Number.isFinite(occurred) && item.created_at ? (
                  <>
                    <time dateTime={item.created_at}>
                      {new Date(occurred).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })}
                    </time>{' '}
                    · 경과 {elapsedOperationMinutes(occurred, now)}분
                  </>
                ) : (
                  '시각 기록 없음 · 경과 시간 확인 불가'
                )}
              </p>
              <p className="text-sm">다음 조치 · {item.next_action}</p>
            </div>
            {destination && (
              <AdminLink
                className="admin-action-link"
                query={destination}
                data-admin-focus={`operation-${label}-${item.kind}-${item.id}`}
              >
                상세 확인
              </AdminLink>
            )}
          </li>
        )
      })}
    </ul>
  )
}

export function AdminOperationsTab() {
  const [query, update] = useAdminQuery()
  const page = adminPageNumber(query.get('operations_page'))
  const kind = query.get('operations_kind') || undefined
  const state = query.get('operations_state') || undefined
  const environment = query.get('operations_environment') || undefined
  const rawSeverity = query.get('operations_severity')
  const severity = rawSeverity === '1' || rawSeverity === '2' ? Number(rawSeverity) : undefined
  const [refresh, setRefresh] = useState(0)
  const key = JSON.stringify([page, kind, state, environment, severity, refresh])
  function changeFilter(name: string, value: string) {
    update({ [name]: value, operations_page: '1' })
  }
  return (
    <section aria-label="처리할 일" className="space-y-4">
      <p className="text-sm text-muted-foreground">
        작업 건수를 기준으로 확인이 필요한 일과 진행 중인 일을 구분합니다.
      </p>
      <div className="admin-queue-filters">
        <label className="field">
          확인 우선순위
          <select
            value={rawSeverity ?? ''}
            onChange={(event) => changeFilter('operations_severity', event.target.value)}
          >
            <FilterOptions
              options={workflowSeverities}
              current={rawSeverity ?? undefined}
              unknown="우선순위 미상"
            />
          </select>
        </label>
        <label className="field">
          작업 종류
          <select
            value={kind ?? ''}
            onChange={(event) => changeFilter('operations_kind', event.target.value)}
          >
            <FilterOptions options={operationKinds} current={kind} unknown="기타 작업" />
          </select>
        </label>
        <label className="field">
          작업 상태
          <select
            value={state ?? ''}
            onChange={(event) => changeFilter('operations_state', event.target.value)}
          >
            <FilterOptions options={operationStates} current={state} unknown="상태 미상" />
          </select>
        </label>
        <label className="field">
          결제 환경
          <select
            value={environment ?? ''}
            onChange={(event) => changeFilter('operations_environment', event.target.value)}
          >
            <FilterOptions
              options={operationEnvironments}
              current={environment}
              unknown="환경 미상"
            />
          </select>
        </label>
        <Button variant="outline" onClick={() => setRefresh((value) => value + 1)}>
          재조회
        </Button>
      </div>
      <OperationsPage
        key={key}
        page={page}
        kind={kind}
        state={state}
        environment={environment}
        severity={severity}
        onPage={(value) => update({ operations_page: String(value) })}
      />
    </section>
  )
}

function OperationsPage({
  page,
  kind,
  state,
  environment,
  severity,
  onPage,
}: NonNullable<Parameters<typeof listAdminOperations>[0]> & { onPage: (page: number) => void }) {
  const [data, setData] = useState<Awaited<ReturnType<typeof listAdminOperations>> | null>(null)
  const [error, setError] = useState('')
  const { now, updateNow } = useAdminOperationClock(data?.items)
  useEffect(() => {
    const controller = new AbortController()
    listAdminOperations({ page, kind, state, environment, severity }, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) {
          updateNow()
          setData(result)
        }
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setError(error instanceof Error ? error.message : '처리할 일을 불러오지 못했습니다.')
      })
    return () => controller.abort()
  }, [page, kind, state, environment, severity, updateNow])
  if (error) return <p role="alert">{error}</p>
  if (!data) return <p role="status">처리할 일을 불러오는 중입니다…</p>
  return (
    <>
      <p className="font-semibold">총 {data.total.toLocaleString('ko-KR')}건</p>
      <ul
        aria-label="작업 종류별 집계"
        className="flex flex-wrap gap-x-3 gap-y-1 text-sm text-muted-foreground"
      >
        {Object.entries(data.counts).map(([kind, count]) => (
          <li key={kind}>
            {operationKinds.get(kind) ?? '기타 작업'} {count.toLocaleString('ko-KR')}건
          </li>
        ))}
      </ul>
      {data.items.length === 0 ? (
        <p className="admin-empty">처리할 일이 없습니다.</p>
      ) : (
        <AdminOperationList items={data.items} label="작업 목록" now={now} />
      )}
      <nav aria-label="처리할 일 페이지" className="flex items-center gap-3">
        <Button disabled={data.page <= 1} onClick={() => onPage(data.page - 1)}>
          이전
        </Button>
        <span>{data.page}쪽</span>
        <Button
          disabled={data.page * data.size >= data.total}
          onClick={() => onPage(data.page + 1)}
        >
          다음
        </Button>
      </nav>
    </>
  )
}
