import { useLayoutEffect, useSyncExternalStore } from 'react'

const EVENT = 'easydoc:admin-query'
const ENTRY = 'easyDocAdminEntry'
const entries = new Map<string, AdminEntry>()
const subscribers = new Set<() => void>()

type FocusBookmark = { key: string | null; x: number; y: number }
type DetailReturn = { depth: number; tab: string; workspace: string; source: string }
type AdminEntry = { query?: string; focus?: FocusBookmark; detail?: DetailReturn }
export type AdminQueryValues = Record<string, string | undefined>

export const workspaceListQuery = {
  tab: 'workspaces',
  workspace: undefined,
  origin: undefined,
  operation: undefined,
  operation_kind: undefined,
  credit_page: undefined,
  credit_kind: undefined,
  payment_page: undefined,
} satisfies AdminQueryValues

let sequence = 0
let entryNamespace: string | undefined
let cancelRestore: (() => void) | undefined
let activeShells = 0

/** 검색어와 탐색 기록은 관리자 화면 세션 밖에서 재사용하지 않는다. */
export function retainAdminHistory() {
  activeShells += 1
  return () => {
    activeShells -= 1
    queueMicrotask(() => {
      if (activeShells === 0) {
        entries.clear()
        cancelRestore?.()
      }
    })
  }
}

function currentEntry(): string | undefined {
  const id: unknown = window.history.state?.[ENTRY]
  return typeof id === 'string' ? id : undefined
}

function addEntry(query?: string, detail?: DetailReturn) {
  entryNamespace ??= window.crypto.randomUUID()
  const id = entryNamespace + ':' + String(++sequence)
  entries.set(id, { query, detail })
  if (entries.size > 200) {
    const oldest = entries.keys().next().value
    if (oldest !== undefined) entries.delete(oldest)
  }
  return id
}

function currentPrivateQuery() {
  const entry = currentEntry()
  return entry ? entries.get(entry)?.query : undefined
}

function searchSnapshot() {
  const params = new URLSearchParams(window.location.search)
  if (!params.has('q')) {
    const q = currentPrivateQuery()
    if (q) params.set('q', q)
  }
  return params.toString()
}

function url(search: URLSearchParams) {
  return (
    window.location.pathname + (search.size ? '?' + search.toString() : '') + window.location.hash
  )
}

function adoptLegacyQuery() {
  const params = new URLSearchParams(window.location.search)
  if (!params.has('q')) return
  const q = params.get('q') || undefined
  params.delete('q')
  const id = addEntry(q)
  window.history.replaceState({ ...window.history.state, [ENTRY]: id }, '', url(params))
  window.dispatchEvent(new Event(EVENT))
}

function rememberFocus() {
  const current = currentEntry()
  const id = current ?? addEntry()
  if (!current) window.history.replaceState({ ...window.history.state, [ENTRY]: id }, '')
  const key = document.activeElement
    ?.closest('[data-admin-focus]')
    ?.getAttribute('data-admin-focus')
  entries.set(id, {
    ...entries.get(id),
    focus: { key: key ?? null, x: window.scrollX, y: window.scrollY },
  })
}

function focusTarget(key: string | null | undefined) {
  if (!key) return undefined
  return Array.from(document.querySelectorAll<HTMLElement>('[data-admin-focus]')).find(
    (node) => node.dataset.adminFocus === key && !node.closest('[hidden]'),
  )
}

function restoreFocusOnBack() {
  cancelRestore?.()
  if (window.location.pathname !== '/admin') return
  const id = currentEntry()
  const bookmark = id ? entries.get(id)?.focus : undefined
  const timer = window.requestAnimationFrame(() => {
    const target = focusTarget(bookmark?.key)
    const fallback = document.getElementById('admin-panel-heading')
    const focus = target ?? fallback
    focus?.focus({ preventScroll: true })
    if (bookmark && (window.scrollX !== bookmark.x || window.scrollY !== bookmark.y)) {
      window.scrollTo(bookmark.x, bookmark.y)
    }
    cancelRestore = undefined
    if (target || !bookmark?.key) return

    const observer = new MutationObserver(() => {
      const next = focusTarget(bookmark.key)
      if (!next) return
      stop()
      next.focus()
    })
    function stop() {
      observer.disconnect()
      window.clearTimeout(deadline)
      document.removeEventListener('focusin', stop)
      document.removeEventListener('pointerdown', stop)
      document.removeEventListener('keydown', stop)
      cancelRestore = undefined
    }
    const deadline = window.setTimeout(stop, 6000)
    cancelRestore = stop
    document.addEventListener('focusin', stop)
    document.addEventListener('pointerdown', stop)
    document.addEventListener('keydown', stop)
    observer.observe(document.getElementById('admin-content') ?? document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['hidden'],
    })
  })
  cancelRestore = () => {
    window.cancelAnimationFrame(timer)
    cancelRestore = undefined
  }
}

function publish() {
  subscribers.forEach((callback) => callback())
}

function handlePopState() {
  publish()
  restoreFocusOnBack()
}

function subscribe(callback: () => void) {
  if (subscribers.size === 0) {
    window.addEventListener('popstate', handlePopState)
    window.addEventListener(EVENT, publish)
  }
  subscribers.add(callback)
  return () => {
    subscribers.delete(callback)
    if (subscribers.size === 0) {
      window.removeEventListener('popstate', handlePopState)
      window.removeEventListener(EVENT, publish)
    }
  }
}

function detailReturn(query: URLSearchParams): DetailReturn | undefined {
  if (query.get('tab') !== 'workspaces') return undefined
  const id = currentEntry()
  const detail = id ? entries.get(id)?.detail : undefined
  return detail &&
    detail.workspace === query.get('workspace') &&
    entries.has(detail.source) &&
    detail.depth < window.history.length
    ? detail
    : undefined
}

function nextDetailReturn(current: URLSearchParams, next: URLSearchParams) {
  const workspace = next.get('workspace')
  if (next.get('tab') !== 'workspaces' || !workspace) return undefined
  if (current.get('tab') !== 'workspaces' || !current.has('workspace')) {
    const source = currentEntry()
    if (!source || !entries.has(source)) return undefined
    return { workspace, source, depth: 1, tab: current.get('tab') || 'dashboard' }
  }
  const previous = detailReturn(current)
  return previous ? { ...previous, workspace, depth: previous.depth + 1 } : undefined
}

export function adminDetailSourceTab(query: URLSearchParams) {
  return detailReturn(query)?.tab
}

/** 기록된 출발지가 있는 관리자 상세에서만 세션 내 방문 내역을 되감는다. */
export function returnFromAdminDetail() {
  if (window.location.pathname !== '/admin') return false
  const detail = detailReturn(new URLSearchParams(window.location.search))
  if (!detail) return false
  window.history.go(-detail.depth)
  return true
}

function changeParams(params: URLSearchParams, values: AdminQueryValues) {
  for (const [key, value] of Object.entries(values)) {
    if (value) params.set(key, value)
    else params.delete(key)
  }
  return params
}

/** 검색어는 일반 링크와 브라우저 방문 기록의 상태 객체에 포함하지 않는다. */
export function adminHref(values: AdminQueryValues, base?: URLSearchParams) {
  const next = changeParams(new URLSearchParams(base), values)
  next.delete('q')
  return next.size ? `/admin?${next}` : '/admin'
}

function writeSearch(values: AdminQueryValues, replace: boolean) {
  const current = searchSnapshot()
  const next = changeParams(new URLSearchParams(current), values)
  if (next.toString() === current) return
  const q = next.get('q') || undefined
  next.delete('q')
  if (replace) {
    const id = currentEntry() ?? addEntry(q)
    entries.set(id, { ...entries.get(id), query: q })
    window.history.replaceState({ ...window.history.state, [ENTRY]: id }, '', url(next))
  } else {
    rememberFocus()
    cancelRestore?.()
    const state = window.history.state
    const id = addEntry(q, nextDetailReturn(new URLSearchParams(current), next))
    const routerIndex = typeof state?.idx === 'number' ? { idx: state.idx + 1 } : {}
    window.history.pushState({ ...state, ...routerIndex, [ENTRY]: id }, '', url(next))
  }
  window.dispatchEvent(new Event(EVENT))
}

/** 자동 보정으로 주소를 바꿀 때에는 사용자의 방문 내역을 한 단계 늘리지 않는다. */
export function replaceAdminQuery(values: AdminQueryValues) {
  writeSearch(values, true)
}

function updateAdminQuery(values: AdminQueryValues) {
  writeSearch(values, false)
}

export function useAdminQuery(): [URLSearchParams, (values: AdminQueryValues) => void] {
  const search = useSyncExternalStore(subscribe, searchSnapshot, () => '')
  useLayoutEffect(adoptLegacyQuery, [search])
  return [new URLSearchParams(search), updateAdminQuery]
}

export function adminPageNumber(value: string | null) {
  const number = Number(value)
  return Number.isSafeInteger(number) && number > 0 ? number : 1
}

/** Invalid direct-link dates must never reach toISOString or the date inputs. */
export function adminDate(value: string | null): string | undefined {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined
  const instant = Date.parse(`${value}T00:00:00Z`)
  return Number.isFinite(instant) && new Date(instant).toISOString().slice(0, 10) === value
    ? value
    : undefined
}
