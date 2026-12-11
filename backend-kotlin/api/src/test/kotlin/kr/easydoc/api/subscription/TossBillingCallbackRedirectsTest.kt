package kr.easydoc.api.subscription

import ch.qos.logback.classic.Level
import ch.qos.logback.classic.spi.ILoggingEvent
import ch.qos.logback.core.read.ListAppender
import kr.easydoc.application.auth.TransactionRunner
import kr.easydoc.application.credit.CreditAccountRepository
import kr.easydoc.application.subscription.TossBillingCallbackArtifact
import kr.easydoc.application.subscription.TossBillingCallbackService
import kr.easydoc.application.subscription.TossBillingCallbackStore
import kr.easydoc.application.subscription.TossBillingService
import kr.easydoc.core.exceptions.StorageException
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.mockito.Mockito
import org.slf4j.Logger
import org.slf4j.LoggerFactory
import org.springframework.mock.web.MockHttpServletRequest
import java.time.Clock
import java.time.Instant
import java.time.ZoneOffset
import java.util.UUID

/**
 * 받아내지 못한 예외가 **사람이 보는 JSON 페이지**가 되지 않는지, 그리고 그 흔적에 요청 값이
 * 새지 않는지.
 *
 * 매핑된 세 갈래(만료·형식·요청 제한)는 `TossBillingCallbackRedirectReachTest` 가 실제 HTTP 로
 * 잰다. 여기서는 그 셋에 걸리지 **않는** 두 갈래만 본다 — 이 경계가 옮길 자리를 갖지 못한
 * 도메인 예외와, 아예 예상하지 못한 예외다. 둘 다 HTTP 없이 재는 편이 정확하다: 실패를 일으키는
 * 지점을 고를 수 있고, 로그 한 줄을 그대로 읽을 수 있다.
 *
 * 대역은 **저장소**다. `TossBillingCallbackService` 를 흉내 내지 않고 진짜를 쓰되 그 밑의
 * [TossBillingCallbackStore] 가 던지게 한다 — final 클래스에 이음매를 내지 않고도 예외가
 * `capture` 를 뚫고 나오는 길이 그대로 재현된다.
 */
class TossBillingCallbackRedirectsTest {
    @Test
    fun `a domain exception this boundary cannot map ends in the unavailable notice`() {
        val redirects = redirectsFailingWith { throw StorageException("state=$SECRET_STATE 보관에 실패했다") }

        val events = capture { assertThat(redirects.targetFor(request())).isEqualTo(UNAVAILABLE_TARGET) }

        val rendered = render(events)
        assertThat(rendered).contains("카드 등록 콜백이 옮기지 못한 도메인 예외", "StorageException")
        assertNothingLeaked(rendered)
    }

    @Test
    fun `an unexpected exception ends in the unavailable notice`() {
        val redirects =
            redirectsFailingWith {
                throw IllegalStateException("state=$SECRET_STATE authKey=$SECRET_AUTH 로 터졌다")
            }

        val events = capture { assertThat(redirects.targetFor(request())).isEqualTo(UNAVAILABLE_TARGET) }

        val rendered = render(events)
        assertThat(rendered).contains("카드 등록 콜백에서 처리하지 못한 예외", "IllegalStateException")
        assertNothingLeaked(rendered)
    }

    /**
     * 예외 메시지도, 요청이 실어 온 값도 로그에 없어야 한다. 무엇이 담길지 그 지점에서는 알 수
     * 없으므로 타입 이름만 남기는 것이 규약이다.
     */
    private fun assertNothingLeaked(rendered: String) {
        assertThat(rendered)
            .withFailMessage("로그에 예외 메시지가 실렸다 — 무엇이 담길지 알 수 없는 문자열이다:\n%s", rendered)
            .doesNotContain("보관에 실패했다", "로 터졌다")
        assertThat(rendered)
            .withFailMessage("로그에 요청이 보낸 값이 실렸다:\n%s", rendered)
            .doesNotContain(SECRET_STATE, SECRET_AUTH, SECRET_CUSTOMER, SECRET_CODE)
    }

    private fun request(): MockHttpServletRequest =
        MockHttpServletRequest().apply {
            setParameter("state", SECRET_STATE)
            setParameter("authKey", SECRET_AUTH)
            setParameter("customerKey", SECRET_CUSTOMER)
            setParameter("code", SECRET_CODE)
            setParameter("message", SECRET_MESSAGE)
        }

    private fun redirectsFailingWith(failure: () -> Nothing): TossBillingCallbackRedirects =
        TossBillingCallbackRedirects(service(ThrowingCallbackStore(failure)), BASE_URL)

    private fun service(store: TossBillingCallbackStore): TossBillingCallbackService =
        TossBillingCallbackService(
            store = store,
            toss = Mockito.mock(TossBillingService::class.java),
            accounts = Mockito.mock(CreditAccountRepository::class.java),
            transaction =
                object : TransactionRunner {
                    override fun <T> inTransaction(block: () -> T): T = block()
                },
            clock = Clock.fixed(Instant.parse("2026-12-11T00:00:00Z"), ZoneOffset.UTC),
            environment = "toss_test",
        )

    private class ThrowingCallbackStore(private val failure: () -> Nothing) : TossBillingCallbackStore {
        override fun save(artifact: TossBillingCallbackArtifact) = failure()

        override fun findByState(stateHash: String): TossBillingCallbackArtifact? = failure()

        override fun findByResume(resumeHash: String): TossBillingCallbackArtifact? = failure()

        override fun sessionMatches(artifact: TossBillingCallbackArtifact): Boolean = failure()

        override fun purge(now: Instant): Int = failure()
    }

    private fun capture(block: () -> Unit): List<ILoggingEvent> {
        val root = LoggerFactory.getLogger(Logger.ROOT_LOGGER_NAME) as ch.qos.logback.classic.Logger
        val appender = ListAppender<ILoggingEvent>().apply { start() }
        val previousLevel = root.level
        root.addAppender(appender)
        root.level = Level.TRACE
        try {
            block()
        } finally {
            root.level = previousLevel
            root.detachAppender(appender)
            appender.stop()
        }
        return appender.list.toList()
    }

    /** 메시지 · 인자 · 예외 체인까지 펼친 문자열. 어디로 새든 여기에 걸린다. */
    private fun render(events: List<ILoggingEvent>): String =
        buildString {
            events.forEach { event ->
                appendLine(event.formattedMessage)
                var throwable = event.throwableProxy
                while (throwable != null) {
                    appendLine("${throwable.className}: ${throwable.message}")
                    throwable = throwable.cause
                }
            }
        }

    private companion object {
        const val BASE_URL = "http://localhost:5173"
        const val UNAVAILABLE_TARGET = "$BASE_URL/billing/callback?error=unavailable"

        /** 한도 검사와 토큰 형식을 통과하는 43자 — 그래야 서비스까지 닿는다. */
        const val SECRET_STATE = "SECRETsss111222333444555666777888999000aaab"
        const val SECRET_AUTH = "SECRET-AUTH-VALUE"
        const val SECRET_CODE = "SECRET-PROVIDER-CODE"
        const val SECRET_MESSAGE = "SECRET-PROVIDER-MESSAGE"
        val SECRET_CUSTOMER: String = UUID.nameUUIDFromBytes("secret-customer".toByteArray()).toString()
    }
}
