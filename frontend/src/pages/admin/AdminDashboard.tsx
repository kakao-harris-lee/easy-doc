import { useEffect, useState } from 'react'
import { Inbox, Search } from 'lucide-react'
import { listAdminOperations } from '../../api/admin'
import { Button } from '../../components/ui/Button'
import { AdminLink } from './AdminLink'
import { AdminMetricsCard } from './AdminMetricsTab'
import { AdminOperationList } from './AdminOperationsTab'
import {
  operationEnvironments,
  operationKinds,
  operationStates,
  operationTarget,
  operationsFilter,
} from './adminOperationPresentation'
import { elapsedOperationMinutes, useAdminOperationClock } from './useAdminOperationClock'

export function AdminDashboard({ focusSearch }: { focusSearch: () => void }) {
  const [result, setResult] = useState<Awaited<ReturnType<typeof listAdminOperations>> | null>(null)
  const [error, setError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const reviewItems = result?.items.filter((item) => item.severity === 2) ?? []
  const { now, updateNow } = useAdminOperationClock(reviewItems)
  useEffect(() => {
    const controller = new AbortController()
    listAdminOperations({ page: 1, size: 5 }, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) {
          updateNow()
          setResult(data)
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setError('작업 건수를 불러오지 못했습니다.')
      })
    return () => controller.abort()
  }, [refresh, updateNow])

  const first = reviewItems[0]
  const firstTarget = first ? operationTarget(first) : undefined
  const reviewCount = typeof result?.review_count === 'number' ? result.review_count : undefined
  const pendingCount =
    result && reviewCount !== undefined && reviewCount <= result.total
      ? result.total - reviewCount
      : undefined
  const countLabel = (count?: number) =>
    count === undefined ? '집계 미상' : count.toLocaleString('ko-KR') + '건'
  const firstTime = Date.parse(first?.created_at ?? '')
  const reload = () => {
    setError('')
    setRefresh((value) => value + 1)
  }

  return (
    <div className="space-y-5">
      {first && (
        <section className="admin-mobile-urgent" aria-label="먼저 확인할 작업">
          <div className="space-y-1">
            <p className="admin-task-status" data-review="true">
              확인 필요 · {countLabel(reviewCount)}
            </p>
            <p className="break-words font-semibold">
              {first.workspace_name ?? first.workspace_id ?? '고객 정보 없음'} ·{' '}
              {operationKinds.get(first.kind) ?? '기타 작업'}
            </p>
            <p className="text-sm text-muted-foreground">
              {operationStates.get(first.state) ?? '상태 미상'} ·{' '}
              {operationEnvironments.get(first.environment ?? '') ?? '환경 미상'} ·{' '}
              {Number.isFinite(firstTime)
                ? '경과 ' + elapsedOperationMinutes(firstTime, now) + '분'
                : '경과 시간 확인 불가'}
            </p>
            <p className="text-sm text-muted-foreground">{first.next_action}</p>
          </div>
          <AdminLink
            className="admin-action-link"
            query={firstTarget ?? operationsFilter('2')}
            data-admin-focus="dashboard-first-operation"
          >
            {firstTarget ? '첫 작업 확인' : '확인 필요 전체'}
          </AdminLink>
        </section>
      )}
      <div className="admin-overview-cards">
        <section className="admin-overview-card" aria-labelledby="admin-customer-card">
          <h2 id="admin-customer-card" className="admin-card-heading">
            <Search size={19} aria-hidden="true" /> 고객 조회
          </h2>
          <p className="text-sm text-muted-foreground">
            워크스페이스 이름이나 소유자 이메일로 찾고 구독과 결제 내역을 확인합니다.
          </p>
          <Button variant="outline" onClick={focusSearch} data-admin-focus="dashboard-search">
            고객 검색
          </Button>
          <AdminLink
            className="admin-action-link"
            data-admin-focus="dashboard-customer-list"
            query={{
              tab: 'workspaces',
              workspace: undefined,
              operation: undefined,
              operation_kind: undefined,
              origin: undefined,
            }}
          >
            워크스페이스 목록
          </AdminLink>
        </section>
        <section className="admin-overview-card" aria-labelledby="admin-operation-card">
          <h2 id="admin-operation-card" className="admin-card-heading">
            <Inbox size={19} aria-hidden="true" /> 처리할 일
          </h2>
          {error && (
            <div>
              <p role="alert" className="text-sm">
                {error}
              </p>
              <Button variant="outline" onClick={reload}>
                작업 재조회
              </Button>
            </div>
          )}
          {!result && !error && (
            <p role="status" className="text-sm">
              작업 건수를 불러오는 중입니다…
            </p>
          )}
          <div className="space-y-2">
            <AdminLink
              className="admin-action-link admin-count-link"
              query={operationsFilter('2')}
              data-admin-focus="dashboard-review-count"
            >
              확인 필요 <strong>{countLabel(reviewCount)}</strong>
            </AdminLink>
            <AdminLink
              className="admin-action-link admin-count-link"
              query={operationsFilter('1')}
              data-admin-focus="dashboard-pending-count"
            >
              진행 중 <strong>{countLabel(pendingCount)}</strong>
            </AdminLink>
          </div>
          <AdminLink
            className="admin-action-link"
            query={operationsFilter()}
            data-admin-focus="dashboard-all-operations"
          >
            모든 작업 보기
          </AdminLink>
        </section>
        <div className="admin-metrics-card">
          <AdminMetricsCard />
        </div>
      </div>
      <section className="admin-urgent" aria-labelledby="admin-urgent-heading">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 id="admin-urgent-heading" className="text-xl font-semibold">
              긴급 작업
            </h2>
            <p className="text-sm text-muted-foreground">
              결과가 미확정이거나 담당자가 확인해야 할 작업입니다.
            </p>
          </div>
          <AdminLink className="admin-action-link" query={operationsFilter('2')}>
            확인 필요 전체
          </AdminLink>
        </div>
        {result && reviewItems.length === 0 && (
          <p className="admin-empty">확인이 필요한 작업이 없습니다.</p>
        )}
        {reviewItems.length > 0 && (
          <AdminOperationList label="긴급 작업 목록" items={reviewItems} now={now} />
        )}
      </section>
    </div>
  )
}
