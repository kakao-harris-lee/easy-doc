/**
 * 카드 등록이 끝나지 못한 채 돌아온 결제 콜백의 안내 문구.
 *
 * 서버는 `GET /payments/toss/billing/callback`을 언제나 SPA로 돌려보내고, 실패는 쿼리
 * 한 값으로만 알린다 — 제공자가 등록 실패를 알리면 `failure`, 서버가 콜백 자체를 받지
 * 못했으면 `error`다. 두 값 모두 계약값이라 닫힌 맵으로만 해석하고, 제공자가 보낸 문구는
 * 화면에 옮기지 않는다.
 */

export type BillingFailureReason = 'canceled' | 'card_rejected' | 'card_unsupported' | 'failed'
export type BillingCallbackErrorKind = 'expired' | 'invalid' | 'unavailable'

const FAILURE_NOTICES: Record<BillingFailureReason, string> = {
  canceled: '카드 등록을 취소했습니다. 필요하면 다시 시작해 주세요.',
  card_rejected:
    '카드사에서 카드 등록을 거절했습니다. 카드번호, 유효기간, 생년월일(법인카드는 사업자등록번호)을 확인하고 다시 시도하거나 다른 카드를 사용해 주세요.',
  card_unsupported: '지원하지 않는 카드 종류입니다. 다른 카드로 다시 시도해 주세요.',
  failed: '카드 등록이 완료되지 않았습니다. 다시 시도해 주세요.',
}

// 이 세 문구는 「청구되지 않았다」고 말하지 않는다 — 확인하지 못한 상태가 이미 끝난
// 결제의 것일 수 있어서, 결제 상태를 직접 보라고만 한다.
const ERROR_NOTICES: Record<BillingCallbackErrorKind, string> = {
  expired:
    '카드 등록 요청 시간이 지났거나 요청을 찾을 수 없습니다. 아래에서 결제 상태를 확인하고, 필요하면 다시 시작해 주세요.',
  invalid:
    '카드 등록 결과를 확인하지 못했습니다. 아래에서 결제 상태를 확인하고, 필요하면 다시 시작해 주세요.',
  unavailable:
    '지금은 카드 등록 결과를 처리할 수 없습니다. 아래에서 결제 상태를 확인하고, 잠시 후 다시 시작해 주세요.',
}

/** 제공자가 알린 등록 실패의 안내. 모르는 값은 가장 적게 주장하는 `failed` 문구로 떨어진다. */
export function billingFailureNotice(value: string): string {
  return Object.hasOwn(FAILURE_NOTICES, value)
    ? FAILURE_NOTICES[value as BillingFailureReason]
    : FAILURE_NOTICES.failed
}

/** 서버가 콜백을 받지 못한 경우의 안내. 모르는 값은 `invalid` 문구로 떨어진다. */
export function billingCallbackErrorNotice(value: string): string {
  return Object.hasOwn(ERROR_NOTICES, value)
    ? ERROR_NOTICES[value as BillingCallbackErrorKind]
    : ERROR_NOTICES.invalid
}

/**
 * 콜백 쿼리에서 실패 안내를 읽는다. 값이 비어 있어도 그 갈래로 보고 기본 문구를 쓴다 —
 * `failure`·`error`가 실려 왔다는 사실 자체가 「끝나지 않았다」는 뜻이다.
 * `resume`·legacy 흐름이면 `null`이고, 그 흐름은 이 모듈을 거치지 않는다.
 */
export function readBillingCallbackNotice(query: URLSearchParams): string | null {
  const failure = query.get('failure')
  if (failure !== null) return billingFailureNotice(failure)
  const error = query.get('error')
  if (error !== null) return billingCallbackErrorNotice(error)
  return null
}
