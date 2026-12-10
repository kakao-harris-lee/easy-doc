// 월 구독 가격표. 결제 가능 여부와 결제 환경은 서버 응답을 따른다.
// 공백 포함 원문 100자마다 0.1크레딧으로 계산하며, 최초 변환과 재변환 모두 이용량에 포함한다.
// 가격·제공량 숫자는 이 파일 한 곳에만 둔다 — 화면·고지·가이드가 모두 여기서 읽는다.

import type { SubscriptionPlanId } from '../../api/subscriptions'

export interface TargetPlanFeature {
  label: string
}

export interface TargetPlan {
  id: SubscriptionPlanId
  name: string
  audience: string
  monthlyCredits: number
  /** 제공량을 공백 포함 원문 글자 수로 환산한 문구. */
  sourceCharacters: string
  pageEquivalent: string
  monthlyPriceWon: number
  monthlyPriceLabel: string
  /** 이 플랜의 유료 조건이 시행된 날. 약관 부칙과 같은 값이다. */
  paidServiceStart: string
  features: readonly TargetPlanFeature[]
}

/** 세 플랜의 기능은 같다 — 제공량과 가격만 다르다. */
export const COMMON_PLAN_FEATURES: readonly TargetPlanFeature[] = [
  { label: '텍스트 변환' },
  { label: '쉬운 말 사전 추천' },
  { label: 'DOCX, HWPX, TEXT 내려받기' },
]

export const TARGET_PLANS: readonly TargetPlan[] = [
  {
    id: 'start',
    name: 'Start',
    audience: '가끔 글을 바꿀 때',
    monthlyCredits: 50,
    sourceCharacters: '공백 포함 원문 5만 자',
    pageEquivalent: '약 25페이지 상당',
    monthlyPriceWon: 99_000,
    monthlyPriceLabel: '99,000원',
    paidServiceStart: '2026년 11월 1일',
    features: COMMON_PLAN_FEATURES,
  },
  {
    id: 'basic',
    name: 'Basic',
    audience: '꾸준히 글을 바꿀 때',
    monthlyCredits: 200,
    sourceCharacters: '공백 포함 원문 20만 자',
    pageEquivalent: '약 100페이지 상당',
    monthlyPriceWon: 190_000,
    monthlyPriceLabel: '190,000원',
    paidServiceStart: '2026년 12월 11일',
    features: COMMON_PLAN_FEATURES,
  },
  {
    id: 'pro',
    name: 'Pro',
    audience: '많은 글을 자주 바꿀 때',
    monthlyCredits: 1_000,
    sourceCharacters: '공백 포함 원문 100만 자',
    pageEquivalent: '약 500페이지 상당',
    monthlyPriceWon: 599_000,
    monthlyPriceLabel: '599,000원',
    paidServiceStart: '2026년 12월 11일',
    features: COMMON_PLAN_FEATURES,
  },
]
