import { useEffect, useMemo, useRef, useState } from 'react'
import {
  listAdminNotifications,
  resolveAdminNotification,
  retryAdminNotification,
} from '../../api/admin'
import { ApiError } from '../../api/client'
import { Button } from '../../components/ui/Button'
import { Badge } from '../../components/ui/Badge'
import './adminSecondaryTabs.css'
import { readOperation, saveOperation, useAdminOperationKey } from './adminOperationStorage'
import { adminPageNumber, useAdminQuery } from './useAdminQuery'

type Notification = Awaited<ReturnType<typeof listAdminNotifications>>['items'][number]

const MAIL_STATES = {
  pending: '발송 대기',
  queued: '발송 대기',
  sending: '발송 중',
  sent: '발송 완료',
  failed: '발송 실패',
  uncertain: '결과 미확정',
  delivered: '전달 확인',
  not_delivered: '미전달 확인',
  skipped: '발송 생략',
}

const MAIL_ENVIRONMENTS = {
  toss_live: '실결제',
  toss_test: '테스트',
}

const MAIL_EVENTS = {
  payment: '결제 알림',
  payment_approved: '결제 승인 알림',
  payment_failed: '결제 실패 알림',
  refund: '환불 알림',
}

function labelFor(labels: Record<string, string>, code: string | null, fallback: string) {
  return code && Object.hasOwn(labels, code) ? labels[code] : fallback
}

function nextAction(item: Notification) {
  if (item.state === 'uncertain' && item.resolution !== 'not_delivered' && item.resolve_allowed)
    return '전달 여부 확인'
  if (item.retry_allowed) return '재발송 조건 확인'
  return '발송 기록 확인'
}

export function AdminNotificationsTab() {
  const [query, update] = useAdminQuery()
  const [refresh, setRefresh] = useState(0)
  const selected = query.get('notification')
  const page = adminPageNumber(query.get('notifications_page'))
  const state = query.get('notifications_state') || undefined
  const environment = query.get('notifications_environment') || undefined
  const eventType = query.get('notifications_event') || undefined
  const id = Number(selected)
  const params = useMemo(
    () =>
      Number.isSafeInteger(id) && id > 0
        ? { id, page: 1 }
        : { page, state, environment, event_type: eventType },
    [id, page, state, environment, eventType],
  )
  return (
    <section aria-label="메일 관리" className="admin-secondary-tab space-y-4">
      <p className="text-sm text-muted-foreground">
        결과 미확정 메일은 미전달 확인을 먼저 기록합니다. 재발송은 서버가 허용할 때 현재 수신처로만
        예약할 수 있습니다.
      </p>
      <div className="admin-secondary-filters">
        {(
          [
            ['state', '상태 코드', MAIL_STATES],
            ['environment', '환경 코드', MAIL_ENVIRONMENTS],
            ['event', '이벤트 코드', MAIL_EVENTS],
          ] as const
        ).map(([key, label, choices]) => (
          <label key={key}>
            {label}
            <input
              list={`admin-mail-${key}`}
              value={query.get(`notifications_${key}`) ?? ''}
              onChange={(e) =>
                update({
                  [`notifications_${key}`]: e.target.value,
                  notifications_page: '1',
                  notification: undefined,
                })
              }
            />
            <datalist id={`admin-mail-${key}`}>
              {Object.entries(choices).map(([value, text]) => (
                <option key={value} value={value}>
                  {text}
                </option>
              ))}
            </datalist>
          </label>
        ))}
        <Button variant="outline" onClick={() => setRefresh((n) => n + 1)}>
          재조회
        </Button>
      </div>
      {selected && (
        <Button variant="outline" onClick={() => update({ notification: undefined })}>
          전체 메일 목록
        </Button>
      )}
      <NotificationList
        key={`${JSON.stringify(params)}:${refresh}`}
        params={params}
        selected={selected}
        onSelect={(id) => update({ notification: id })}
        onPage={(page) => update({ notifications_page: String(page) })}
        onRefresh={() => setRefresh((n) => n + 1)}
      />
    </section>
  )
}
function NotificationList({
  params,
  selected,
  onSelect,
  onPage,
  onRefresh,
}: {
  params: Parameters<typeof listAdminNotifications>[0]
  selected: string | null
  onSelect: (id: string) => void
  onPage: (page: number) => void
  onRefresh: () => void
}) {
  const [data, setData] = useState<Awaited<ReturnType<typeof listAdminNotifications>> | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    listAdminNotifications(params, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setData(result)
      })
      .catch((e: unknown) => {
        if (!controller.signal.aborted) setError(e instanceof Error ? e.message : '메일 조회 실패')
      })
    return () => controller.abort()
  }, [params])
  return (
    <>
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p role="status">메일을 불러오는 중입니다…</p>}
      {data && (
        <>
          <h2 className="font-semibold">발송 기록</h2>
          <p className="text-sm text-muted-foreground">총 {data.total.toLocaleString('ko-KR')}건</p>
          {data.items.length === 0 && (
            <p role="status">
              {selected ? '메일 대상을 찾을 수 없습니다.' : '조건에 맞는 발송 기록이 없습니다.'}
            </p>
          )}
          {data.items.map((item) => (
            <article key={item.id} className="admin-secondary-card space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  className="admin-secondary-link font-semibold"
                  data-admin-focus={`notification:${item.id}`}
                  onClick={() => onSelect(String(item.id))}
                  aria-expanded={selected === String(item.id)}
                >
                  {item.workspace_name ?? item.workspace_id ?? '작업공간 미상'} ·{' '}
                  {labelFor(MAIL_EVENTS, item.event_type, '메일 알림')}
                </button>
                <Badge
                  tone={
                    item.state === 'sent'
                      ? 'success'
                      : item.state === 'failed' || item.state === 'uncertain'
                        ? 'warning'
                        : 'neutral'
                  }
                >
                  {labelFor(MAIL_STATES, item.state, '상태 미상')}
                </Badge>
                <Badge>{labelFor(MAIL_ENVIRONMENTS, item.environment, '환경 미상')}</Badge>
              </div>
              <p className="text-sm text-muted-foreground">
                요청 {new Date(item.created_at).toLocaleString('ko-KR')} · {nextAction(item)}
              </p>
              {selected === String(item.id) && (
                <NotificationDetail item={item} onRefresh={onRefresh} />
              )}
            </article>
          ))}
          <nav aria-label="메일 페이지" className="flex flex-wrap items-center gap-3">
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
      )}
    </>
  )
}
function NotificationDetail({
  item: initialItem,
  onRefresh,
}: {
  item: Notification
  onRefresh: () => void
}) {
  const [item, setItem] = useState(initialItem)
  const storageKey = useAdminOperationKey(item.workspace_id, `notification:${item.id}`)
  type Pending = {
    action: string
    request: {
      operation_id: string
      expected_revision: number
      reason: string
      resolution?: 'delivered' | 'not_delivered'
    }
  }
  const stored = readOperation<Pending>(storageKey)
  const restored =
    stored &&
    ['retry', 'delivered', 'not_delivered'].includes(stored.action) &&
    typeof stored.request?.operation_id === 'string' &&
    typeof stored.request?.reason === 'string' &&
    Number.isInteger(stored.request?.expected_revision)
      ? stored
      : null
  const [reason, setReason] = useState(restored?.request.reason ?? '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const actionLock = useRef(false)
  const [confirmedRecipient, setConfirmedRecipient] = useState(false)
  const [targetMissing, setTargetMissing] = useState(false)
  const [pending, setPending] = useState<Pending | null>(restored)
  const canRetry =
    item.retry_allowed && (item.state !== 'uncertain' || item.resolution === 'not_delivered')
  async function act(action: 'retry' | 'delivered' | 'not_delivered') {
    if (actionLock.current) return
    const operation = pending ?? {
      action,
      request: {
        operation_id: crypto.randomUUID(),
        expected_revision: item.revision,
        reason: reason.trim(),
        ...(action === 'retry' ? {} : { resolution: action }),
      },
    }
    try {
      saveOperation(storageKey, operation)
    } catch {
      setError('복구 정보를 저장할 수 없어 요청하지 않았습니다.')
      return
    }
    actionLock.current = true
    setConfirmedRecipient(false)
    setPending(operation)
    setBusy(true)
    setError('')
    try {
      if (operation.action === 'retry') await retryAdminNotification(item.id, operation.request)
      else
        await resolveAdminNotification(item.id, {
          ...operation.request,
          resolution: operation.request.resolution!,
        })
      saveOperation(storageKey, null)
      setPending(null)
      onRefresh()
    } catch (e) {
      if (e instanceof ApiError && (e.status === 422 || e.status === 404)) {
        // These responses definitively reject this submitted command. Preserve
        // uncertain/network and unproven 409 requests through the separate path below.
        saveOperation(storageKey, null)
        setPending(null)
        let missing = e.status === 404
        try {
          const latest = (
            await listAdminNotifications({ id: item.id, page: 1, size: 1 })
          ).items.find((value) => value.id === item.id)
          missing = !latest
          if (latest) setItem(latest)
        } catch {
          // The command rejection is known even if the follow-up read is unavailable.
        }
        setTargetMissing(missing)
        setError(
          missing
            ? '메일 대상을 찾을 수 없습니다. 목록을 재조회해 주세요.'
            : `${e.message} 요청은 적용되지 않았습니다. 사유를 수정하거나 최신 상태를 재조회해 주세요.`,
        )
        return
      }
      if (e instanceof ApiError && e.status === 409) {
        try {
          // Reconcile by ID independently of the current queue filters. A rejected
          // transaction must be distinguished from an applied request whose reply was lost.
          const latest = (
            await listAdminNotifications({ id: item.id, page: 1, size: 1 })
          ).items.find((value) => value.id === item.id)
          if (
            latest?.resolutions.some(
              (record) => record.operation_id === operation.request.operation_id,
            )
          ) {
            saveOperation(storageKey, null)
            setPending(null)
            onRefresh()
            return
          }
          if (latest && latest.revision !== operation.request.expected_revision) {
            saveOperation(storageKey, null)
            setPending(null)
            setItem(latest)
            setError(
              '다른 조치로 상태가 변경되어 이 요청은 적용되지 않았습니다. 최신 상태를 확인하고 사유를 수정해 다시 요청하세요.',
            )
            return
          }
        } catch {
          // No authoritative fresh result: retain the original UUID and content.
        }
      }
      setError(
        `${e instanceof Error ? e.message : '요청 실패'} 서버 사유와 환경을 확인하고 재조회한 뒤 같은 요청으로 재시도하세요.`,
      )
    } finally {
      actionLock.current = false
      setBusy(false)
    }
  }
  return (
    <div className="space-y-3 border-t border-border pt-3">
      <h3 className="font-semibold">발송 상세</h3>
      <p>
        대상 작업공간: {item.workspace_name ?? item.workspace_id} · 현재 수신 이메일:{' '}
        {item.recipient_email ?? '수신처 없음'}
      </p>
      <p>현재 수신처를 확인한 뒤 재발송하세요. 과거 시도의 실제 수신처를 추정하지 않습니다.</p>
      <p>
        최근 시도: {item.attempted_at ?? '기록 없음'} · 발송: {item.sent_at ?? '확인되지 않음'} ·
        운영자 확인: {labelFor(MAIL_STATES, item.resolution, '기록 없음')}
      </p>
      <p>최근 실패 코드: {item.failure_code ?? '기록 없음'}</p>
      <ul aria-label="발송 시도 이력">
        {item.attempts.map((attempt) => (
          <li key={attempt.id}>
            {labelFor(MAIL_STATES, attempt.state, '상태 미상')} · {attempt.started_at} ~{' '}
            {attempt.finished_at ?? '미완료'} · 실패 코드: {attempt.failure_code ?? '기록 없음'}
          </li>
        ))}
      </ul>
      <ul aria-label="운영자 확인 기록">
        {item.resolutions.map((record) => (
          <li key={record.operation_id}>
            {record.actor_user_id} ·{' '}
            {record.action === 'retry'
              ? '재발송 예약'
              : labelFor(MAIL_STATES, record.action, '조치 기록')}{' '}
            · {record.reason} · {record.created_at}
          </li>
        ))}
      </ul>
      <label className="grid max-w-lg gap-1 text-sm font-medium">
        확인 사유
        <input
          value={reason}
          disabled={busy || !!pending}
          onChange={(e) => setReason(e.target.value)}
          maxLength={200}
        />
      </label>
      {!pending && canRetry && item.recipient_email && (
        <label className="admin-secondary-check text-sm">
          <input
            type="checkbox"
            checked={confirmedRecipient}
            onChange={(event) => setConfirmedRecipient(event.target.checked)}
          />
          표시된 현재 수신처로 다시 보냅니다.
        </label>
      )}
      {pending && (
        <p role="status">이전 요청의 결과를 확인할 때는 기존 요청 번호와 사유를 사용합니다.</p>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="flex flex-wrap gap-2">
        {(['delivered', 'not_delivered', 'retry'] as const).map((action) => (
          <Button
            key={action}
            disabled={
              busy ||
              targetMissing ||
              !reason.trim() ||
              (!!pending && pending.action !== action) ||
              (!pending &&
                (action === 'retry'
                  ? !canRetry || !item.recipient_email || !confirmedRecipient
                  : !item.resolve_allowed))
            }
            onClick={() => void act(action)}
          >
            {action === 'delivered'
              ? '전달 확인 기록'
              : action === 'not_delivered'
                ? '미전달 확인 기록'
                : '재발송 예약'}
          </Button>
        ))}
      </div>
      {!canRetry && (
        <p className="text-sm text-muted-foreground">
          {item.retry_blocked_reason ??
            (item.state === 'uncertain'
              ? '재발송 전에 미전달 확인을 기록하세요.'
              : '현재 상태 또는 환경에서는 재발송할 수 없습니다.')}
        </p>
      )}
      {canRetry && !item.recipient_email && (
        <p className="text-sm text-muted-foreground">
          현재 수신처를 확인할 수 없어 재발송을 예약할 수 없습니다.
        </p>
      )}
    </div>
  )
}
