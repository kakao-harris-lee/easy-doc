import type { ReadingLevel } from '../api/types'

export const HOME_PATH = '/'
export const LOGIN_PATH = '/login'
export const SIGNUP_PATH = '/signup'
export const HISTORY_PATH = '/history'

export const TERMS_PATH = '/terms'
export const PRIVACY_PATH = '/privacy'

export const GUIDE_PATH = '/guide'

export const USAGE_PATH = '/usage'

export const ADMIN_PATH = '/admin'

export const ACCOUNT_SETTINGS_PATH = '/account'

export const EMAIL_VERIFICATION_PATH = '/verify-email'

export const RESET_PASSWORD_PATH = '/reset-password'

export const OAUTH_CALLBACK_PATH = '/auth/:provider/callback'

// 로그인 콜백과 달리 계정 연결 콜백은 인증된 세션에서만 처리한다.
export const OAUTH_LINK_CALLBACK_PATH = '/auth/:provider/link/callback'

export const CONVERSION_PATH = '/conversions/:conversionId'

export function conversionPath(conversionId: string): string {
  return `/conversions/${conversionId}`
}

export interface FromLocationState {
  from?: string
}

/**
 * 로그인 전 복귀할 내부 경로를 만든다.
 *
 * 결제 콜백의 새 흐름은 `resume` 식별자를 쿼리에 남겨야 하지만, 기존 토스
 * 콜백의 `authKey`·`customerKey`는 로그인 화면이나 히스토리로 전달하면 안 된다.
 * 외부 URL도 상태 값에 들어오지 않도록 origin을 현재 앱으로 고정한다.
 */
export function safeReturnPath(location: Pick<Location, 'pathname' | 'search' | 'hash'>): string {
  const params = new URLSearchParams(location.search)
  params.delete('authKey')
  params.delete('customerKey')
  params.delete('billingKey')
  const search = params.toString()
  return `${location.pathname}${search === '' ? '' : `?${search}`}${location.hash}`
}

/** 상태로 건너온 복귀 경로도 내부 경로와 안전한 결제 쿼리만 허용한다. */
export function sanitizeReturnPath(value: string | undefined): string {
  if (value === undefined || value === '') return HOME_PATH
  try {
    const url = new URL(value, window.location.origin)
    if (url.origin !== window.location.origin || !url.pathname.startsWith('/')) {
      return HOME_PATH
    }
    return safeReturnPath(url)
  } catch {
    return HOME_PATH
  }
}

export interface HomeNoticeState {
  notice?: string
  noticeTone?: 'success' | 'warning'
}

// sourceText·readingLevel은 최초 렌더 최적화용이며 서버 응답이 정본이다.
export interface SourceTextState {
  sourceText?: string
  /**
   * 생성 응답(`created.document.reading_level`)에서 옮긴 변환 레벨. 첫 폴링 응답이
   * 오기 전까지 진행 화면이 사용자가 고른 레벨을 그대로 보여주기 위한 값이다 —
   * 사용자 입력을 다시 신뢰하지 않고 서버가 접수한 값만 실어 보낸다.
   */
  readingLevel?: ReadingLevel
}

/**
 * 카드 등록이 끝나지 못했을 때 결제 콜백이 플랜·사용량 화면으로 실어 보내는 한 번짜리
 * 안내(`HomeNoticeState`와 같은 방식). 주소에 남기지 않으므로 새로고침·재방문에는 없다.
 */
export interface UsageNoticeState {
  notice?: string
}
