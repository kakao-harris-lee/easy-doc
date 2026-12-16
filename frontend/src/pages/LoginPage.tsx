import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom'

import { useAuth } from '../auth/context'
import { isOAuthProvider, startSocialLink } from '../auth/socialLogin'
import { AuthIntro } from '../components/AuthIntro'
import { CredentialsForm } from '../components/CredentialsForm'
import { SocialLoginButton } from '../components/SocialLoginButton'
import { TrialCreditSteps } from '../components/TrialCreditSteps'
import { SERVICE_DEFINITION } from '../content/identity'
import {
  HOME_PATH,
  RESET_PASSWORD_PATH,
  SIGNUP_PATH,
  sanitizeReturnPath,
  type FromLocationState,
} from '../routes/paths'

/**
 * 로그인 화면.
 *
 * `PageHeader`를 쓰지 않는다 — 그 컴포넌트는 작업 공간 맥락 라벨과 오른쪽 대표 행동을
 * 전제하는데, 인증 화면에는 아직 작업 공간이 없고 대표 행동은 폼의 제출 버튼 자체다.
 * 대신 §6.1이 정한 2단 배치(왼쪽 설명, 오른쪽 440px 인증 카드)를 따른다.
 *
 * DOM 순서는 폼이 먼저다. 모바일에서 폼을 먼저 보여야 하고(§6.1), 그래야 화면의 첫
 * 제목(h1)이 설명 영역보다 앞에 온다. 데스크톱의 좌우 배치는 `order`로만 바꾼다.
 */
export function LoginPage() {
  const { status, signIn } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()

  // 가드가 보내온 원래 목적지가 있으면 로그인 후 그리로 돌아간다.
  const from = sanitizeReturnPath((location.state as FromLocationState | null)?.from ?? HOME_PATH)

  // `OAuthCallbackPage`가 409(이미 같은 이메일로 가입됨)에서 이리로 보낼 때 싣는
  // 표시다 — 이 주소로 온 경우에만 로그인 성공 직후 그 제공자 계정 연결을 이어서
  // 시작한다. 지원하지 않는 값(오타·구값)이면 무시한다 — 라우트 `:provider` 세그먼트
  // 검증과 같은 기준(`isOAuthProvider`)을 쓴다.
  const linkParam = new URLSearchParams(location.search).get('link')
  const providerToLink = isOAuthProvider(linkParam) ? linkParam : null

  if (status === 'authenticated') {
    return <Navigate to={from} replace />
  }

  return (
    <div className="mx-auto grid w-full max-w-5xl items-start gap-10 py-4 sm:py-8 lg:grid-cols-[minmax(0,1fr)_440px] lg:gap-14">
      <section
        className="w-full max-w-[440px] justify-self-center lg:order-2"
        aria-labelledby="login-heading"
      >
        <div className="rounded-2xl border border-border bg-card p-5 shadow-card sm:p-9">
          <h1 id="login-heading" className="page-title">
            로그인
          </h1>
          <p className="mt-3 text-sm leading-6 text-muted-foreground">
            마지막으로 보던 작업 공간에서 문서 변환과 검수를 이어서 합니다.
          </p>
          {/* 실패 사유는 폼 맨 위에 남는 문단으로 표시된다(§6.1) — CredentialsForm이
              토스트가 아니라 화면에 유지되는 오류를 그린다. */}
          <CredentialsForm
            submitLabel="로그인"
            passwordAutoComplete="current-password"
            onSubmit={async (email, password) => {
              await signIn(email, password)
              if (providerToLink !== null) {
                try {
                  // 성공하면 이 함수가 곧장 제공자 인가 화면으로 이동시킨다 — 이어지는
                  // navigate는 실행되지 않는다.
                  await startSocialLink(providerToLink, from)
                  return
                } catch {
                  // 연결 시작 실패(네트워크 등)는 로그인 자체의 실패가 아니다 —
                  // CredentialsForm의 오류 배너를 켜지 않고 평소처럼 홈으로 보낸다.
                }
              }
              navigate(from, { replace: true })
            }}
          />
          <p className="mt-2 text-right text-sm">
            <Link
              to={RESET_PASSWORD_PATH}
              className="inline-flex min-h-11 items-center underline underline-offset-4"
            >
              비밀번호를 잊으셨나요?
            </Link>
          </p>
          <div className="mt-7 flex items-center gap-3" aria-hidden="true">
            <span className="h-px flex-1 bg-border" />
            <span className="text-xs text-muted-foreground">또는</span>
            <span className="h-px flex-1 bg-border" />
          </div>
          <SocialLoginButton provider="google" returnTo={from} />
          <SocialLoginButton provider="kakao" returnTo={from} />
          <SocialLoginButton provider="naver" returnTo={from} />
          <section aria-labelledby="login-signup-cta" className="mt-7 border-t border-border pt-6">
            <p id="login-signup-cta" className="text-center text-sm text-muted-foreground">
              아직 계정이 없으신가요?
            </p>
            <Link
              to={SIGNUP_PATH}
              className="mt-3 flex h-12 w-full items-center justify-center rounded-full border-[1.5px] border-primary text-base font-bold text-primary no-underline transition-colors duration-150 hover:bg-secondary active:translate-y-px"
            >
              회원가입
            </Link>
          </section>
        </div>
      </section>
      <AuthIntro headingId="login-intro-heading" summary={SERVICE_DEFINITION}>
        <TrialCreditSteps className="mt-7" />
      </AuthIntro>
    </div>
  )
}
