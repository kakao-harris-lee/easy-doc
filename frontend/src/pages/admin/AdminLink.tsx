import type { ComponentProps, MouseEvent } from 'react'
import { adminHref, useAdminQuery } from './useAdminQuery'
import type { AdminQueryValues } from './useAdminQuery'

type AdminLinkProps = Omit<ComponentProps<'a'>, 'href'> & {
  query: AdminQueryValues
  carryFilters?: boolean
  onNavigate?: () => void
}

export function AdminLink({
  children,
  query,
  carryFilters,
  onNavigate,
  onClick,
  ...props
}: AdminLinkProps) {
  const [current, update] = useAdminQuery()

  function navigate(event: MouseEvent<HTMLAnchorElement>) {
    onClick?.(event)
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      event.shiftKey ||
      props.target
    )
      return
    event.preventDefault()
    event.currentTarget.focus({ preventScroll: true })
    update(query)
    onNavigate?.()
  }

  return (
    <a {...props} href={adminHref(query, carryFilters ? current : undefined)} onClick={navigate}>
      {children}
    </a>
  )
}
