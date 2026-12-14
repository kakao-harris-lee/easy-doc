package kr.easydoc.api

import kr.easydoc.application.subscription.TossGateway
import kr.easydoc.application.subscription.TossPayment
import kr.easydoc.core.security.Secret
import kr.easydoc.infrastructure.DatabaseHandle
import kr.easydoc.infrastructure.PostgresTestSupport
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.boot.test.context.TestConfiguration
import org.springframework.boot.test.web.server.LocalServerPort
import org.springframework.context.annotation.Bean
import org.springframework.context.annotation.Primary
import org.springframework.test.context.ActiveProfiles
import org.springframework.test.context.DynamicPropertyRegistry
import org.springframework.test.context.DynamicPropertySource
import tools.jackson.databind.ObjectMapper
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.util.UUID

/**
 * 공개 토스 복귀 지점은 **사람의 브라우저가 최상위 이동으로 닿는 자리**다. 어떤 갈래에서도
 * JSON 을 돌려주지 않고, 303 으로 화면 경로에 보낸다.
 *
 * 2026-12-10 실결제: 운영자가 유효기간을 잘못 입력하자 토스가
 * `code=REJECT_CARD_COMPANY&message=A2:유효기간오류` 로 돌려보냈고, 그 코드가 허용 목록 밖이라
 * 브라우저에 `{"detail":"카드 등록 실패 코드가 올바르지 않습니다"}` 가 날것으로 보였다.
 *
 * Location 의 질의는 `resume`·`failure`·`error` 중 **정확히 하나**이고 모두 닫힌 값이다 —
 * 제공자가 준 `code`·`message`·`state`·`customerKey` 는 어디에도 싣지 않는다.
 */
@SpringBootTest(
    webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
    properties = [
        "easydoc.auth.jwt-secret=callback-redirect-test-secret-long-enough-for-jwt",
        "easydoc.payment.provider=toss_test",
        "easydoc.payment.purchase-enabled=true",
        "easydoc.payment.toss-client-key=test_ck_fixture",
        "easydoc.payment.toss-secret-key=test_sk_fixture",
        "easydoc.app.public-base-url=$CALLBACK_PUBLIC_BASE_URL",
    ],
)
@ActiveProfiles("test")
class TossBillingCallbackRedirectReachTest {
    @LocalServerPort private var port = 0

    private val json = ObjectMapper()
    private val client = HttpClient.newHttpClient()

    /** 보고된 사고 그대로 — 그 코드와 메시지가 응답 어디에도 남지 않는다. */
    @Test
    fun `the reported expiry rejection redirects instead of answering JSON`() {
        val state = beginSession().state

        // `message` 는 선언조차 하지 않는다 — 받되 읽지 않는다는 뜻이다.
        val message = "A2%3A%EC%9C%A0%ED%9A%A8%EA%B8%B0%EA%B0%84%EC%98%A4%EB%A5%98"
        val response = callback("state=$state&code=REJECT_CARD_COMPANY&message=$message")

        assertThat(response.statusCode()).isEqualTo(303)
        assertThat(location(response)).isEqualTo("$CALLBACK_PUBLIC_BASE_URL/billing/callback?failure=card_rejected")
        assertThat(response.body()).isEmpty()
        assertThat(response.headers().firstValue("Referrer-Policy").orElse(null)).isEqualTo("no-referrer")
        assertThat(wholeResponse(response)).doesNotContain("REJECT", "A2", "유효기간", "detail")
    }

    /** 실패는 아무것도 쓰지 않으므로 같은 세션에 열세 번 물어도 결과가 달라지지 않는다. */
    @Test
    fun `every provider code lands in one of the four closed categories`() {
        val state = beginSession().state
        listOf(
            "PAY_PROCESS_CANCELED" to "canceled",
            "NOT_SUPPORTED_CARD_TYPE" to "card_unsupported",
            "REJECT_CARD_COMPANY" to "card_rejected",
            "INVALID_CARD_EXPIRATION" to "card_rejected",
            "INVALID_CARD_NUMBER" to "card_rejected",
            "INVALID_CARD_IDENTITY" to "card_rejected",
            "INVALID_BIRTH_DAY_FORMAT" to "card_rejected",
            "INVALID_STOPPED_CARD" to "card_rejected",
            "INVALID_CARD_LOST_OR_STOLEN" to "card_rejected",
            "EXCEED_MAX_AUTH_COUNT" to "card_rejected",
            "PAY_PROCESS_ABORTED" to "failed",
            "SOMETHING_TOSS_ADDED_LAST_WEEK" to "failed",
            "X".repeat(CODE_OVERLONG) to "failed",
        ).forEach { (code, expected) ->
            val response = callback("state=$state&code=$code")

            assertThat(response.statusCode()).describedAs(code).isEqualTo(303)
            assertThat(location(response))
                .describedAs(code)
                .isEqualTo("$CALLBACK_PUBLIC_BASE_URL/billing/callback?failure=$expected")
        }
    }

    /** 빈 `code` 는 값이 없는 것과 같다 — 실패 통지가 아니라 성공 결과로 읽는다. */
    @Test
    fun `a blank code is treated as absent`() {
        val begun = beginSession()

        val response = callback("state=${begun.state}&code=&authKey=synthetic-auth&customerKey=${begun.customer}")

        assertThat(response.statusCode()).isEqualTo(303)
        assertThat(location(response)).startsWith("$CALLBACK_PUBLIC_BASE_URL/billing/callback?resume=")
    }

    @Test
    fun `a callback that cannot be bound to a live session ends in the expired notice`() {
        val unknown = "a".repeat(STATE_LENGTH)
        assertThat(location(callback("state=$unknown"))).isEqualTo(errorTarget("expired"))
        assertThat(location(callback("state=$unknown&code=REJECT_CARD_COMPANY"))).isEqualTo(errorTarget("expired"))

        // state 자체가 없거나 빈 값이면 어떤 세션에도 묶이지 않는다. 필수 파라미터 거절(JSON)을
        // 타지 않는다는 것이 요점이다.
        assertThat(location(callback(null))).isEqualTo(errorTarget("expired"))
        assertThat(location(callback("state="))).isEqualTo(errorTarget("expired"))
        assertThat(location(callback("authKey=synthetic-auth"))).isEqualTo(errorTarget("expired"))

        val begun = beginSession()
        database.execute(
            "UPDATE toss_billing_callbacks SET state_expires_at = now() - interval '1 hour' " +
                "WHERE workspace_id='${begun.workspace}'",
        )
        assertThat(location(callback("state=${begun.state}&code=REJECT_CARD_COMPANY")))
            .isEqualTo(errorTarget("expired"))
    }

    @Test
    fun `a result we cannot read ends in the invalid notice`() {
        val begun = beginSession()

        // 성공과 실패를 함께 보낸 결과는 어느 쪽도 아니다.
        assertThat(location(callback("state=${begun.state}&code=PAY_PROCESS_CANCELED&authKey=synthetic-auth")))
            .isEqualTo(errorTarget("invalid"))
        // 고객 식별자가 UUID 가 아니다 — 프레임워크의 타입 거절(JSON)을 타지 않는다.
        assertThat(location(callback("state=${begun.state}&authKey=synthetic-auth&customerKey=not-a-uuid")))
            .isEqualTo(errorTarget("invalid"))
        // 성공인데 쓸 수 있는 자격증명이 없다 — 어느 쪽이 빠져도 읽을 수 없는 결과다.
        assertThat(location(callback("state=${begun.state}&customerKey=${begun.customer}")))
            .isEqualTo(errorTarget("invalid"))
        assertThat(location(callback("state=${begun.state}&authKey=synthetic-auth")))
            .isEqualTo(errorTarget("invalid"))
        val overlong = "x".repeat(AUTH_OVERLONG)
        assertThat(location(callback("state=${begun.state}&authKey=$overlong&customerKey=${begun.customer}")))
            .isEqualTo(errorTarget("invalid"))
    }

    /**
     * 성공이 먼저 보관된 뒤 같은 `state` 로 실패가 오면 **보관된 결과가 이긴다**.
     *
     * 제공자나 브라우저가 늦게 보낸 재시도가 이미 끝난 등록을 실패로 덮지 않게 하는 자리다 —
     * 이쪽도 아무것도 쓰지 않고, 처음 발급한 복구 토큰을 그대로 돌려준다.
     */
    @Test
    fun `a success then a failure on the same state keeps the staged result`() {
        val begun = beginSession()
        val staged =
            location(callback("state=${begun.state}&authKey=synthetic-auth&customerKey=${begun.customer}"))
        assertThat(staged).startsWith("$CALLBACK_PUBLIC_BASE_URL/billing/callback?resume=")

        val afterFailure = location(callback("state=${begun.state}&code=REJECT_CARD_COMPANY"))

        assertThat(afterFailure).isEqualTo(staged)
    }

    @Test
    fun `too many callbacks for one state end in the unavailable notice`() {
        val state = beginSession().state

        val responses = (1..RATE_LIMIT_PROBES).map { callback("state=$state&code=PAY_PROCESS_ABORTED") }

        assertThat(responses.map { it.statusCode() }).containsOnly(303)
        assertThat(location(responses.last())).isEqualTo(errorTarget("unavailable"))
    }

    /**
     * 실패 통지는 아무것도 쓰지 않는다 — 같은 `state` 로 뒤늦게 온 성공 콜백이 정상적으로
     * 보관되고 로그인 뒤 이어받아진다. 예전에는 옛 실패가 박힌 행을 돌려받아 409 로 끝났다.
     */
    @Test
    fun `a failure then a success on the same state still stages and resumes`() {
        val begun = beginSession()

        assertThat(location(callback("state=${begun.state}&code=REJECT_CARD_COMPANY")))
            .isEqualTo("$CALLBACK_PUBLIC_BASE_URL/billing/callback?failure=card_rejected")

        val staged =
            callback("state=${begun.state}&authKey=synthetic-auth&customerKey=${begun.customer}")
        val target = location(staged)
        assertThat(target).startsWith("$CALLBACK_PUBLIC_BASE_URL/billing/callback?resume=")

        val resume = target.substringAfter("resume=")
        val resumed = send("/payments/toss/billing/resume", begun.token, "POST", """{"resume_id":"$resume"}""")
        assertThat(resumed.statusCode()).isEqualTo(200)
        assertThat(json.readTree(resumed.body())["workspace_id"].asString()).isEqualTo(begun.workspace)
    }

    private fun errorTarget(value: String) = "$CALLBACK_PUBLIC_BASE_URL/billing/callback?error=$value"

    private fun location(response: HttpResponse<String>): String =
        response.headers().firstValue("Location").orElseThrow()

    /** 상태줄을 뺀 응답 전부 — 헤더에도 제공자 값이 새지 않아야 한다. */
    private fun wholeResponse(response: HttpResponse<String>): String {
        val headers =
            response
                .headers()
                .map()
                .entries
                .joinToString("\n") { "${it.key}: ${it.value}" }
        return "$headers\n${response.body()}"
    }

    private fun callback(query: String?): HttpResponse<String> =
        send(listOfNotNull("/payments/toss/billing/callback", query).joinToString("?"), null)

    private fun beginSession(): BegunSession {
        val token = account()
        val workspace = workspace(token)
        val started =
            json.readTree(
                send("/workspaces/$workspace/subscription/billing", token, "POST", """{"plan_id":"start"}""").body(),
            )
        val callbackUrl = URI.create(started["callback_url"].asString())
        val state =
            callbackUrl.rawQuery
                .split('&')
                .first { it.startsWith("state=") }
                .substringAfter("state=")
        return BegunSession(token, workspace, started["customer_key"].asString(), state)
    }

    private data class BegunSession(
        val token: String,
        val workspace: String,
        val customer: String,
        val state: String,
    )

    private fun account(): String {
        val email = "callback-redirect-${UUID.randomUUID()}@example.test"
        val payload = """{"email":"$email","password":"correct horse battery"}"""
        assertThat(send("/auth/signup", null, "POST", payload).statusCode()).isEqualTo(201)
        database.execute("UPDATE users SET email_verified_at=now(), phone_verified_at=now() WHERE email='$email'")
        return json.readTree(send("/auth/login", null, "POST", payload).body())["access_token"].asString()
    }

    private fun workspace(token: String): String =
        json.readTree(send("/workspaces", token).body())["items"][0]["id"].asString()

    private fun send(
        path: String,
        token: String?,
        method: String = "GET",
        body: String? = null,
    ): HttpResponse<String> {
        val builder =
            HttpRequest
                .newBuilder(URI.create("http://localhost:$port$path"))
                .header("Content-Type", "application/json")
        token?.let { builder.header("Authorization", "Bearer $it") }
        builder.method(
            method,
            body?.let { HttpRequest.BodyPublishers.ofString(it) } ?: HttpRequest.BodyPublishers.noBody(),
        )
        return client.send(builder.build(), HttpResponse.BodyHandlers.ofString())
    }

    @TestConfiguration
    class GatewayConfiguration {
        @Bean @Primary
        fun redirectTestGateway(): TossGateway = StubGateway()
    }

    /** 복구가 실제로 완료되는지만 보면 되므로 외부 호출은 고정값으로 선다. */
    class StubGateway : TossGateway {
        private val payments = java.util.concurrent.ConcurrentHashMap<UUID, TossPayment>()

        override fun issue(
            authKey: Secret,
            customerKey: Secret,
            session: UUID,
        ): Secret = Secret("billing-$session")

        override fun charge(
            billingKey: Secret,
            customerKey: Secret,
            order: UUID,
            amount: Int,
            plan: String,
            fail: Boolean,
        ): TossPayment =
            TossPayment(
                Secret("payment-$order"),
                order,
                "DONE",
                amount,
                amount,
                Secret("https://example.test/receipt"),
                approvedAt = java.time.Instant.now(),
            ).also { payments[order] = it }

        override fun find(order: UUID): TossPayment? = payments[order]

        override fun refund(
            paymentKey: Secret,
            amount: Int,
            operation: UUID,
            expectedRemaining: Int,
        ): TossPayment {
            val payment = payments.values.single { it.key == paymentKey }
            return payment.copy(
                status = if (expectedRemaining == amount) "CANCELED" else "PARTIAL_CANCELED",
                remainingAmount = expectedRemaining - amount,
            )
        }

        override fun revoke(billingKey: Secret) = Unit
    }

    companion object {
        private const val STATE_LENGTH = 43
        private const val CODE_OVERLONG = 300
        private const val AUTH_OVERLONG = 301

        /** 한도는 분당 30 — 한 번 더 보내 그 너머를 잰다. */
        private const val RATE_LIMIT_PROBES = 31

        val database: DatabaseHandle by lazy { PostgresTestSupport.createEmptyDatabase("callback_redirect") }

        @JvmStatic
        @DynamicPropertySource
        fun datasourceProperties(registry: DynamicPropertyRegistry) {
            registry.add("spring.datasource.url") { database.jdbcUrl }
            registry.add("spring.datasource.username") { database.username }
            registry.add("spring.datasource.password") { database.password }
        }
    }
}

/** 기대 Location 을 정확히 적기 위해 공개 기준 URL 을 테스트가 고정한다. */
const val CALLBACK_PUBLIC_BASE_URL = "http://localhost:5173"
