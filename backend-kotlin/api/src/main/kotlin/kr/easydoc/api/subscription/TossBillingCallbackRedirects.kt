package kr.easydoc.api.subscription

import jakarta.servlet.http.HttpServletRequest
import kr.easydoc.application.subscription.TossBillingCallbackService
import kr.easydoc.application.subscription.TossBillingCaptureOutcome
import kr.easydoc.core.exceptions.EasyDocException
import kr.easydoc.core.exceptions.InvalidInputException
import kr.easydoc.core.exceptions.NotFoundException
import kr.easydoc.core.exceptions.RateLimitedException
import org.slf4j.Logger
import org.slf4j.LoggerFactory

/**
 * 공개 토스 복귀 지점이 **어디로 보내는가**. 그 한 가지만 정한다.
 *
 * 사람의 브라우저가 최상위 이동으로 닿는 자리라 어떤 갈래에서도 JSON 을 돌려줄 수 없다.
 * 2026-12-10 실결제에서 유효기간을 잘못 입력한 운영자가
 * `{"detail":"카드 등록 실패 코드가 올바르지 않습니다"}` 를 날것으로 봤다. 그래서 성공·제공자
 * 실패·거절을 모두 한 자리에서 Location 으로 바꾼다.
 *
 * 질의는 `resume`·`failure`·`error` 중 **정확히 하나**이고 모두 닫힌 값이다. 제공자가 준
 * `code`·`message`·`state`·`customerKey` 는 어디에도 되돌려 싣지 않는다.
 *
 * 「언제나 303」은 **애플리케이션 층의 보장**이다. 그 앞단은 이 보장 밖에 있다 — nginx 의
 * `limit_req` 가 돌려주는 429 페이지, 서블릿 컨테이너가 디스패처에 닿기 전에 끊는 400(잘못된
 * 질의 인코딩)·405 같은 것은 여기까지 오지 않는다. 그 자리들의 모양은 엣지 설정이 정한다.
 *
 * 컨트롤러에서 떼어 둔 이유는 바뀌는 이유가 다르기 때문이다 — 나머지 결제 오퍼레이션은 JSON
 * 계약을 따르고, 이 자리만 사람이 보는 화면으로 끝난다.
 */
class TossBillingCallbackRedirects(
    private val callbacks: TossBillingCallbackService,
    publicBaseUrl: String,
    private val limiter: TossBillingCallbackRateLimiter = TossBillingCallbackRateLimiter(),
) {
    private val screen = "${publicBaseUrl.trimEnd('/')}/billing/callback"

    /**
     * 이 요청이 가야 할 자리.
     *
     * 쿼리는 `@RequestParam` 이 아니라 요청에서 직접 읽는다. 선언하면 `TypedValueSlotInterceptor`
     * 가 컨트롤러보다 **먼저** 빈 값을 422 JSON 으로 끊어 위 보장이 깨지기 때문이다. 빈 값은
     * 「값 없음」으로 본다 — 그 해석 자체는 그 인터셉터와 같다.
     *
     * **이 저장소에서 그렇게 해도 되는 자리는 여기 하나다. 베껴 쓸 본보기가 아니다.** 여기는
     * API 오퍼레이션이 아니라 외부 제공자가 사용자의 브라우저를 돌려보내는 착지 지점이고, 그
     * 응답을 읽는 것이 프로그램이 아니라 사람이라서 생긴 예외다. 호출자가 JSON 을 읽는 자리는
     * 종전대로 `@RequestParam` 으로 선언하고 스키마 층 거절(422)을 그대로 받는다.
     *
     * `message` 는 읽지 않는다 — 받아들이되 저장도 기록도 하지 않는다는 뜻이다.
     */
    fun targetFor(request: HttpServletRequest): String =
        targetFor(
            supplied(request, "state"),
            supplied(request, "authKey"),
            supplied(request, "customerKey"),
            supplied(request, "code"),
        )

    @Suppress("TooGenericExceptionCaught") // 여기서 새는 예외는 사람이 보는 JSON 페이지가 된다.
    private fun targetFor(
        state: String?,
        authKey: String?,
        customerKey: String?,
        code: String?,
    ): String {
        // state 가 없으면 그 요청은 어떤 세션에도 묶이지 않는다 — 모르는 state 와 같은 안내다.
        if (state == null) return errorTarget(TossBillingCallbackError.EXPIRED)
        return try {
            limiter.check(state)
            when (val outcome = callbacks.capture(state, authKey, customerKey, code)) {
                is TossBillingCaptureOutcome.Staged -> target("resume=${outcome.resumeToken}")
                is TossBillingCaptureOutcome.Failed -> target("failure=${outcome.failure.wireName}")
            }
        } catch (_: NotFoundException) {
            errorTarget(TossBillingCallbackError.EXPIRED)
        } catch (_: InvalidInputException) {
            errorTarget(TossBillingCallbackError.INVALID)
        } catch (_: RateLimitedException) {
            errorTarget(TossBillingCallbackError.UNAVAILABLE)
        } catch (domain: EasyDocException) {
            // 이 갈래는 응답이 303 이라 GlobalExceptionHandler 에 닿지 않는다. 서버 쪽 흔적은
            // handleUnmapped 와 같은 모양으로 남긴다 — **두 갈래를 서로 다른 줄로** 찍어
            // 「우리가 옮기지 못했다」와 「예상 못 한 예외가 났다」가 운영 로그에서 갈리게 한다.
            // 「매핑되지 않은」이라고 적지 않는다 — 전역 핸들러가 매핑하는 예외(ConflictException
            // 등)도 이 경계에서는 옮길 자리가 없어 여기로 떨어지기 때문이다.
            log.error("카드 등록 콜백이 옮기지 못한 도메인 예외: {}", domain::class.java.simpleName)
            errorTarget(TossBillingCallbackError.UNAVAILABLE)
        } catch (unexpected: RuntimeException) {
            // 인자에는 타입만 넣는다. 쿼리 값(state·authKey·customerKey·code·message)과 예외
            // 메시지는 어느 줄에도 넣지 않는다 — 무엇이 담길지 이 지점에서는 알 수 없다.
            log.error("카드 등록 콜백에서 처리하지 못한 예외: {}", unexpected::class.java.simpleName)
            errorTarget(TossBillingCallbackError.UNAVAILABLE)
        }
    }

    /** 빈 문자열·공백뿐인 값은 그 값으로 무엇을 읽을지 정할 수 없으므로 없는 것으로 본다. */
    private fun supplied(
        request: HttpServletRequest,
        name: String,
    ): String? = request.getParameter(name)?.takeIf { it.isNotBlank() }

    private fun target(query: String): String = "$screen?$query"

    private fun errorTarget(error: TossBillingCallbackError): String = target("error=${error.wireName}")

    private companion object {
        val log: Logger = LoggerFactory.getLogger(TossBillingCallbackRedirects::class.java)
    }
}

/**
 * 카드 등록 결과를 **받아들이지 못한** 이유의 분류 — 제공자가 알린 실패와는 다른 축이다.
 *
 * 실패(`TossBillingCallbackFailure`)는 「카드 등록이 거절됐다」이고 이쪽은 「이 콜백 자체를
 * 처리할 수 없다」이다. 둘을 한 값으로 합치면 화면이 「카드를 바꿔 보세요」와 「처음부터 다시
 * 시작하세요」를 구분하지 못한다.
 *
 * HTTP 경계에만 있는 분류라 `api` 에 둔다 — 도메인 예외를 이 값으로 옮기는 일은 이 경계의
 * 몫이고, 서비스 안에서 분기 제어로 쓰이지 않는다.
 */
enum class TossBillingCallbackError(val wireName: String) {
    /** 모르는·만료된 state, 세션이나 고객이 맞지 않음, state 자체가 없음. */
    EXPIRED("expired"),

    /** 결과의 형식이 맞지 않음 — 성공과 실패를 함께 보냈거나 자격증명이 쓸 수 없는 모양. */
    INVALID("invalid"),

    /** 요청이 너무 잦거나 예상하지 못한 오류 — 잠시 뒤 다시 시도할 자리. */
    UNAVAILABLE("unavailable"),
}
