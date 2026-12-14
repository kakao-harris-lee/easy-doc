package kr.easydoc.api

import kr.easydoc.application.subscription.TossBillingService
import kr.easydoc.application.subscription.TossDeclined
import kr.easydoc.application.subscription.TossGateway
import kr.easydoc.application.subscription.TossPayment
import kr.easydoc.application.subscription.TossUncertain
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
import java.math.BigDecimal
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.util.UUID

@SpringBootTest(
    webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
    properties = [
        "easydoc.auth.jwt-secret=toss-reach-test-secret-long-enough-for-jwt",
        "easydoc.payment.provider=toss_test",
        "easydoc.payment.purchase-enabled=true",
        "easydoc.payment.auto-charge-enabled=true",
        "easydoc.credits.enforced=true",
        "easydoc.payment.toss-client-key=test_ck_fixture",
        "easydoc.payment.toss-secret-key=test_sk_fixture",
    ],
)
@ActiveProfiles("test")
class TossReachTest {
    @LocalServerPort private var port = 0

    @org.springframework.beans.factory.annotation.Autowired private lateinit var toss: TossBillingService

    @org.springframework.beans.factory.annotation.Autowired private lateinit var gateway: TestGateway

    @org.springframework.beans.factory.annotation.Autowired private lateinit var adminBilling:
        kr.easydoc.application.admin.AdminBillingService
    private val json = ObjectMapper()
    private val client = HttpClient.newHttpClient()

    @Test
    fun `server callback stages once and authenticated resume replays without another charge`() {
        val token = account()
        val workspace = workspace(token)
        val base = "/workspaces/$workspace/subscription"
        val issuedBeforeCallback = gateway.issueIds.size
        val started = json.readTree(send("$base/billing", token, "POST", """{"plan_id":"start"}""").body())
        val sessionId = started["session_id"].asString()
        val customer = started["customer_key"].asString()
        val callback = URI.create(started["callback_url"].asString())
        assertThat(callback.path).isEqualTo("/api/payments/toss/billing/callback")
        val state = queryValue(callback, "state")
        val callbackResponse =
            send(
                "/payments/toss/billing/callback?state=$state&authKey=synthetic-auth&customerKey=$customer",
                null,
                "GET",
            )
        assertThat(callbackResponse.statusCode()).isEqualTo(303)
        assertThat(callbackResponse.headers().firstValue("Referrer-Policy").orElse(null)).isEqualTo("no-referrer")
        assertThat(gateway.issueIds).hasSize(issuedBeforeCallback)

        val redirect = URI.create(callbackResponse.headers().firstValue("Location").orElseThrow())
        val resume = queryValue(redirect, "resume")
        val resumePath = "/payments/toss/billing/resume"
        assertThat(send(resumePath, null, "POST", """{"resume_id":"$resume"}""").statusCode()).isEqualTo(401)
        val completed = send(resumePath, token, "POST", """{"resume_id":"$resume"}""")
        assertThat(completed.statusCode()).isEqualTo(200)
        assertThat(json.readTree(completed.body())["workspace_id"].asString()).isEqualTo(workspace)
        assertThat(json.readTree(completed.body())["session_id"].asString()).isEqualTo(sessionId)
        assertThat(json.readTree(completed.body())["purpose"].asString()).isEqualTo("purchase")
        assertThat(gateway.issueIds.count { it.toString() == sessionId }).isEqualTo(1)

        val replay = send(resumePath, token, "POST", """{"resume_id":"$resume"}""")
        assertThat(replay.statusCode()).isEqualTo(200)
        assertThat(gateway.issueIds.count { it.toString() == sessionId }).isEqualTo(1)
        assertThat(gateway.charges[UUID.fromString(sessionId)]).isEqualTo(1)
    }

    @Test
    fun `refund preview and confirmed full refund revoke only paid credits`() {
        val token = account()
        val workspace = workspace(token)
        val base = "/workspaces/$workspace/subscription"
        val payment = approveStart(token, base)
        assertThat(send("/admin/workspaces/$workspace/payments/$payment/refund-preview", token).statusCode())
            .isEqualTo(403)
        database.execute(
            "UPDATE users SET is_admin=true WHERE id=(SELECT user_id FROM workspaces WHERE id='$workspace')",
        )

        val previewPath = "/admin/workspaces/$workspace/payments/$payment/refund-preview"
        val previewResponse = send(previewPath, token)
        assertThat(previewResponse.statusCode()).withFailMessage(previewResponse.body()).isEqualTo(200)
        val preview = json.readTree(previewResponse.body())
        assertUnusedFullRefundPreview(preview, payment)

        val operation = UUID.randomUUID()
        val refundPath = "/admin/workspaces/$workspace/payments/$payment/refund"
        val confirmed =
            """{"operation_id":"$operation","amount":${preview["amount"].asInt()},
                "recovery_credits":${preview["recovery_credits"].decimalValue()},
                "stop_renewal":${preview["stop_renewal"].asBoolean()},
                "reason":"미사용 전액 환불","expected_revision":${preview["expected_revision"].asLong()}}"""
        val mismatch = confirmed.replace("99000", "98000")
        assertThat(send(refundPath, token, "POST", mismatch).statusCode()).isEqualTo(409)
        assertThat(gateway.refunds[operation]).isNull()
        assertThat(creditValue("SELECT balance FROM workspace_credit_accounts WHERE workspace_id='$workspace'"))
            .isEqualByComparingTo("50")

        val refund = send(refundPath, token, "POST", confirmed)
        assertFullRefundSettled(refund, workspace, payment)

        toss.runDue()
        assertCardReplacementKeepsCancellation(token, base, workspace)

        database.execute(
            "UPDATE users SET is_admin=false WHERE id=(SELECT user_id FROM workspaces WHERE id='$workspace')",
        )
        val document = """{"text":"가 가 가 ${"가".repeat(2494)}"}"""
        assertThat(send("/documents", token, "POST", document).statusCode()).isEqualTo(402)
    }

    @Test
    fun `used credits yield prorated refund and only their remaining allowance is revoked`() {
        val token = account()
        val workspace = workspace(token)
        val base = "/workspaces/$workspace/subscription"
        val started = json.readTree(send("$base/billing", token, "POST", """{"plan_id":"start"}""").body())
        val payment = UUID.fromString(started["session_id"].asString())
        val completion = """{"session_id":"$payment","customer_key":"${started["customer_key"].asString()}",
            "auth_key":"synthetic-auth"}"""
        assertThat(send("$base/billing/complete", token, "POST", completion).statusCode()).isEqualTo(200)

        val owner = database.queryFirstColumn("SELECT user_id FROM workspaces WHERE id='$workspace'").single()
        database.execute(
            """
            UPDATE workspace_credit_accounts SET balance=40 WHERE workspace_id='$workspace';
            INSERT INTO credit_transactions
                (id,workspace_id,owner_user_id,kind,balance_delta,reserved_delta,reason,created_at)
            VALUES
                ('${UUID.randomUUID()}','$workspace','$owner','reserve',0,10,'conversion',now()),
                ('${UUID.randomUUID()}','$workspace','$owner','consume',-10,-10,'conversion',now())
            """.trimIndent(),
        )
        database.execute(
            "UPDATE users SET is_admin=true WHERE id=(SELECT user_id FROM workspaces WHERE id='$workspace')",
        )

        val preview =
            json.readTree(
                send("/admin/workspaces/$workspace/payments/$payment/refund-preview", token).body(),
            )
        assertThat(preview["allowed"].asBoolean()).isTrue()
        assertThat(preview["granted_credits"].decimalValue()).isEqualByComparingTo("50")
        assertThat(preview["used_credits"].decimalValue()).isEqualByComparingTo("10")
        assertThat(preview["recovery_credits"].decimalValue()).isEqualByComparingTo("40")
        assertThat(preview["amount"].asInt()).isEqualTo(79200)

        val operation = UUID.randomUUID()
        val refundPath = "/admin/workspaces/$workspace/payments/$payment/refund"
        val confirmed =
            """{"operation_id":"$operation","amount":79200,"recovery_credits":40,
                "stop_renewal":true,"reason":"사용분 비례 환불",
                "expected_revision":${preview["expected_revision"].asLong()}}"""
        assertThat(send(refundPath, token, "POST", confirmed).statusCode()).isEqualTo(200)
        assertThat(database.queryInt("SELECT refunded_amount FROM subscription_payments WHERE id='$payment'"))
            .isEqualTo(79200)
        assertThat(creditValue("SELECT balance FROM workspace_credit_accounts WHERE workspace_id='$workspace'"))
            .isZero()
        assertThat(
            creditValue(
                "SELECT sum(balance_delta) FROM credit_transactions " +
                    "WHERE payment_id='$payment' AND kind='adjust' AND refund_event_id IS NOT NULL",
            ),
        ).isEqualByComparingTo("-40")
    }

    @Test
    fun `externally confirmed full cancellation settles entitlement exactly once`() {
        val token = account()
        val workspace = workspace(token)
        val base = "/workspaces/$workspace/subscription"
        val started = json.readTree(send("$base/billing", token, "POST", """{"plan_id":"start"}""").body())
        val payment = UUID.fromString(started["session_id"].asString())
        val completion = """{"session_id":"$payment","customer_key":"${started["customer_key"].asString()}",
            "auth_key":"synthetic-auth"}"""
        assertThat(send("$base/billing/complete", token, "POST", completion).statusCode()).isEqualTo(200)

        database.execute(
            "UPDATE users SET is_admin=true WHERE id=(SELECT user_id FROM workspaces WHERE id='$workspace')",
        )
        gateway.payments[payment] =
            gateway.payments.getValue(payment).copy(status = "CANCELED", remainingAmount = 0)
        assertThat(send("/admin/workspaces/$workspace/payments/$payment/refund-preview", token).statusCode())
            .isEqualTo(200)

        toss.recheck(payment)
        toss.recheck(payment)

        assertThat(database.queryFirstColumn("SELECT status FROM subscription_payments WHERE id='$payment'"))
            .containsExactly("refunded")
        assertThat(database.queryInt("SELECT refunded_amount FROM subscription_payments WHERE id='$payment'"))
            .isEqualTo(99000)
        val subscriptionStatus =
            database.queryFirstColumn("SELECT status FROM workspace_subscriptions WHERE workspace_id='$workspace'")
        assertThat(subscriptionStatus)
            .containsExactly("canceling")
        assertThat(creditValue("SELECT balance FROM workspace_credit_accounts WHERE workspace_id='$workspace'"))
            .isZero()
        assertThat(
            database.queryInt(
                "SELECT count(*) FROM credit_transactions WHERE workspace_id='$workspace' " +
                    "AND kind='adjust' AND reason='refund'",
            ),
        ).isEqualTo(1)
    }

    @Test
    fun `lost approval response recovers once through lookup then refund and cancellation stay idempotent`() {
        val token = account()
        val workspace = workspace(token)
        val base = "/workspaces/$workspace/subscription"
        val started = send("$base/billing", token, "POST", """{"plan_id":"start"}""")
        assertThat(started.statusCode()).withFailMessage(started.body()).isEqualTo(200)
        val session = json.readTree(started.body())
        val id = UUID.fromString(session["session_id"].asString())
        val payload = """{"session_id":"$id",
                "customer_key":"${session["customer_key"].asString()}",
                "auth_key":"synthetic-auth"}"""
        gateway.loseResponse.add(id)
        assertThat(send("$base/billing/complete", token, "POST", payload).statusCode()).isEqualTo(200)
        assertThat(
            database.queryInt("SELECT count(*) FROM subscription_payments WHERE workspace_id='$workspace'"),
        ).isZero()
        toss.process(id)
        toss.process(id)
        assertThat(gateway.charges[id]).isEqualTo(1)
        assertThat(creditValue("SELECT balance FROM workspace_credit_accounts WHERE workspace_id='$workspace'"))
            .isEqualByComparingTo("50")
        recordConsumedCredits(workspace, id, consumed = 33, remaining = 17)
        // A forged webhook never changes credits directly, and server reconciliation cannot replenish them.
        val hook = """{"eventType":"PAYMENT_STATUS_CHANGED",
                "data":{"orderId":"$id",
                "status":"DONE",
                "totalAmount":999999}}"""
        assertThat(send("/payments/toss/webhook", null, "POST", hook).statusCode()).isEqualTo(204)
        toss.runDue()
        assertThat(creditValue("SELECT balance FROM workspace_credit_accounts WHERE workspace_id='$workspace'"))
            .isEqualByComparingTo("17")
        assertThat(send("/workspaces/$workspace/payments/$id/receipt", token).statusCode()).isEqualTo(200)
        replaceCardPreservingUsage(token, workspace)
        val stranger = account()
        assertThat(send("$base/billing/complete", stranger, "POST", payload).statusCode()).isEqualTo(404)
        assertThat(send(base, token, "DELETE").statusCode()).isEqualTo(200)
        refundWithLostResponse(token, workspace, id)
        assertThat(gateway.revocations).isGreaterThan(0)
        database.execute(
            "UPDATE workspace_subscriptions SET cycle_ends_at=now()-interval '1 day' WHERE workspace_id='$workspace'",
        )
        toss.runDue()
        assertThat(creditValue("SELECT balance FROM workspace_credit_accounts WHERE workspace_id='$workspace'"))
            .isZero()
        assertThat(gateway.charges[id]).isEqualTo(1)
    }

    private fun refundWithLostResponse(
        token: String,
        workspace: String,
        payment: UUID,
    ) {
        val previewPath = "/admin/workspaces/$workspace/payments/$payment/refund-preview"
        assertThat(send(previewPath, token).statusCode()).isEqualTo(403)
        assertThat(send("/admin/workspaces/$workspace/billing", token).statusCode()).isEqualTo(403)
        database.execute(
            "UPDATE users SET is_admin=true WHERE id=(SELECT user_id FROM workspaces WHERE id='$workspace')",
        )
        val preview = json.readTree(send(previewPath, token).body())
        assertThat(preview["allowed"].asBoolean()).isTrue()
        assertThat(preview["granted_credits"].decimalValue()).isEqualByComparingTo("50")
        assertThat(preview["used_credits"].decimalValue()).isEqualByComparingTo("33")
        assertThat(preview["recovery_credits"].decimalValue()).isEqualByComparingTo("17")
        assertThat(preview["amount"].asInt()).isEqualTo(33660)
        assertThat(preview["stop_renewal"].asBoolean()).isTrue()

        val operation = UUID.randomUUID()
        gateway.loseRefundResponse.add(operation)
        val body = refundBody(operation, preview, "응답 유실 환불 복구")
        val refundPath = "/admin/workspaces/$workspace/payments/$payment/refund"
        val changed = body.replace("33660", "33650")
        assertThat(send(refundPath, token, "POST", changed).statusCode()).isEqualTo(409)
        assertThat(gateway.refunds[operation]).isNull()

        database.execute(
            "UPDATE users SET is_admin=false WHERE id=(SELECT user_id FROM workspaces WHERE id='$workspace')",
        )
        assertThat(send(refundPath, token, "POST", body).statusCode()).isEqualTo(403)
        database.execute(
            "UPDATE users SET is_admin=true WHERE id=(SELECT user_id FROM workspaces WHERE id='$workspace')",
        )
        val response = send(refundPath, token, "POST", body)
        assertThat(response.statusCode()).isEqualTo(200)
        assertThat(json.readTree(response.body())["status"].asString()).isEqualTo("pending")
        assertThat(creditValue("SELECT reserved FROM workspace_credit_accounts WHERE workspace_id='$workspace'"))
            .isEqualByComparingTo("17")
        assertThat(send(refundPath, token, "POST", body).statusCode()).isEqualTo(200)
        assertThat(gateway.refunds[operation]).isEqualTo(1)
        database.execute("UPDATE toss_billing_orders SET next_attempt_at=now(),lease_until=NULL WHERE id='$operation'")
        adminBilling.recover()
        adminBilling.recover()
        assertThat(gateway.refunds[operation]).isEqualTo(1)
        val replay = send(refundPath, token, "POST", body)
        assertThat(json.readTree(replay.body())["status"].asString()).isEqualTo("completed")
        assertThat(database.queryInt("SELECT refunded_amount FROM subscription_payments WHERE id='$payment'"))
            .isEqualTo(33660)
        assertThat(creditValue("SELECT balance FROM workspace_credit_accounts WHERE workspace_id='$workspace'"))
            .isZero()
        assertThat(creditValue("SELECT reserved FROM workspace_credit_accounts WHERE workspace_id='$workspace'"))
            .isEqualByComparingTo("0")
    }

    private fun refundBody(
        operation: UUID,
        preview: tools.jackson.databind.JsonNode,
        reason: String,
    ): String =
        """{"operation_id":"$operation","amount":${preview["amount"].asInt()},
            "recovery_credits":${preview["recovery_credits"].decimalValue()},
            "stop_renewal":${preview["stop_renewal"].asBoolean()},"reason":"$reason",
            "expected_revision":${preview["expected_revision"].asLong()}}"""

    private fun approveStart(
        token: String,
        base: String,
    ): UUID {
        val started = json.readTree(send("$base/billing", token, "POST", """{"plan_id":"start"}""").body())
        val payment = UUID.fromString(started["session_id"].asString())
        val completion = """{"session_id":"$payment","customer_key":"${started["customer_key"].asString()}",
            "auth_key":"synthetic-auth"}"""
        assertThat(send("$base/billing/complete", token, "POST", completion).statusCode()).isEqualTo(200)
        return payment
    }

    private fun assertFullRefundSettled(
        refund: HttpResponse<String>,
        workspace: String,
        payment: UUID,
    ) {
        assertThat(refund.statusCode()).isEqualTo(200)
        assertThat(json.readTree(refund.body())["status"].asString()).isEqualTo("completed")
        assertThat(database.queryInt("SELECT refunded_amount FROM subscription_payments WHERE id='$payment'"))
            .isEqualTo(99000)
        assertSubscriptionStatus(workspace, "canceling")
        assertThat(creditValue("SELECT balance FROM workspace_credit_accounts WHERE workspace_id='$workspace'"))
            .isZero()
        assertThat(creditValue("SELECT reserved FROM workspace_credit_accounts WHERE workspace_id='$workspace'"))
            .isZero()
    }

    private fun assertUnusedFullRefundPreview(
        preview: tools.jackson.databind.JsonNode,
        payment: UUID,
    ) {
        assertThat(preview["payment_id"].asString()).isEqualTo(payment.toString())
        assertThat(preview["original_amount"].asInt()).isEqualTo(99000)
        assertThat(preview["granted_credits"].decimalValue()).isEqualByComparingTo("50")
        assertThat(preview["used_credits"].decimalValue()).isEqualByComparingTo("0")
        assertThat(preview["recovery_credits"].decimalValue()).isEqualByComparingTo("50")
        assertThat(preview["amount"].asInt()).isEqualTo(99000)
        assertThat(preview["stop_renewal"].asBoolean()).isTrue()
        assertThat(preview["allowed"].asBoolean()).isTrue()
    }

    private fun assertCardReplacementKeepsCancellation(
        token: String,
        base: String,
        workspace: String,
    ) {
        val replacement =
            send(
                "$base/billing",
                token,
                "POST",
                """{"plan_id":"start","purpose":"replace_card"}""",
            )
        if (replacement.statusCode() == 200) {
            val view = json.readTree(replacement.body())
            val id = view["session_id"].asString()
            val body = """{"session_id":"$id","customer_key":"${view["customer_key"].asString()}",
                "auth_key":"synthetic-replacement"}"""
            assertThat(send("$base/billing/complete", token, "POST", body).statusCode()).isEqualTo(200)
        } else {
            assertThat(replacement.statusCode()).isEqualTo(409)
        }
        assertSubscriptionStatus(workspace, "canceling")
    }

    private fun recordConsumedCredits(
        workspace: String,
        payment: UUID,
        consumed: Int,
        remaining: Int,
    ) {
        val owner = database.queryFirstColumn("SELECT user_id FROM workspaces WHERE id='$workspace'").single()
        database.execute(
            """
            UPDATE workspace_credit_accounts SET balance=$remaining WHERE workspace_id='$workspace';
            INSERT INTO credit_transactions
                (id,workspace_id,owner_user_id,kind,balance_delta,reserved_delta,reason,payment_id,created_at)
            VALUES
                ('${UUID.randomUUID()}','$workspace','$owner','reserve',0,$consumed,
                    'conversion','$payment',now()),
                ('${UUID.randomUUID()}','$workspace','$owner','consume',-$consumed,-$consumed,
                    'conversion','$payment',now())
            """.trimIndent(),
        )
    }

    private fun assertSubscriptionStatus(
        workspace: String,
        expected: String,
    ) {
        val status =
            database.queryFirstColumn("SELECT status FROM workspace_subscriptions WHERE workspace_id='$workspace'")
        assertThat(status)
            .containsExactly(expected)
    }

    @Test
    fun `begin billing without phone verification is blocked with a contract-declared 403`() {
        assertThat(
            kr.easydoc.api.support.ContractSpec.responseStatuses(
                "/workspaces/{workspace_id}/subscription/billing",
                "post",
            ),
        ).withFailMessage("계약이 beginTossBilling 의 403 을 선언하지 않는다").contains("403")

        val token = account(phoneVerified = false)
        val workspace = workspace(token)

        val response = send("/workspaces/$workspace/subscription/billing", token, "POST", """{"plan_id":"start"}""")

        assertThat(response.statusCode()).isEqualTo(403)
        assertThat(json.readTree(response.body()).has("detail")).isTrue()
        assertThat(
            database.queryInt("SELECT count(*) FROM toss_billing_sessions WHERE workspace_id='$workspace'"),
        ).isZero()
    }

    @Test
    fun `declined card never grants quota and callback cannot be rebound`() {
        val token = account()
        val workspace = workspace(token)
        val base = "/workspaces/$workspace/subscription"
        val started = json.readTree(send("$base/billing", token, "POST", """{"plan_id":"start"}""").body())
        val id = started["session_id"].asString()
        val customer = started["customer_key"].asString()
        val bad = """{"session_id":"$id","customer_key":"${UUID.randomUUID()}","auth_key":"synthetic-auth"}"""
        assertThat(send("$base/billing/complete", token, "POST", bad).statusCode()).isEqualTo(409)
        val payload = """{"session_id":"$id",
                "customer_key":"$customer",
                "auth_key":"synthetic-auth",
                "simulate_failure":true}"""
        assertThat(send("$base/billing/complete", token, "POST", payload).statusCode()).isEqualTo(200)
        assertThat(
            database.queryInt("SELECT count(*) FROM workspace_subscriptions WHERE workspace_id='$workspace'"),
        ).isZero()
        assertThat(
            database.queryInt(
                "SELECT count(*) FROM subscription_payments WHERE workspace_id='$workspace' AND status='failed'",
            ),
        ).isEqualTo(1)
    }

    @Test
    fun `worker recovers interrupted key issuance without needing the browser callback again`() {
        val token = account()
        val workspace = workspace(token)
        val base = "/workspaces/$workspace/subscription"
        val session = json.readTree(send("$base/billing", token, "POST", """{"plan_id":"start"}""").body())
        val id = UUID.fromString(session["session_id"].asString())
        gateway.loseIssueResponse.add(id)
        val payload = """{"session_id":"$id","customer_key":"${session["customer_key"].asString()}",
            "auth_key":"synthetic-lost-issue"}"""
        assertThat(send("$base/billing/complete", token, "POST", payload).statusCode()).isEqualTo(409)
        assertThat(
            database.queryInt(
                "SELECT count(*) FROM toss_billing_sessions " +
                    "WHERE workspace_id='$workspace' AND state='issuing'",
            ),
        ).isEqualTo(1)
        toss.runDue()
        assertThat(database.queryInt("SELECT count(*) FROM subscription_payments WHERE workspace_id='$workspace'"))
            .isEqualTo(1)
        assertThat(gateway.issueIds.count { it == id }).isEqualTo(2)
        assertThat(gateway.charges[id]).isEqualTo(1)
    }

    @TestConfiguration
    class GatewayConfiguration {
        @Bean @Primary
        fun testGateway() = TestGateway()
    }

    class TestGateway : TossGateway {
        val payments = java.util.concurrent.ConcurrentHashMap<UUID, TossPayment>()
        val charges = java.util.concurrent.ConcurrentHashMap<UUID, Int>()
        val refunds = java.util.concurrent.ConcurrentHashMap<UUID, Int>()
        val loseRefundResponse =
            java.util.concurrent.ConcurrentHashMap
                .newKeySet<UUID>()
        val loseResponse =
            java.util.concurrent.ConcurrentHashMap
                .newKeySet<UUID>()
        val loseIssueResponse =
            java.util.concurrent.ConcurrentHashMap
                .newKeySet<UUID>()
        val issueIds = java.util.concurrent.CopyOnWriteArrayList<UUID>()
        var revocations = 0

        override fun issue(
            authKey: Secret,
            customerKey: Secret,
            session: UUID,
        ): Secret {
            issueIds.add(session)
            if (loseIssueResponse.remove(session)) throw TossUncertain()
            return Secret("billing-$session")
        }

        override fun charge(
            billingKey: Secret,
            customerKey: Secret,
            order: UUID,
            amount: Int,
            plan: String,
            fail: Boolean,
        ): TossPayment {
            charges.merge(order, 1, Int::plus)
            if (fail) throw TossDeclined()
            val paid =
                TossPayment(
                    Secret("payment-$order"),
                    order,
                    "DONE",
                    amount,
                    amount,
                    Secret("https://example.test/receipt"),
                    approvedAt = java.time.Instant.now(),
                )
            payments[order] = paid
            if (loseResponse.remove(order)) throw TossUncertain()
            return paid
        }

        override fun find(order: UUID) = payments[order]

        override fun refund(
            paymentKey: Secret,
            amount: Int,
            operation: UUID,
            expectedRemaining: Int,
        ): TossPayment {
            refunds.merge(operation, 1, Int::plus)
            val entry = payments.entries.single { it.value.key == paymentKey }
            return entry.value
                .copy(
                    status = if (expectedRemaining == amount) "CANCELED" else "PARTIAL_CANCELED",
                    remainingAmount = expectedRemaining - amount,
                ).also {
                    payments[entry.key] =
                        it
                    if (loseRefundResponse.remove(operation)) throw TossUncertain()
                }
        }

        override fun revoke(billingKey: Secret) {
            revocations++
        }
    }

    private fun replaceCardPreservingUsage(
        token: String,
        workspace: String,
    ) {
        val base = "/workspaces/$workspace/subscription"
        // A replacement keeps the current paid period and swaps credentials only after authorization succeeds.
        val replacement =
            json.readTree(
                send(
                    "$base/billing",
                    token,
                    "POST",
                    """{"plan_id":"start","purpose":"replace_card"}""",
                ).body(),
            )
        val replacementBody = """{"session_id":"${replacement["session_id"].asString()}",
            "customer_key":"${replacement["customer_key"].asString()}","auth_key":"synthetic-replacement"}"""
        assertThat(send("$base/billing/complete", token, "POST", replacementBody).statusCode()).isEqualTo(200)
        assertThat(
            database.queryInt("SELECT count(*) FROM subscription_payments WHERE workspace_id='$workspace'"),
        ).isEqualTo(1)
        assertThat(creditValue("SELECT balance FROM workspace_credit_accounts WHERE workspace_id='$workspace'"))
            .isEqualByComparingTo("17")
    }

    private fun account(phoneVerified: Boolean = true): String {
        val email = "subscription-${UUID.randomUUID()}@example.test"
        val payload = """{"email":"$email","password":"correct horse battery"}"""
        assertThat(send("/auth/signup", null, "POST", payload).statusCode()).isEqualTo(201)
        val phoneClause = if (phoneVerified) ", phone_verified_at=now()" else ""
        database.execute("UPDATE users SET email_verified_at=now()$phoneClause WHERE email='$email'")
        return json.readTree(send("/auth/login", null, "POST", payload).body())["access_token"].asString()
    }

    private fun creditValue(sql: String): BigDecimal = BigDecimal(database.queryFirstColumn(sql).single())

    private fun queryValue(
        uri: URI,
        name: String,
    ): String =
        uri.rawQuery
            .orEmpty()
            .split('&')
            .mapNotNull { part -> part.split('=', limit = 2).takeIf { it.size == 2 } }
            .first { it[0] == name }[1]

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
                .newBuilder(
                    URI.create("http://localhost:$port$path"),
                ).header("Content-Type", "application/json")
        token?.let { builder.header("Authorization", "Bearer $it") }
        builder.method(
            method,
            body?.let { HttpRequest.BodyPublishers.ofString(it) } ?: HttpRequest.BodyPublishers.noBody(),
        )
        return client.send(builder.build(), HttpResponse.BodyHandlers.ofString())
    }

    companion object {
        val database: DatabaseHandle by lazy { PostgresTestSupport.createEmptyDatabase("toss_reach") }

        @JvmStatic
        @DynamicPropertySource
        fun datasourceProperties(registry: DynamicPropertyRegistry) {
            registry.add("spring.datasource.url") { database.jdbcUrl }
            registry.add("spring.datasource.username") { database.username }
            registry.add("spring.datasource.password") { database.password }
        }
    }
}
