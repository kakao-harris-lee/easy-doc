package kr.easydoc.infrastructure.subscription

import kr.easydoc.application.credit.ReservationResult
import kr.easydoc.application.subscription.BillingOrder
import kr.easydoc.application.subscription.TossPayment
import kr.easydoc.core.credit.CreditReason
import kr.easydoc.core.credit.Credits
import kr.easydoc.core.security.Secret
import kr.easydoc.infrastructure.PostgresTestSupport
import kr.easydoc.infrastructure.credit.JdbcCreditAccountRepository
import kr.easydoc.infrastructure.crypto.AesGcmContentCipher
import org.assertj.core.api.Assertions.assertThat
import org.flywaydb.core.Flyway
import org.junit.jupiter.api.Test
import org.junit.jupiter.params.ParameterizedTest
import org.junit.jupiter.params.provider.CsvSource
import org.junit.jupiter.params.provider.ValueSource
import org.springframework.jdbc.core.simple.JdbcClient
import org.springframework.jdbc.datasource.DataSourceTransactionManager
import org.springframework.jdbc.datasource.DriverManagerDataSource
import org.springframework.transaction.support.TransactionTemplate
import java.math.BigDecimal
import java.time.Duration
import java.time.Instant
import java.time.temporal.ChronoUnit
import java.util.Base64
import java.util.UUID

class JdbcTossRefundSettlementTest {
    @Test
    fun `current payment cancellation closes entitlement and links once to its refund event`() {
        val fixture = Fixture()
        fixture.grant(fixture.original)
        fixture.refund(fixture.original)
        fixture.refund(fixture.original)

        fixture.assertBalance("0", "0")
        assertThat(fixture.closedPayment()).isEqualTo(fixture.original.id)
        assertThat(fixture.subscriptionStatus()).isEqualTo("canceling")
        assertThat(fixture.linkedAdjustments()).containsExactly(BigDecimal("-50").stripTrailingZeros())
        assertThat(fixture.credits.consistencyViolations()).isEmpty()
    }

    @Test
    fun `failed work returns the reservation to the refund while successful work consumes only once`() {
        val fixture = Fixture()
        fixture.grant(fixture.original)
        val failed = UUID.randomUUID()
        val successful = UUID.randomUUID()
        fixture.inTransaction {
            fixture.credits.reserve(fixture.owner, fixture.workspace, failed, Credits(BigDecimal("5")), true)
            fixture.credits.reserve(fixture.owner, fixture.workspace, successful, Credits(BigDecimal("10")), true)
        }

        fixture.refund(fixture.original)
        fixture.assertBalance("15", "15")
        fixture.inTransaction {
            fixture.credits.release(
                fixture.workspace,
                fixture.owner,
                failed,
                UUID.randomUUID(),
                Credits(BigDecimal("5")),
            )
            fixture.credits.consume(
                fixture.workspace,
                fixture.owner,
                successful,
                UUID.randomUUID(),
                Credits(BigDecimal("10")),
            )
        }

        fixture.assertBalance("0", "0")
        assertThat(fixture.linkedAdjustments()).containsExactlyInAnyOrder(BigDecimal("-35"), BigDecimal("-5"))
        assertThat(fixture.credits.consistencyViolations()).isEmpty()
    }

    @Test
    fun `older payment cancellation leaves the current entitlement intact`() {
        val fixture = Fixture()
        fixture.grant(fixture.original)
        val nextId = UUID.randomUUID()
        val nextApproval = fixture.original.cycleEndsAt
        val next =
            fixture.original.copy(
                id = nextId,
                cycleId = nextId,
                createdAt = nextApproval,
                cycleEndsAt = nextApproval.plus(Duration.ofDays(30)),
                nextAttemptAt = nextApproval,
            )
        fixture.grant(next)

        fixture.refund(fixture.original)

        fixture.assertBalance("50", "0")
        assertThat(fixture.closedPayment()).isNull()
        assertThat(fixture.subscriptionStatus()).isEqualTo("active")
        assertThat(fixture.linkedAdjustments()).isEmpty()
    }

    @Test
    fun `latest current payment with a missing grant link blocks usage without changing the ledger balance`() {
        val fixture = Fixture()
        fixture.grant(fixture.original)
        fixture.db.execute("UPDATE credit_transactions SET payment_id=NULL WHERE payment_id='${fixture.original.id}'")

        fixture.refund(fixture.original)

        fixture.assertBalance("50", "0")
        assertThat(fixture.closedPayment()).isEqualTo(fixture.original.id)
        assertThat(fixture.subscriptionStatus()).isEqualTo("canceling")
        assertThat(fixture.linkedAdjustments()).isEmpty()
        fixture.inTransaction {
            val result =
                fixture.credits.reserve(
                    fixture.owner,
                    fixture.workspace,
                    UUID.randomUUID(),
                    Credits(BigDecimal.ONE),
                    true,
                )
            assertThat(result).isInstanceOf(ReservationResult.Insufficient::class.java)
        }
    }

    @Test
    fun `operator modified credit deadline blocks use and renewal but awaits a recovery decision`() {
        val fixture = Fixture()
        fixture.grant(fixture.original)
        fixture.inTransaction {
            fixture.credits.setAllowance(
                fixture.workspace,
                fixture.owner,
                BigDecimal("75"),
                fixture.original.cycleEndsAt.plus(Duration.ofDays(30)),
                false,
                CreditReason.MANUAL,
                "Operator cycle override",
                fixture.owner,
            )
        }

        fixture.refund(fixture.original)

        fixture.assertBalance("75", "0")
        assertThat(fixture.closedPayment()).isEqualTo(fixture.original.id)
        assertThat(fixture.subscriptionStatus()).isEqualTo("canceling")
        assertThat(fixture.linkedAdjustments()).isEmpty()
        assertThat(fixture.credits.consistencyViolations()).isEmpty()
    }

    @ParameterizedTest
    @ValueSource(booleans = [true, false])
    fun `empty available balance has a settlement link and any later release is recovered`(consumed: Boolean) {
        val fixture = Fixture()
        fixture.grant(fixture.original)
        val amount = Credits(BigDecimal("50"))
        val document = UUID.randomUUID()
        fixture.inTransaction {
            fixture.credits.reserve(fixture.owner, fixture.workspace, document, amount, true)
            if (consumed) {
                fixture.credits.consume(fixture.workspace, fixture.owner, document, UUID.randomUUID(), amount)
            }
        }

        fixture.refund(fixture.original)

        assertThat(fixture.linkedAdjustments()).containsExactly(BigDecimal.ZERO)
        if (!consumed) {
            fixture.inTransaction {
                fixture.credits.release(fixture.workspace, fixture.owner, document, UUID.randomUUID(), amount)
            }
            assertThat(fixture.linkedAdjustments())
                .containsExactlyInAnyOrder(BigDecimal.ZERO, BigDecimal("-50").stripTrailingZeros())
        }
        fixture.assertBalance("0", "0")
        assertThat(fixture.credits.consistencyViolations()).isEmpty()
    }

    @ParameterizedTest
    @CsvSource("pending,canceled", "processing,processing")
    fun `refund cancels renewal orders that have never been claimed`(
        originalStatus: String,
        expectedStatus: String,
    ) {
        val fixture = Fixture()
        fixture.grant(fixture.original)
        val renewalId = fixture.renewal(originalStatus)

        fixture.refund(fixture.original)

        assertThat(fixture.orderStatus(renewalId)).isEqualTo(expectedStatus)
    }

    @Test
    fun `explicit renewal stop cancels an unclaimed renewal order`() {
        val fixture = Fixture()
        fixture.grant(fixture.original)
        val renewalId = fixture.renewal("pending")

        fixture.stopScheduled()

        assertThat(fixture.orderStatus(renewalId)).isEqualTo("canceled")
    }

    private class Fixture {
        val db = PostgresTestSupport.createEmptyDatabase("toss_refund")
        val owner: UUID = UUID.randomUUID()
        val workspace: UUID = UUID.randomUUID()
        private val dataSource = DriverManagerDataSource(db.jdbcUrl, db.username, db.password)
        private val jdbc = JdbcClient.create(dataSource)
        private val tx = TransactionTemplate(DataSourceTransactionManager(dataSource))
        val credits = JdbcCreditAccountRepository(jdbc)
        private val key = Secret(Base64.getEncoder().encodeToString(ByteArray(32) { 1 }))
        private val store = JdbcTossBillingStore(jdbc, AesGcmContentCipher(mapOf(1 to key), 1))
        private val now = Instant.now().truncatedTo(ChronoUnit.SECONDS)
        val original =
            BillingOrder(
                UUID.randomUUID(),
                workspace,
                "start",
                99_000,
                now.minus(Duration.ofDays(1)),
                now.plus(Duration.ofDays(29)),
                status = "paid",
            )

        init {
            Flyway
                .configure()
                .dataSource(dataSource)
                .load()
                .migrate()
            db.execute("INSERT INTO users(id,email,password_hash) VALUES ('$owner','refund@example.test','test')")
            db.execute("INSERT INTO workspaces(id,user_id,name) VALUES ('$workspace','$owner','refund')")
            credits.ensureAccount(workspace)
        }

        fun grant(order: BillingOrder) {
            inTransaction {
                credits.setPaidAllowance(
                    workspace,
                    owner,
                    BigDecimal("50"),
                    order.cycleEndsAt,
                    CreditReason.PLAN_MONTHLY,
                    "Toss subscription",
                    order.id,
                )
                jdbc
                    .sql(
                        """
                        INSERT INTO workspace_subscriptions
                          (workspace_id,plan_id,allowance,monthly_price,status,cycle_ends_at,provider)
                        VALUES (:workspace,'start',50,99000,'active',CAST(:ends AS timestamptz),'toss_test')
                        ON CONFLICT (workspace_id) DO UPDATE SET cycle_ends_at=EXCLUDED.cycle_ends_at
                        """.trimIndent(),
                    ).param("workspace", workspace)
                    .param("ends", order.cycleEndsAt.toString())
                    .update()
                val approval = payment(order, "DONE", order.amount)
                store.saveOrder(order.copy(payment = approval))
                store.savePayment(order, approval)
            }
        }

        fun refund(order: BillingOrder) = inTransaction { store.savePayment(order, payment(order, "CANCELED", 0)) }

        fun renewal(status: String): UUID {
            val id = UUID.randomUUID()
            inTransaction { store.saveOrder(original.copy(id = id, cycleId = id, kind = "renewal", status = status)) }
            return id
        }

        fun orderStatus(id: UUID): String? = store.order(id)?.status

        fun stopScheduled() = inTransaction { store.stopScheduled(workspace) }

        fun inTransaction(block: () -> Unit) = tx.executeWithoutResult { block() }

        fun assertBalance(
            balance: String,
            reserved: String,
        ) {
            val account = requireNotNull(credits.read(owner, workspace))
            assertThat(account.balance).isEqualByComparingTo(balance)
            assertThat(account.reserved).isEqualByComparingTo(reserved)
        }

        fun closedPayment(): UUID? =
            jdbc
                .sql("SELECT refund_closed_payment_id FROM workspace_credit_accounts WHERE workspace_id=:workspace")
                .param("workspace", workspace)
                .query(UUID::class.java)
                .optional()
                .orElse(null)

        fun subscriptionStatus(): String =
            db.queryFirstColumn("SELECT status FROM workspace_subscriptions WHERE workspace_id='$workspace'").single()

        fun linkedAdjustments(): List<BigDecimal> =
            jdbc
                .sql(
                    """
                    SELECT c.balance_delta FROM credit_transactions c
                    JOIN subscription_payment_events e ON e.id=c.refund_event_id AND e.payment_id=c.payment_id
                    WHERE c.workspace_id=:workspace AND c.kind='adjust' AND c.reason='refund' AND e.kind='refund'
                    """.trimIndent(),
                ).param("workspace", workspace)
                .query(BigDecimal::class.java)
                .list()
                .filterNotNull()
                .map(BigDecimal::stripTrailingZeros)

        private fun payment(
            order: BillingOrder,
            status: String,
            remaining: Int,
        ) = TossPayment(
            Secret("synthetic-payment"),
            order.id,
            status,
            order.amount,
            remaining,
            Secret("https://example.test/receipt"),
            order.createdAt,
        )
    }
}
