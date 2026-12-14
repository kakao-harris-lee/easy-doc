export type BillingFocus = { id: string; kind: 'refund' | 'payment' | 'card_deletion' }

export function readBillingFocus(query: URLSearchParams): BillingFocus | undefined {
  const id = query.get('operation')
  const kind = query.get('operation_kind')
  if (
    id &&
    /^[a-zA-Z0-9_-]+$/.test(id) &&
    (kind === 'refund' || kind === 'payment' || kind === 'card_deletion')
  ) {
    return { id, kind }
  }
}

export function billingEnvironment(environment: string | null | undefined) {
  switch (environment) {
    case 'toss_live':
      return '실결제'
    case 'toss_test':
      return '테스트'
    case 'stub':
      return '모의'
    default:
      return '환경 미상'
  }
}
