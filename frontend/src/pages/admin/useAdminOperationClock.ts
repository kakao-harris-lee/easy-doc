import { useCallback, useEffect, useState } from 'react'
import type { AdminOperationItem } from '../../api/adminOperationsTypes'

const MINUTE_MS = 60_000

export function elapsedOperationMinutes(occurred: number, now: number) {
  return Math.max(0, Math.floor((now - occurred) / MINUTE_MS))
}

export function useAdminOperationClock(items?: AdminOperationItem[]) {
  const [now, setNow] = useState(() => Date.now())
  const updateNow = useCallback(() => setNow(Date.now()), [])
  const hasTimestamp = items?.some((item) => Number.isFinite(Date.parse(item.created_at ?? '')))
  useEffect(() => {
    if (!hasTimestamp) return
    const timer = window.setInterval(updateNow, MINUTE_MS)
    return () => window.clearInterval(timer)
  }, [hasTimestamp, updateNow])

  return { now, updateNow }
}
