import { useEffect, useState } from 'react'
import { ChartNoAxesColumn } from 'lucide-react'
import { readAdminMetrics, type AdminMetricMonth, type AdminMetrics } from '../../api/admin'
import { Button } from '../../components/ui/Button'
import { formatCredits } from '../../lib/credits'
import { AdminLink } from './AdminLink'
import { currentMonth, SERVICE_START_MONTH, shiftMonth, validMonth } from './adminMonths'
import { adminPageNumber, useAdminQuery } from './useAdminQuery'
import './adminMetrics.css'

const number = new Intl.NumberFormat('ko-KR')
const WORKSPACE_USAGE_HEADING = 'admin-metrics-workspaces'
const won = (amount: number) => `${number.format(amount)}원`
const count = (value: number) => `${number.format(value)}건`
const knownCost = (amount: string | null) =>
  amount === null ? '집계된 금액 없음' : `USD ${amount}`

type MetricsResult = { key: string; data: AdminMetrics } | { key: string; failed: true }

function useMetrics(month: string, workspace?: string, page = 1, size?: number) {
  const [refresh, setRefresh] = useState(0)
  const [result, setResult] = useState<MetricsResult>()
  const key = JSON.stringify([month, workspace, page, size, refresh])
  useEffect(() => {
    const controller = new AbortController()
    readAdminMetrics(
      { month, workspace_id: workspace, page, ...(size ? { size } : {}) },
      controller.signal,
    )
      .then((data) => {
        if (!controller.signal.aborted) setResult({ key, data })
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ key, failed: true })
      })
    return () => controller.abort()
  }, [key, month, workspace, page, size])
  return {
    result: result?.key === key ? result : undefined,
    retry: () => setRefresh((value) => value + 1),
  }
}

function MetricsFailure({ retry }: { retry: () => void }) {
  return (
    <div className="space-y-2">
      <p role="alert" className="text-sm">
        월별 지표를 불러오지 못했습니다.
      </p>
      <Button variant="outline" size="sm" onClick={retry}>
        다시 조회
      </Button>
    </div>
  )
}

function AiCost({ amount, unknown }: { amount: string | null; unknown: number }) {
  return (
    <span className="break-words">
      <span className="block">{knownCost(amount)}</span>
      <span className="block text-sm text-muted-foreground">미상 호출 {count(unknown)}</span>
    </span>
  )
}

function MetricsAsOf({ asOf, timezone }: { asOf: string; timezone: string }) {
  const formatted = new Date(asOf).toLocaleString('ko-KR', { timeZone: timezone })
  return (
    <p className="w-full text-sm text-muted-foreground">
      <span>집계 기준 시각</span> <time dateTime={asOf}>{formatted}</time> ({timezone})
    </p>
  )
}

function PaymentTotals({
  label,
  paid,
  refunded,
  scale,
}: {
  label: string
  paid: number
  refunded: number
  scale?: number
}) {
  return (
    <div className="min-w-0 space-y-2">
      <p className="text-sm font-semibold">{label}</p>
      <dl className="space-y-1 text-sm">
        <div className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          <dt>승인</dt>
          <dd className="break-all text-right tabular-nums">{won(paid)}</dd>
          {scale && (
            <dd aria-hidden="true" className="col-span-2 h-1.5 overflow-hidden rounded bg-muted">
              <div className="h-full bg-primary" style={{ width: `${(paid / scale) * 100}%` }} />
            </dd>
          )}
        </div>
        <div className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          <dt>환불</dt>
          <dd className="break-all text-right tabular-nums">{won(refunded)}</dd>
          {scale && (
            <dd aria-hidden="true" className="col-span-2 h-1.5 overflow-hidden rounded bg-muted">
              <div
                className="h-full bg-muted-foreground"
                style={{ width: `${(refunded / scale) * 100}%` }}
              />
            </dd>
          )}
        </div>
        {scale && (
          <div className="flex flex-wrap justify-between gap-x-3 border-t border-border pt-2 font-semibold">
            <dt>차액</dt>
            <dd className="break-all tabular-nums">{won(paid - refunded)}</dd>
          </div>
        )}
      </dl>
    </div>
  )
}

function MonthPayments({
  period,
  selected,
  scale,
}: {
  period: AdminMetricMonth
  selected: boolean
  scale: number
}) {
  const [expanded, setExpanded] = useState(false)
  const details = `admin-metrics-payments-${period.month}`
  const totals = [
    { label: '운영 결제', paid: period.paid_krw, refunded: period.refunded_krw },
    { label: '테스트 결제', paid: period.test_paid_krw, refunded: period.test_refunded_krw },
  ]
  if (period.unknown_environment_paid_krw || period.unknown_environment_refunded_krw) {
    totals.push({
      label: '환경 미상 결제',
      paid: period.unknown_environment_paid_krw,
      refunded: period.unknown_environment_refunded_krw,
    })
  }

  return (
    <div className="space-y-2">
      {!selected && (
        <dl hidden={expanded} className="space-y-1 text-sm md:hidden">
          {totals.map(({ label, paid, refunded }) => (
            <div key={label} className="flex flex-wrap justify-between gap-x-3">
              <dt>{label} 차액</dt>
              <dd className="font-semibold tabular-nums">{won(paid - refunded)}</dd>
            </div>
          ))}
        </dl>
      )}
      <div
        id={details}
        className={selected || expanded ? 'space-y-3' : 'hidden space-y-3 md:block'}
      >
        {totals.map(({ label, paid, refunded }) => (
          <PaymentTotals key={label} label={label} paid={paid} refunded={refunded} scale={scale} />
        ))}
      </div>
      {!selected && (
        <div className="md:hidden">
          <Button
            variant="outline"
            size="sm"
            aria-label={`${period.month} 결제 상세 ${expanded ? '접기' : '펼치기'}`}
            aria-expanded={expanded}
            aria-controls={details}
            onClick={() => setExpanded((value) => !value)}
          >
            결제 상세 {expanded ? '접기' : '펼치기'}
          </Button>
        </div>
      )}
    </div>
  )
}

function MonthComparison({
  months,
  selected,
  latest,
}: {
  months: AdminMetricMonth[]
  selected: string
  latest: string
}) {
  const scale = Math.max(
    1,
    ...months.flatMap((month) => [
      month.paid_krw,
      month.refunded_krw,
      month.test_paid_krw,
      month.test_refunded_krw,
      month.unknown_environment_paid_krw,
      month.unknown_environment_refunded_krw,
    ]),
  )
  return (
    <section aria-labelledby="admin-metrics-comparison" className="space-y-3">
      <h2 id="admin-metrics-comparison" className="text-xl font-semibold">
        최근 3개월 비교
      </h2>
      <p className="text-sm text-muted-foreground">
        각 달의 확정 승인액과 환불액을 집계합니다. 막대는 같은 금액 눈금을 사용합니다. 환경을 확인할
        수 없거나 환불과 원거래의 환경이 다르면 환경 미상으로 표시합니다.
      </p>
      <ol className="grid gap-3 md:grid-cols-3">
        {months.map((period) => (
          <li
            key={period.month}
            className="min-w-0 space-y-3 rounded-lg border border-border bg-card p-4"
          >
            <header className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <h3 className="font-semibold">
                <time dateTime={period.month}>{period.month}</time>
              </h3>
              {period.month === selected && (
                <span className="text-sm text-muted-foreground">선택 월</span>
              )}
              {period.month === latest && (
                <span className="text-sm text-muted-foreground">현재까지</span>
              )}
            </header>
            <MonthPayments period={period} selected={period.month === selected} scale={scale} />
            <dl className="space-y-1 border-t border-border pt-2 text-sm">
              <div className="flex flex-wrap justify-between gap-x-3">
                <dt>고유 변환 문서</dt>
                <dd>{count(period.documents)}</dd>
              </div>
              <div className="flex flex-wrap justify-between gap-x-3">
                <dt>크레딧 사용</dt>
                <dd>{formatCredits(period.consumed)}</dd>
              </div>
              <div className="space-y-1">
                <dt>집계된 AI 비용</dt>
                <dd>
                  <AiCost amount={period.known_cost_usd} unknown={period.unknown_cost_calls} />
                </dd>
              </div>
            </dl>
          </li>
        ))}
      </ol>
    </section>
  )
}

function UndatedPayments({ data }: { data: AdminMetrics }) {
  const {
    unknown_date_paid_krw,
    unknown_date_refund_krw,
    test_unknown_date_paid_krw,
    test_unknown_date_refund_krw,
    unknown_environment_unknown_date_paid_krw,
    unknown_environment_unknown_date_refund_krw,
  } = data
  if (
    [
      unknown_date_paid_krw,
      unknown_date_refund_krw,
      test_unknown_date_paid_krw,
      test_unknown_date_refund_krw,
      unknown_environment_unknown_date_paid_krw,
      unknown_environment_unknown_date_refund_krw,
    ].every((amount) => amount === 0)
  )
    return null
  return (
    <section
      aria-labelledby="admin-metrics-undated"
      className="space-y-2 rounded-lg border border-border bg-card p-4"
    >
      <h2 id="admin-metrics-undated" className="font-semibold">
        발생일 미상 결제
      </h2>
      <p className="text-sm text-muted-foreground">
        발생일을 확인할 수 없어 월 합계에서 제외된 선택 범위 금액입니다.
      </p>
      <div className="grid gap-3 sm:grid-cols-3">
        <PaymentTotals
          label="운영 결제"
          paid={unknown_date_paid_krw}
          refunded={unknown_date_refund_krw}
        />
        <PaymentTotals
          label="테스트 결제"
          paid={test_unknown_date_paid_krw}
          refunded={test_unknown_date_refund_krw}
        />
        <PaymentTotals
          label="환경 미상 결제"
          paid={unknown_environment_unknown_date_paid_krw}
          refunded={unknown_environment_unknown_date_refund_krw}
        />
      </div>
    </section>
  )
}

function WorkspaceUsage({
  data,
  workspace,
  selectWorkspace,
  selectPage,
}: {
  data: AdminMetrics
  workspace: string | undefined
  selectWorkspace: (id: string) => void
  selectPage: (page: number) => void
}) {
  return (
    <section aria-labelledby={WORKSPACE_USAGE_HEADING} className="min-w-0 space-y-3">
      <header className="space-y-1">
        <h2
          id={WORKSPACE_USAGE_HEADING}
          tabIndex={-1}
          className="scroll-mt-20 text-xl font-semibold"
        >
          작업공간별 이용
        </h2>
        <p className="text-sm text-muted-foreground">
          {data.month} 이용량입니다. 작업공간 이름을 열면 같은 월의 고객 상세로 이동합니다.
        </p>
      </header>
      {data.items.length === 0 ? (
        <p role="status" className="rounded-lg border border-border p-4 text-sm">
          {data.total ? '이 페이지에 작업공간이 없습니다.' : '표시할 작업공간이 없습니다.'}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border bg-card">
          <table role="table" className="admin-metrics-usage-table w-full text-left text-sm">
            <caption className="sr-only">{data.month} 작업공간별 이용</caption>
            <thead className="border-b border-border bg-muted">
              <tr>
                <th scope="col" className="p-2 sm:p-3">
                  작업공간
                </th>
                <th scope="col" className="p-2 text-right sm:p-3">
                  고유 문서
                </th>
                <th scope="col" className="p-2 text-right sm:p-3">
                  크레딧 사용
                </th>
                <th scope="col" className="p-2 text-right sm:p-3">
                  AI 비용
                </th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((row) => (
                <tr
                  key={row.workspace_id}
                  className="border-b border-border align-top last:border-b-0"
                >
                  <th scope="row" className="admin-metrics-usage-wide p-2 sm:p-3">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <AdminLink
                        className="inline-flex min-h-11 min-w-0 items-center break-words font-semibold underline underline-offset-2"
                        carryFilters
                        query={{
                          tab: 'workspaces',
                          workspace: row.workspace_id,
                          month: data.month,
                          origin: 'metrics',
                          workspace_page: undefined,
                          payment_page: undefined,
                          credit_page: undefined,
                          credit_kind: undefined,
                          operation: undefined,
                          operation_kind: undefined,
                        }}
                        data-admin-focus={`metrics-workspace-${row.workspace_id}`}
                      >
                        {row.workspace_name}
                      </AdminLink>
                      {!workspace && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          aria-label={`${row.workspace_name}만 집계`}
                          onClick={() => selectWorkspace(row.workspace_id)}
                        >
                          이곳만 집계
                        </Button>
                      )}
                    </div>
                  </th>
                  <td className="p-2 text-right tabular-nums sm:p-3">
                    <span aria-hidden="true" className="admin-metrics-usage-label">
                      고유 문서
                    </span>
                    {count(row.documents)}
                  </td>
                  <td className="p-2 text-right tabular-nums sm:p-3">
                    <span aria-hidden="true" className="admin-metrics-usage-label">
                      크레딧 사용
                    </span>
                    {formatCredits(row.consumed)}
                  </td>
                  <td className="admin-metrics-usage-wide p-2 text-right tabular-nums sm:p-3">
                    <span aria-hidden="true" className="admin-metrics-usage-label">
                      AI 비용
                    </span>
                    <AiCost amount={row.known_cost_usd} unknown={row.unknown_cost_calls} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {(data.page > 1 || data.total > data.size) && (
        <nav aria-label="작업공간별 이용 페이지" className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => selectPage(data.page - 1)}
            disabled={data.page <= 1}
          >
            이전
          </Button>
          <span className="text-sm tabular-nums">
            {number.format(data.page)}쪽 · 전체 {number.format(data.total)}곳
          </span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => selectPage(data.page + 1)}
            disabled={data.page * data.size >= data.total || data.page >= 100000}
          >
            다음
          </Button>
          {data.page > 1 && data.items.length === 0 && (
            <Button variant="outline" size="sm" onClick={() => selectPage(1)}>
              첫 페이지
            </Button>
          )}
        </nav>
      )}
    </section>
  )
}

export function AdminMetricsTab() {
  const [query, update] = useAdminQuery()
  const lastMonth = currentMonth()
  const month = validMonth(query.get('metrics_month'), lastMonth) ?? lastMonth
  const workspace = query.get('metrics_workspace') || undefined
  const page = Math.min(adminPageNumber(query.get('metrics_page')), 100000)
  const { result, retry } = useMetrics(month, workspace, page)
  const data = result && 'data' in result ? result.data : undefined
  const effectiveLatest = data ? currentMonth(data.timezone) : lastMonth
  const selectedWorkspace = data?.items.find((row) => row.workspace_id === workspace)

  function selectWorkspace(id?: string) {
    update({ metrics_workspace: id, metrics_page: undefined })
  }

  function selectMonth(value: string) {
    const next = validMonth(value, lastMonth)
    if (next) update({ metrics_month: next, metrics_page: undefined })
  }

  return (
    <section aria-label="월별 지표" className="min-w-0 space-y-5">
      <div className="flex flex-wrap items-end gap-3 rounded-lg border border-border bg-card p-4">
        <div className="flex max-w-full flex-wrap items-end gap-2">
          <label className="field max-w-full">
            조회 월
            <input
              type="month"
              min={SERVICE_START_MONTH}
              max={lastMonth}
              value={month}
              data-admin-focus="metrics-month"
              onChange={(event) => selectMonth(event.target.value)}
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={month <= SERVICE_START_MONTH}
              onClick={() => selectMonth(shiftMonth(month, -1))}
            >
              이전 달
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={month >= lastMonth}
              onClick={() => selectMonth(shiftMonth(month, 1))}
            >
              다음 달
            </Button>
          </div>
        </div>
        <div className="min-w-0 space-y-1">
          <p className="text-sm font-semibold">집계 범위</p>
          <p className="break-words text-sm">
            {workspace ? (selectedWorkspace?.workspace_name ?? '선택 작업공간') : '전체 작업공간'}
          </p>
        </div>
        {workspace && (
          <Button variant="outline" size="sm" onClick={() => selectWorkspace()}>
            전체 작업공간 보기
          </Button>
        )}
        {data && <MetricsAsOf asOf={data.as_of} timezone={data.timezone} />}
        {data && (
          <a
            className="admin-action-link"
            href={`#${WORKSPACE_USAGE_HEADING}`}
            onClick={(event) => {
              if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
              const heading = document.getElementById(WORKSPACE_USAGE_HEADING)
              if (!heading) return
              event.preventDefault()
              heading.focus({ preventScroll: true })
              heading.scrollIntoView?.({ block: 'start' })
            }}
          >
            작업공간별 이용 바로가기
          </a>
        )}
      </div>
      {!result && (
        <p role="status" className="text-sm text-muted-foreground">
          월별 지표를 불러오는 중입니다…
        </p>
      )}
      {result && 'failed' in result && <MetricsFailure retry={retry} />}
      {data && (
        <>
          <MonthComparison months={data.months} selected={data.month} latest={effectiveLatest} />
          <UndatedPayments data={data} />
          <WorkspaceUsage
            data={data}
            workspace={workspace}
            selectWorkspace={selectWorkspace}
            selectPage={(next) => update({ metrics_page: next > 1 ? String(next) : undefined })}
          />
        </>
      )}
    </section>
  )
}

export function AdminMetricsCard() {
  const month = currentMonth()
  const { result, retry } = useMetrics(month, undefined, 1, 1)
  const data = result && 'data' in result ? result.data : undefined
  const latest = data?.months.find((period) => period.month === month)
  return (
    <section className="admin-overview-card" aria-labelledby="admin-metrics-card-heading">
      <h2 id="admin-metrics-card-heading" className="admin-card-heading">
        <ChartNoAxesColumn size={19} aria-hidden="true" /> 월별 지표
      </h2>
      <p className="text-sm text-muted-foreground">{month} · 전체 작업공간 · 현재까지</p>
      {data && <MetricsAsOf asOf={data.as_of} timezone={data.timezone} />}
      {!result && (
        <p role="status" className="text-sm text-muted-foreground">
          월별 지표를 불러오는 중입니다…
        </p>
      )}
      {result && 'failed' in result && <MetricsFailure retry={retry} />}
      {latest && (
        <dl className="space-y-1 text-sm tabular-nums">
          <div className="flex flex-wrap justify-between gap-x-3">
            <dt>운영 결제 승인</dt>
            <dd className="font-semibold">{won(latest.paid_krw)}</dd>
          </div>
          <div className="flex flex-wrap justify-between gap-x-3">
            <dt>운영 결제 환불</dt>
            <dd className="font-semibold">{won(latest.refunded_krw)}</dd>
          </div>
          <div className="flex flex-wrap justify-between gap-x-3">
            <dt>운영 결제 차액</dt>
            <dd className="font-semibold">{won(latest.paid_krw - latest.refunded_krw)}</dd>
          </div>
          <div className="flex flex-wrap justify-between gap-x-3">
            <dt>고유 변환 문서</dt>
            <dd className="font-semibold">{count(latest.documents)}</dd>
          </div>
          <div className="flex flex-wrap justify-between gap-x-3">
            <dt>크레딧 사용</dt>
            <dd className="font-semibold">{formatCredits(latest.consumed)}</dd>
          </div>
        </dl>
      )}
      <AdminLink
        className="admin-action-link"
        query={{
          tab: 'metrics',
          metrics_month: undefined,
          metrics_workspace: undefined,
          metrics_page: undefined,
          workspace: undefined,
          operation: undefined,
          operation_kind: undefined,
          origin: undefined,
        }}
        data-admin-focus="dashboard-metrics"
      >
        월별 지표 상세
      </AdminLink>
    </section>
  )
}
