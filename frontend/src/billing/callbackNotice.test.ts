import { describe, expect, it } from 'vitest'

import {
  billingCallbackErrorNotice,
  billingFailureNotice,
  readBillingCallbackNotice,
} from './callbackNotice'

describe('카드 등록 실패 안내', () => {
  it.each([
    ['canceled', '카드 등록을 취소했습니다. 필요하면 다시 시작해 주세요.'],
    [
      'card_rejected',
      '카드사에서 카드 등록을 거절했습니다. 카드번호, 유효기간, 생년월일(법인카드는 사업자등록번호)을 확인하고 다시 시도하거나 다른 카드를 사용해 주세요.',
    ],
    ['card_unsupported', '지원하지 않는 카드 종류입니다. 다른 카드로 다시 시도해 주세요.'],
    ['failed', '카드 등록이 완료되지 않았습니다. 다시 시도해 주세요.'],
  ])('%s는 그 갈래의 문구를 쓴다', (reason, notice) => {
    expect(billingFailureNotice(reason)).toBe(notice)
  })

  // 모르는 값에 제공자의 말을 옮기지 않는다 — 가장 적게 주장하는 문구로 떨어진다.
  it.each(['', 'UNKNOWN_CODE', 'toString', 'card_rejected '])(
    '모르는 값 %o은 failed 문구로 떨어진다',
    (reason) => {
      expect(billingFailureNotice(reason)).toBe(
        '카드 등록이 완료되지 않았습니다. 다시 시도해 주세요.',
      )
    },
  )
})

describe('콜백 처리 실패 안내', () => {
  // 세 문구 모두 「청구되지 않았다」고 말하지 않는다 — 그 상태는 이미 끝난 결제의 것일 수 있다.
  it.each([
    [
      'expired',
      '카드 등록 요청 시간이 지났거나 요청을 찾을 수 없습니다. 아래에서 결제 상태를 확인하고, 필요하면 다시 시작해 주세요.',
    ],
    [
      'invalid',
      '카드 등록 결과를 확인하지 못했습니다. 아래에서 결제 상태를 확인하고, 필요하면 다시 시작해 주세요.',
    ],
    [
      'unavailable',
      '지금은 카드 등록 결과를 처리할 수 없습니다. 아래에서 결제 상태를 확인하고, 잠시 후 다시 시작해 주세요.',
    ],
  ])('%s는 그 갈래의 문구를 쓴다', (kind, notice) => {
    expect(billingCallbackErrorNotice(kind)).toBe(notice)
  })

  it.each(['', 'nope', 'constructor'])('모르는 값 %o은 invalid 문구로 떨어진다', (kind) => {
    expect(billingCallbackErrorNotice(kind)).toBe(
      '카드 등록 결과를 확인하지 못했습니다. 아래에서 결제 상태를 확인하고, 필요하면 다시 시작해 주세요.',
    )
  })
})

describe('콜백 쿼리 읽기', () => {
  it('failure와 error를 각각 읽는다', () => {
    expect(readBillingCallbackNotice(new URLSearchParams('failure=card_unsupported'))).toBe(
      '지원하지 않는 카드 종류입니다. 다른 카드로 다시 시도해 주세요.',
    )
    expect(readBillingCallbackNotice(new URLSearchParams('error=unavailable'))).toBe(
      '지금은 카드 등록 결과를 처리할 수 없습니다. 아래에서 결제 상태를 확인하고, 잠시 후 다시 시작해 주세요.',
    )
  })

  it('둘이 함께 오면 제공자가 알린 실패를 먼저 말한다', () => {
    expect(readBillingCallbackNotice(new URLSearchParams('failure=canceled&error=invalid'))).toBe(
      '카드 등록을 취소했습니다. 필요하면 다시 시작해 주세요.',
    )
  })

  it('resume·legacy 콜백은 실패 안내가 아니다', () => {
    expect(readBillingCallbackNotice(new URLSearchParams('resume=opaque-id'))).toBeNull()
    expect(readBillingCallbackNotice(new URLSearchParams('authKey=a&customerKey=c'))).toBeNull()
    expect(readBillingCallbackNotice(new URLSearchParams(''))).toBeNull()
  })
})
