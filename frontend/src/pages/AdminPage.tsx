import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { ComponentType, FormEvent, KeyboardEvent } from 'react'
import {
  Archive,
  Bell,
  ChartColumn,
  CircleAlert,
  House,
  Inbox,
  Mail,
  Menu,
  MessageSquare,
  ReceiptText,
  Search,
  Users,
} from 'lucide-react'

import { Button } from '../components/ui/Button'
import { AdminAnnouncementsTab } from './admin/AdminAnnouncementsTab'
import { AdminDashboard } from './admin/AdminDashboard'
import { AdminErrorsTab } from './admin/AdminErrorsTab'
import { AdminFeedbackTab } from './admin/AdminFeedbackTab'
import { AdminInvoicesTab } from './admin/AdminInvoicesTab'
import { AdminLink } from './admin/AdminLink'
import { AdminMetricsTab } from './admin/AdminMetricsTab'
import { AdminNotificationsTab } from './admin/AdminNotificationsTab'
import { AdminOperationsTab } from './admin/AdminOperationsTab'
import { AdminRetainedTransactionsTab } from './admin/AdminRetainedTransactionsTab'
import { AdminWorkspacesTab } from './admin/AdminWorkspacesTab'
import { retainAdminHistory, useAdminQuery, workspaceListQuery } from './admin/useAdminQuery'
import './admin/AdminShell.css'

const groups = [
  {
    label: '개요와 지표',
    items: [
      { key: 'dashboard', label: '관리 개요', icon: House },
      { key: 'metrics', label: '월별 지표', icon: ChartColumn },
    ],
  },
  {
    label: '업무 처리',
    items: [
      { key: 'operations', label: '처리할 일', icon: Inbox },
      { key: 'notifications', label: '메일', icon: Mail },
      { key: 'invoices', label: '세금계산서', icon: ReceiptText },
    ],
  },
  {
    label: '고객과 거래',
    items: [
      { key: 'workspaces', label: '워크스페이스', icon: Users },
      { key: 'retained-transactions', label: '보존 거래', icon: Archive },
      { key: 'feedback', label: '사용자 의견', icon: MessageSquare },
    ],
  },
  {
    label: '운영',
    items: [
      { key: 'errors', label: '오류', icon: CircleAlert },
      { key: 'announcements', label: '공지', icon: Bell },
    ],
  },
] as const
const tabs = groups.flatMap((group) => group.items.map((item) => item))
type TabKey = (typeof tabs)[number]['key']
const persistentTabs = new Set<TabKey>(['announcements', 'invoices', 'retained-transactions'])

const panels = {
  metrics: AdminMetricsTab,
  operations: AdminOperationsTab,
  notifications: AdminNotificationsTab,
  invoices: AdminInvoicesTab,
  'retained-transactions': AdminRetainedTransactionsTab,
  feedback: AdminFeedbackTab,
  errors: AdminErrorsTab,
  announcements: AdminAnnouncementsTab,
}

const descriptions: Record<TabKey, string> = {
  dashboard: '고객을 찾고, 처리할 일을 확인하고, 월별 이용·결제 지표를 살펴봅니다.',
  metrics: '월과 조회 범위를 선택해 이용·결제 지표를 확인합니다.',
  operations: '결제·환불과 운영 작업의 상태를 확인합니다.',
  notifications: '발송 상태와 최근 시도를 확인합니다.',
  invoices: '세금계산서 발급 요청을 확인합니다.',
  workspaces: '고객의 구독·결제·크레딧을 작업 공간별로 확인합니다.',
  'retained-transactions': '보존 거래와 후속 처리를 확인합니다.',
  feedback: '사용자가 남긴 의견을 확인합니다.',
  errors: '서비스 오류와 발생 이력을 확인합니다.',
  announcements: '사용자에게 표시할 공지를 관리합니다.',
}

function AdminPanelMount({
  Panel,
  active,
  persistent,
}: {
  Panel: ComponentType
  active: boolean
  persistent: boolean
}) {
  const [visited, setVisited] = useState(active)
  if (!persistent) return active ? <Panel /> : null
  if (!active && !visited) return null
  if (active && !visited) setVisited(true)
  return (
    <div hidden={!active}>
      <Panel />
    </div>
  )
}

export function AdminPage() {
  const [query, update] = useAdminQuery()
  const active = tabs.find((item) => item.key === query.get('tab')) ?? groups[0].items[0]
  const [workspaceSearchDraft, setWorkspaceSearchDraft] = useState<{
    applied: string
    value: string
  }>()

  const [workspaceChoices, setWorkspaceChoices] = useState<Record<string, string>>({})
  const [open, setOpen] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  const searchField = useRef<HTMLInputElement>(null)
  const menu = useRef<HTMLButtonElement>(null)
  const previousTab = useRef(active.key)
  useEffect(retainAdminHistory, [])
  useLayoutEffect(() => {
    if (previousTab.current !== active.key) {
      previousTab.current = active.key
      heading.current?.focus()
    }
  }, [active.key])

  function closeMenuOnEscape(event: KeyboardEvent<HTMLElement>) {
    if (open && event.key === 'Escape') {
      event.preventDefault()
      setOpen(false)
      menu.current?.focus()
    }
  }

  function handleMenuKeys(event: KeyboardEvent<HTMLAnchorElement>) {
    closeMenuOnEscape(event)
    const anchors = Array.from(event.currentTarget.closest('nav')?.querySelectorAll('a') ?? [])
    const index = anchors.indexOf(event.currentTarget)
    if (index === -1) return
    const step =
      event.key === 'ArrowDown' || event.key === 'ArrowRight'
        ? 1
        : event.key === 'ArrowUp' || event.key === 'ArrowLeft'
          ? -1
          : 0
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? anchors.length - 1
          : step
            ? (index + step + anchors.length) % anchors.length
            : -1
    if (next >= 0) {
      event.preventDefault()
      anchors[next]?.focus()
    }
  }

  function applySearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const submitted = new FormData(event.currentTarget).get('customer-query')
    update({
      tab: 'workspaces',
      q: typeof submitted === 'string' ? submitted.trim() : undefined,
      workspace: undefined,
      workspace_page: '1',
      origin: undefined,
      month: undefined,
      operation: undefined,
      operation_kind: undefined,
      credit_kind: undefined,
      credit_page: undefined,
      payment_page: undefined,
    })
    heading.current?.focus()
  }

  return (
    <section className="admin-shell" aria-labelledby="admin-panel-heading">
      <a className="admin-content-skip" href="#admin-panel-heading">
        관리자 본문 바로가기
      </a>
      <aside className="admin-sidebar" aria-label="관리자 메뉴 영역">
        <div className="admin-sidebar-heading">
          <p className="font-semibold">관리자</p>
          <Button
            variant="outline"
            ref={menu}
            className="admin-mobile-menu"
            aria-expanded={open}
            aria-controls="admin-navigation"
            onClick={() => setOpen((value) => !value)}
            onKeyDown={closeMenuOnEscape}
          >
            <Menu size={18} aria-hidden="true" /> {open ? '관리자 메뉴 닫기' : '관리자 메뉴 열기'}
          </Button>
        </div>
        <nav
          aria-label="관리자 메뉴"
          id="admin-navigation"
          className="admin-navigation"
          data-open={open}
        >
          {groups.map((group) => (
            <div key={group.label} className="admin-menu-group">
              <p>{group.label}</p>
              <ul>
                {group.items.map(({ key, label, icon: Icon }) => (
                  <li key={key}>
                    <AdminLink
                      carryFilters
                      query={
                        key === 'workspaces'
                          ? workspaceListQuery
                          : { tab: key === 'dashboard' ? undefined : key }
                      }
                      onKeyDown={handleMenuKeys}
                      aria-current={active.key === key ? 'page' : undefined}
                      data-admin-focus={`navigation-${key}`}
                      onNavigate={() => setOpen(false)}
                    >
                      <Icon size={17} aria-hidden="true" /> {label}
                    </AdminLink>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
      </aside>
      <div id="admin-content" className="admin-content">
        <form
          role="search"
          aria-label="고객 검색"
          className="admin-customer-search"
          onSubmit={applySearch}
          autoComplete="off"
        >
          <label htmlFor="admin-global-search" className="font-semibold">
            고객 검색
          </label>
          <input
            key={query.get('q') ?? ''}
            ref={searchField}
            id="admin-global-search"
            name="customer-query"
            type="search"
            defaultValue={query.get('q') ?? ''}
            aria-describedby="admin-global-search-help"
            placeholder="작업 공간명·이메일"
            spellCheck={false}
            data-admin-focus="customer-search"
          />
          <span id="admin-global-search-help" className="sr-only">
            워크스페이스 이름 또는 소유자 이메일을 입력하세요.
          </span>
          <Button type="submit" data-admin-focus="customer-search-submit">
            <Search size={17} aria-hidden="true" /> 검색
          </Button>
        </form>

        <header className="admin-page-heading">
          <h1 id="admin-panel-heading" ref={heading} tabIndex={-1}>
            {active.label}
          </h1>
          <p className="text-sm text-muted-foreground">{descriptions[active.key]}</p>
        </header>

        {active.key === 'dashboard' && (
          <AdminDashboard focusSearch={() => searchField.current?.focus()} />
        )}
        {active.key === 'workspaces' && (
          <AdminWorkspacesTab
            searchDraft={workspaceSearchDraft}
            onSearchDraftChange={setWorkspaceSearchDraft}
            workspaceChoices={workspaceChoices}
            onWorkspaceChoicesChange={setWorkspaceChoices}
          />
        )}
        {(
          Object.entries(panels) as Array<
            [keyof typeof panels, (typeof panels)[keyof typeof panels]]
          >
        ).map(([key, Panel]) => (
          <AdminPanelMount
            key={key}
            Panel={Panel}
            active={active.key === key}
            persistent={persistentTabs.has(key)}
          />
        ))}
      </div>
    </section>
  )
}
