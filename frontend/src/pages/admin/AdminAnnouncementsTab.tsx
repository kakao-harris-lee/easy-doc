import { useEffect, useId, useRef, useState } from 'react'
import type { FormEvent } from 'react'

import { ApiError } from '../../api/client'
import {
  createAdminAnnouncement,
  listAdminAnnouncements,
  updateAdminAnnouncement,
} from '../../api/admin'
import type { AnnouncementResponse } from '../../api/types'
import { Badge } from '../../components/ui/Badge'
import { Button } from '../../components/ui/Button'
import './adminSecondaryTabs.css'

/** `AnnouncementCreateRequest.body`·`AnnouncementUpdateRequest.body`와 같은 상한. */
const MAX_BODY_LENGTH = 500

const LIST_ERROR_MESSAGE = '공지 목록을 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.'
const CREATE_ERROR_MESSAGE = '공지를 만들지 못했습니다. 잠시 후 다시 시도해 주세요.'
const UPDATE_ERROR_MESSAGE = '공지를 수정하지 못했습니다. 잠시 후 다시 시도해 주세요.'

/** 공지 만들기 폼. 성공하면 새 공지를 위로 얹고 문구는 비운다. */
function CreateAnnouncementForm({
  onCreated,
}: {
  onCreated: (created: AnnouncementResponse) => void
}) {
  const [body, setBody] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const createLock = useRef(false)
  const [error, setError] = useState<string | null>(null)
  const bodyId = useId()

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (createLock.current) return
    setError(null)
    if (body.trim() === '') {
      setError('공지 내용을 입력해 주세요.')
      return
    }
    if (!confirmed) {
      setError('미리보기를 확인하고 게시 확인을 선택해 주세요.')
      return
    }
    createLock.current = true
    setSubmitting(true)
    try {
      const created = await createAdminAnnouncement({ body })
      setBody('')
      setConfirmed(false)
      onCreated(created)
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : CREATE_ERROR_MESSAGE)
    } finally {
      createLock.current = false
      setSubmitting(false)
    }
  }

  return (
    <form
      className="admin-secondary-card flex flex-col gap-3"
      aria-label="공지 만들기"
      onSubmit={(event) => void handleSubmit(event)}
    >
      {error !== null && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <h2 className="font-semibold">새 공지</h2>
      <div className="field">
        <label htmlFor={bodyId}>공지 내용</label>
        <textarea
          id={bodyId}
          className="review-textarea min-h-24"
          maxLength={MAX_BODY_LENGTH}
          disabled={submitting}
          value={body}
          onChange={(event) => {
            setBody(event.target.value)
            setConfirmed(false)
          }}
        />
        <p className="field-hint">
          {body.length}/{MAX_BODY_LENGTH}자 · 게시 즉시 모든 사용자가 볼 수 있습니다.
        </p>
      </div>
      {body.trim() && <AnnouncementPreview body={body} />}
      <label className="admin-secondary-check">
        <input
          type="checkbox"
          disabled={submitting || body.trim() === ''}
          checked={confirmed}
          onChange={(e) => setConfirmed(e.target.checked)}
        />
        미리보기를 확인했으며 모든 사용자에게 즉시 게시합니다.
      </label>
      <Button type="submit" loading={submitting} className="self-start">
        {submitting ? '게시 중…' : '즉시 게시'}
      </Button>
    </form>
  )
}

/** 공지 한 줄 — 본문 미리보기, 활성 토글, 본문 고치기(펼치면 폼이 된다). */
function AnnouncementRow({
  announcement,
  onUpdated,
}: {
  announcement: AnnouncementResponse
  onUpdated: (updated: AnnouncementResponse) => void
}) {
  const [editing, setEditing] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const [draft, setDraft] = useState(announcement.body)
  const [toggling, setToggling] = useState(false)
  const rowLock = useRef(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const bodyId = useId()
  // 고치기 폼이 이 id로 aria-describedby를 건다 — 원문 미리보기가 늘 DOM에 있어야
  // 참조가 실재한다("aria 참조가 실재하는 요소를 가리킨다" 규칙, a11y.test.tsx).
  const previewId = useId()

  async function handleToggleActive(): Promise<void> {
    if (rowLock.current || editing) return
    setError(null)
    if (!announcement.active && !confirmed) {
      setError('미리보기를 확인하고 게시 확인을 선택해 주세요.')
      return
    }
    rowLock.current = true
    setToggling(true)
    try {
      const updated = await updateAdminAnnouncement(announcement.id, {
        active: !announcement.active,
      })
      onUpdated(updated)
      setConfirmed(false)
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : UPDATE_ERROR_MESSAGE)
    } finally {
      rowLock.current = false
      setToggling(false)
    }
  }

  async function handleSave(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (rowLock.current) return
    setError(null)
    if (draft.trim() === '') {
      setError('공지 내용을 입력해 주세요.')
      return
    }
    if (announcement.active && !confirmed) {
      setError('미리보기를 확인하고 게시 확인을 선택해 주세요.')
      return
    }
    rowLock.current = true
    setSaving(true)
    try {
      const updated = await updateAdminAnnouncement(announcement.id, { body: draft })
      onUpdated(updated)
      setEditing(false)
      setConfirmed(false)
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : UPDATE_ERROR_MESSAGE)
    } finally {
      rowLock.current = false
      setSaving(false)
    }
  }

  return (
    <li className="admin-secondary-card flex flex-col gap-3">
      {error !== null && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <Badge tone={announcement.active ? 'success' : 'neutral'}>
            {announcement.active ? '활성' : '비활성'}
          </Badge>
          {/* 고치는 중에도 감추지 않는다 — 고치기 폼의 aria-describedby가 이 문단을
              가리키므로(원문 확인용), 편집 중에 사라지면 깨진 참조가 된다. */}
          <p id={previewId} className="mt-2 whitespace-pre-wrap text-foreground">
            {announcement.body}
          </p>
          <p className="text-sm text-muted-foreground">
            작성: {new Date(announcement.created_at).toLocaleString('ko-KR')} · 수정:{' '}
            {new Date(announcement.updated_at).toLocaleString('ko-KR')}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            loading={toggling}
            disabled={editing}
            onClick={() => void handleToggleActive()}
          >
            {announcement.active ? '비활성으로 전환' : '활성으로 전환'}
          </Button>
          {!editing && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={toggling}
              onClick={() => {
                setDraft(announcement.body)
                setEditing(true)
                setConfirmed(false)
              }}
            >
              고치기
            </Button>
          )}
        </div>
      </div>

      {(editing ? announcement.active : !announcement.active) && (
        <>
          <AnnouncementPreview body={editing ? draft : announcement.body} />
          <label className="admin-secondary-check">
            <input
              type="checkbox"
              checked={confirmed}
              disabled={saving || toggling}
              onChange={(e) => setConfirmed(e.target.checked)}
            />
            미리보기를 확인했으며 모든 사용자에게 즉시 게시합니다.
          </label>
        </>
      )}
      {editing && (
        <form
          className="flex flex-col gap-3"
          aria-label="공지 고치기"
          aria-describedby={previewId}
          onSubmit={(event) => void handleSave(event)}
        >
          <div className="field">
            <label htmlFor={bodyId}>공지 내용</label>
            <textarea
              id={bodyId}
              className="review-textarea min-h-24"
              maxLength={MAX_BODY_LENGTH}
              value={draft}
              disabled={saving}
              onChange={(event) => {
                setDraft(event.target.value)
                setConfirmed(false)
              }}
            />
          </div>
          <div className="flex gap-3">
            <Button type="submit" loading={saving}>
              {saving ? '저장하는 중…' : '저장'}
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setEditing(false)
                setConfirmed(false)
              }}
              disabled={saving}
            >
              취소
            </Button>
          </div>
        </form>
      )}
    </li>
  )
}

/** 「공지」 탭 — 작성·활성 토글·본문 고치기 (어드민 최소, 계약 2.25.0). */
export function AdminAnnouncementsTab() {
  const [items, setItems] = useState<AnnouncementResponse[]>([])
  const [reload, setReload] = useState(0)
  const [message, setMessage] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    listAdminAnnouncements(controller.signal)
      .then((response) => {
        if (controller.signal.aborted) return
        setItems(response.items)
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
  }, [reload])

  function handleCreated(created: AnnouncementResponse): void {
    setItems((current) => [created, ...current])
    setMessage('모든 사용자에게 공지를 게시했습니다.')
  }

  function handleUpdated(updated: AnnouncementResponse): void {
    setItems((current) => current.map((item) => (item.id === updated.id ? updated : item)))
    setMessage('공지 변경을 저장했습니다.')
  }

  return (
    <div className="admin-secondary-tab flex flex-col gap-4">
      <CreateAnnouncementForm onCreated={handleCreated} />
      {message && (
        <p role="status" className="text-sm text-success">
          {message}
        </p>
      )}
      <h2 className="font-semibold">기존 공지</h2>

      {error !== null && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {error !== null && (
        <Button
          variant="outline"
          className="self-start"
          onClick={() => {
            setLoading(true)
            setError(null)
            setReload((n) => n + 1)
          }}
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
        <ul aria-label="공지 목록" className="flex flex-col gap-3">
          {items.length === 0 ? (
            <li className="text-muted-foreground">아직 만든 공지가 없습니다.</li>
          ) : (
            items.map((item) => (
              <AnnouncementRow key={item.id} announcement={item} onUpdated={handleUpdated} />
            ))
          )}
        </ul>
      )}
    </div>
  )
}

function AnnouncementPreview({ body }: { body: string }) {
  return (
    <section aria-label="공지 노출 미리보기" className="border-b border-border bg-accent/40 p-4">
      <p className="mb-2 text-sm">게시 후 노출 미리보기</p>
      <div className="flex items-start justify-between gap-3 rounded-[10px] border border-border bg-card px-4 py-3">
        <p className="m-0 whitespace-pre-wrap text-sm text-foreground">{body}</p>
        <span className="shrink-0 text-sm">닫기</span>
      </div>
    </section>
  )
}
