package kr.easydoc.infrastructure.admin

import kr.easydoc.application.admin.AdminRefundCommand
import kr.easydoc.core.credit.CreditReason
import kr.easydoc.infrastructure.PostgresTestSupport
import kr.easydoc.infrastructure.credit.JdbcCreditAccountRepository
import org.assertj.core.api.Assertions.assertThat
import org.flywaydb.core.Flyway
import org.junit.jupiter.api.BeforeAll
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.TestInstance
import org.springframework.jdbc.core.simple.JdbcClient
import org.springframework.jdbc.datasource.DataSourceTransactionManager
import org.springframework.jdbc.datasource.DriverManagerDataSource
import org.springframework.transaction.support.TransactionTemplate
import java.math.BigDecimal
import java.time.OffsetDateTime
import java.util.UUID

@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class JdbcAdminRefundSettlementTest {
    private lateinit var fixture: AdminBillingStoreFixture
    private val jdbc get() = fixture.jdbc
    private val store get() = fixture.store
    private val transaction get() = fixture.transaction

    @BeforeAll
    fun prepare() {
        fixture = AdminBillingStoreFixture("admin_refund_settlement")
    }

    @Test
    fun `recovery prioritizes newly confirmed refunds over legacy manual work`() {
        transaction.executeWithoutResult { status ->
            val account = fixture.command()
            val legacy =
                jdbc
                    .sql(
                        """
                        WITH orders AS (
                            INSERT INTO toss_billing_orders(id,workspace_id,plan_id,amount,created_at,cycle_ends_at,
                                kind,status,payload_encrypted,encryption_scheme,key_version,cycle_id,environment)
                            SELECT gen_random_uuid(),:workspace,'start',1000,now()-interval '1 day',now(),'refund',
                                'paid',decode('01','hex'),'aes256gcm-v1',1,gen_random_uuid(),'toss_test'
                            FROM generate_series(1,101) RETURNING id
                        )
                        INSERT INTO admin_billing_operations(operation_id,workspace_id,payment_id,actor_user_id,amount,
                            recovery_credits,stop_renewal,reason,expected_revision,before_state,created_at)
                        SELECT id,:workspace,:payment,:actor,1000,0,false,'legacy refund',0,'{}',now()-interval '1 day'
                        FROM orders RETURNING operation_id
                        """.trimIndent(),
                    ).param("workspace", account.workspaceId)
                    .param("payment", account.paymentId)
                    .param("actor", account.actorUserId)
                    .query(UUID::class.java)
                    .list()
                    .filterNotNull()
            val due = recoveryOrder(account, "pending")
            val paid = recoveryOrder(account, "paid")
            val rejected = recoveryOrder(account, "failed")
            val manual = recoveryOrder(account, "manual_review")

            val queue = store.pending()
            assertThat(queue).doesNotContainAnyElementsOf(legacy).doesNotContain(manual)
            assertThat(queue).contains(due, paid, rejected)
            assertThat(queue.indexOf(paid)).isLessThan(queue.indexOf(due))
            assertThat(queue.indexOf(rejected)).isLessThan(queue.indexOf(due))
            status.setRollbackOnly()
        }
    }

    private fun recoveryOrder(
        account: AdminRefundCommand,
        state: String,
    ): UUID {
        val input = account.copy(operationId = UUID.randomUUID(), recoveryCredits = BigDecimal.ZERO)
        jdbc
            .sql(
                """
                INSERT INTO toss_billing_orders(id,workspace_id,plan_id,amount,created_at,cycle_ends_at,kind,status,
                    payload_encrypted,encryption_scheme,key_version,cycle_id,environment)
                VALUES (:id,:workspace,'start',1000,now(),now()+interval '1 month','refund',:state,
                    decode('01','hex'),'aes256gcm-v1',1,:id,'toss_test')
                """.trimIndent(),
            ).param("id", input.operationId)
            .param("workspace", input.workspaceId)
            .param("state", state)
            .update()
        store.reserve(input, policyChecked = true)
        return input.operationId
    }

    @Test
    fun `only the payment that opened the current cycle can be attributed and adjustments require review`() {
        val command = paidCycle()
        val attribution =
            transaction.execute {
                store.lock(command.workspaceId)
                store.refundCycle(command.workspaceId, command.paymentId)
            }
        assertThat(attribution.attributionCertain).isTrue()
        assertThat(attribution.grantedCredits).isEqualByComparingTo("50")
        assertThat(attribution.usedCredits).isEqualByComparingTo("0")
        transaction.executeWithoutResult {
            store.lock(command.workspaceId)
            assertThat(store.refundCycle(command.workspaceId, UUID.randomUUID()).attributionCertain).isFalse()
            val account = JdbcCreditAccountRepository(jdbc)
            account.grant(command.workspaceId, command.actorUserId, BigDecimal.ONE, CreditReason.MANUAL, null, null)
            assertThat(store.refundCycle(command.workspaceId, command.paymentId).attributionCertain).isFalse()
        }
    }

    @Test
    fun `policy checked refund records the event on the recovery and closes the cycle`() {
        val command = paidCycle()
        val revision =
            transaction.execute {
                store.lock(command.workspaceId)
                store.refundCycle(command.workspaceId, command.paymentId).revision
            }
        val prepared =
            command.copy(
                amount = 99_000,
                recoveryCredits = BigDecimal("50.0"),
                stopRenewal = true,
                expectedRevision = revision,
            )
        transaction.executeWithoutResult {
            store.lock(command.workspaceId)
            store.reserve(prepared, policyChecked = true)
        }
        jdbc
            .sql(
                "UPDATE subscription_payments SET status='refunded',refunded_amount=99000 " +
                    "WHERE workspace_id=:workspace AND id=:payment",
            ).param("workspace", command.workspaceId)
            .param("payment", command.paymentId)
            .update()
        val operation = checkNotNull(store.operation(command.operationId))
        assertThat(operation.policyChecked).isTrue()
        transaction.executeWithoutResult {
            store.lock(command.workspaceId)
            store.settle(operation, true)
        }
        fixture.assertAccount(command.workspaceId, "0", "0")
        val recovery =
            jdbc
                .sql(
                    """
                    SELECT c.balance_delta FROM credit_transactions c
                    JOIN subscription_payment_events e ON e.id=c.refund_event_id AND e.payment_id=c.payment_id
                    JOIN workspace_credit_accounts a ON a.workspace_id=c.workspace_id AND a.refund_closed_event_id=e.id
                    WHERE c.workspace_id=:workspace AND e.kind='refund' AND c.kind='adjust'
                    """.trimIndent(),
                ).param("workspace", command.workspaceId)
                .query(BigDecimal::class.java)
                .single()
        assertThat(recovery).isEqualByComparingTo("-50")
    }

    private fun paidCycle(): AdminRefundCommand {
        val command = fixture.command()
        val cycleEndsAt = OffsetDateTime.now().plusMonths(1)
        transaction.executeWithoutResult {
            store.lock(command.workspaceId)
            JdbcCreditAccountRepository(jdbc).setPaidAllowance(
                command.workspaceId,
                command.actorUserId,
                BigDecimal("50.0"),
                cycleEndsAt.toInstant(),
                CreditReason.PLAN_MONTHLY,
                null,
                command.paymentId,
            )
            jdbc
                .sql(
                    """
                    INSERT INTO workspace_subscriptions(workspace_id,plan_id,allowance,monthly_price,status,
                        cycle_ends_at,provider)
                    VALUES (:workspace,'start',50,99000,'active',:end,'toss_test')
                    """.trimIndent(),
                ).param("workspace", command.workspaceId)
                .param("end", cycleEndsAt)
                .update()
            jdbc
                .sql(
                    """
                    INSERT INTO subscription_payments(workspace_id,id,plan_id,amount,status,created_at,
                        provider,simulated_failure)
                    VALUES (:workspace,:payment,'start',99000,'paid',now(),'toss_test',false)
                    """.trimIndent(),
                ).param("workspace", command.workspaceId)
                .param("payment", command.paymentId)
                .update()
        }
        return command
    }
}

internal class AdminBillingStoreFixture(databaseName: String) {
    private val database = PostgresTestSupport.createEmptyDatabase(databaseName)
    private val dataSource = DriverManagerDataSource(database.jdbcUrl, database.username, database.password)
    val jdbc: JdbcClient = JdbcClient.create(dataSource)
    val store = JdbcAdminBillingStore(jdbc)
    val transaction = TransactionTemplate(DataSourceTransactionManager(dataSource))

    init {
        Flyway
            .configure()
            .dataSource(dataSource)
            .locations("classpath:db/migration")
            .load()
            .migrate()
    }

    fun command(): AdminRefundCommand {
        val owner = UUID.randomUUID()
        val workspace = UUID.randomUUID()
        jdbc
            .sql(
                "INSERT INTO users(id,email,password_hash) VALUES(:id,:email,'hash')",
            ).param("id", owner)
            .param("email", "$owner@example.test")
            .update()
        jdbc
            .sql(
                "INSERT INTO workspaces(id,user_id,name) VALUES(:id,:owner,'billing')",
            ).param("id", workspace)
            .param("owner", owner)
            .update()
        jdbc
            .sql(
                "INSERT INTO workspace_credit_accounts(workspace_id,balance,reserved,allowance) VALUES(:id,10,0,0)",
            ).param("id", workspace)
            .update()
        return AdminRefundCommand(
            UUID.randomUUID(),
            workspace,
            UUID.randomUUID(),
            owner,
            1000,
            BigDecimal("4.0"),
            false,
            "고객 환불",
            0,
        )
    }

    fun assertAccount(
        workspace: UUID,
        balance: String,
        reserved: String,
    ) {
        val actual =
            jdbc
                .sql(
                    "SELECT balance,reserved FROM workspace_credit_accounts WHERE workspace_id=:id",
                ).param("id", workspace)
                .query { rs, _ -> rs.getBigDecimal("balance") to rs.getBigDecimal("reserved") }
                .single()
        assertThat(actual.first).isEqualByComparingTo(balance)
        assertThat(actual.second).isEqualByComparingTo(reserved)
    }
}
