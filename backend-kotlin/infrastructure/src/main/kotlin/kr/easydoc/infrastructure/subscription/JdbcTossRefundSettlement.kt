package kr.easydoc.infrastructure.subscription

import kr.easydoc.application.subscription.BillingOrder
import org.springframework.jdbc.core.simple.JdbcClient
import java.math.BigDecimal
import java.util.UUID

/** Called by the billing store within the workspace transaction that records a verified cancellation. */
internal class JdbcTossRefundSettlement(private val jdbc: JdbcClient) {
    fun apply(
        order: BillingOrder,
        previousRefunded: Int,
        refunded: Int,
    ) {
        val ownerId = lockAccount(order.workspaceId) ?: return
        val cycle =
            if (hasMatchingAdminOperation(order, refunded - previousRefunded)) {
                null
            } else {
                currentCycle(order) ?: RefundCycle(BigDecimal.ZERO, reconciled = false)
                    .takeIf { isCurrentPaymentWithMissingGrant(order, ownerId) }
            } ?: return

        val refundEvent =
            jdbc
                .sql("SELECT id FROM subscription_payment_events WHERE operation_key=:key")
                .param("key", "${order.workspaceId}:${order.id}:refund:$refunded")
                .query(UUID::class.java)
                .single()
        val recovered = if (cycle.reconciled) cycle.available else BigDecimal.ZERO
        closeCredits(order, refundEvent, cycle.reconciled, recovered)
        stopRenewal(order, ownerId)
    }

    private fun lockAccount(workspace: UUID): UUID? =
        jdbc
            .sql(
                """
                SELECT w.user_id FROM workspace_credit_accounts a JOIN workspaces w ON w.id=a.workspace_id
                WHERE a.workspace_id=:workspace FOR UPDATE OF a
                """.trimIndent(),
            ).param("workspace", workspace)
            .query(UUID::class.java)
            .optional()
            .orElse(null)

    // Read after taking the account lock so any concurrent reservation also has its ledger row committed.
    private fun currentCycle(order: BillingOrder): RefundCycle? =
        jdbc
            .sql(
                """
                SELECT greatest(a.balance - a.reserved, 0) AS available,
                       a.balance >= a.reserved AND a.refund_reserved=0
                         AND a.balance = g.granted_amount + movements.used_delta
                         AND a.reserved = movements.reserved_delta
                         AND NOT movements.has_adjustment AS reconciled
                FROM workspace_credit_accounts a
                JOIN workspace_subscriptions s ON s.workspace_id=a.workspace_id
                    AND s.cycle_ends_at=a.cycle_ends_at AND s.provider=:provider AND s.plan_id=:plan
                    AND s.status IN ('active','canceling','past_due')
                JOIN credit_transactions g ON g.workspace_id=a.workspace_id
                    AND g.cycle_started_at_after=a.cycle_started_at AND g.cycle_ends_at_after=a.cycle_ends_at
                    AND g.payment_id=:payment AND g.kind='cycle_set' AND g.reason='plan_monthly'
                CROSS JOIN LATERAL (
                    SELECT coalesce(sum(c.balance_delta) FILTER (WHERE c.kind='consume'),0) AS used_delta,
                           coalesce(sum(c.reserved_delta),0) AS reserved_delta,
                           coalesce(bool_or(c.kind IN ('adjust','grant','cycle_set','cycle_reset')),false)
                             AS has_adjustment
                    FROM credit_transactions c
                    WHERE c.workspace_id=a.workspace_id AND c.created_at>=g.created_at AND c.id<>g.id
                ) movements
                WHERE a.workspace_id=:workspace AND a.refund_closed_payment_id IS NULL
                ORDER BY g.created_at DESC,g.id
                LIMIT 1
                """.trimIndent(),
            ).param("workspace", order.workspaceId)
            .param("payment", order.id)
            .param("provider", order.environment)
            .param("plan", order.planId)
            .query { rs, _ -> RefundCycle(rs.getBigDecimal("available"), rs.getBoolean("reconciled")) }
            .optional()
            .orElse(null)

    // The billing period still identifies the latest approval when an operator changes the credit cycle.
    // Block new use and renewal without changing an ambiguous credit balance.
    private fun isCurrentPaymentWithMissingGrant(
        order: BillingOrder,
        ownerId: UUID,
    ): Boolean =
        jdbc
            .sql(
                """
                SELECT EXISTS (
                    SELECT 1 FROM workspace_credit_accounts a
                    JOIN workspaces w ON w.id=a.workspace_id AND w.user_id=:ownerId
                    JOIN workspace_subscriptions s ON s.workspace_id=a.workspace_id
                        AND s.provider=:provider AND s.plan_id=:plan
                        AND s.status IN ('active','canceling','past_due')
                    WHERE a.workspace_id=:workspace AND a.refund_closed_payment_id IS NULL
                      AND :payment = (
                          SELECT CASE WHEN o.cycle_ends_at=s.cycle_ends_at THEN o.id END
                          FROM toss_billing_orders o
                          WHERE o.workspace_id=a.workspace_id AND o.environment=s.provider
                            AND o.kind IN ('charge','renewal') AND o.status='paid' AND o.approved_at IS NOT NULL
                          ORDER BY o.approved_at DESC,o.created_at DESC,o.id DESC
                          LIMIT 1
                      )
                      AND NOT EXISTS (
                          SELECT 1 FROM credit_transactions g
                          WHERE g.workspace_id=a.workspace_id AND g.cycle_started_at_after=a.cycle_started_at
                            AND g.kind='cycle_set' AND g.reason='plan_monthly' AND g.payment_id<>:payment
                      )
                )
                """.trimIndent(),
            ).param("workspace", order.workspaceId)
            .param("ownerId", ownerId)
            .param("payment", order.id)
            .param("provider", order.environment)
            .param("plan", order.planId)
            .query(Boolean::class.java)
            .single()

    private fun hasMatchingAdminOperation(
        order: BillingOrder,
        refundedDelta: Int,
    ): Boolean =
        jdbc
            .sql(
                """
                SELECT EXISTS (
                    SELECT 1 FROM admin_billing_operations
                    WHERE workspace_id=:workspace AND payment_id=:payment AND amount=:amount
                      AND status='pending' AND policy_checked
                )
                """.trimIndent(),
            ).param("workspace", order.workspaceId)
            .param("payment", order.id)
            .param("amount", refundedDelta)
            .query(Boolean::class.java)
            .single()

    private fun closeCredits(
        order: BillingOrder,
        refundEvent: UUID,
        reconciled: Boolean,
        recovered: BigDecimal,
    ) {
        jdbc
            .sql(
                """
                UPDATE workspace_credit_accounts
                SET balance=balance-:recovered, refund_closed_payment_id=:payment,
                    refund_closed_event_id=CASE WHEN :reconciled THEN :event ELSE NULL END, updated_at=now()
                WHERE workspace_id=:workspace
                """.trimIndent(),
            ).param("workspace", order.workspaceId)
            .param("payment", order.id)
            .param("event", refundEvent)
            .param("reconciled", reconciled)
            .param("recovered", recovered)
            .update()
        if (reconciled) recordRecovery(order, refundEvent, recovered)
    }

    private fun recordRecovery(
        order: BillingOrder,
        refundEvent: UUID,
        recovered: BigDecimal,
    ) {
        jdbc
            .sql(
                """
                INSERT INTO credit_transactions(
                    id,workspace_id,owner_user_id,kind,balance_delta,reserved_delta,
                    reason,note,payment_id,refund_event_id
                )
                SELECT gen_random_uuid(),id,user_id,'adjust',-:recovered,0,'refund',
                       CASE WHEN :recovered>0 THEN 'Toss payment cancellation'
                            ELSE 'Toss payment cancellation: no unreserved credits to recover' END,
                       :payment,:event
                FROM workspaces WHERE id=:workspace
                """.trimIndent(),
            ).param("workspace", order.workspaceId)
            .param("payment", order.id)
            .param("event", refundEvent)
            .param("recovered", recovered)
            .update()
    }

    private fun stopRenewal(
        order: BillingOrder,
        ownerId: UUID,
    ) {
        jdbc
            .sql(
                """
                UPDATE workspace_subscriptions SET status='canceling'
                WHERE workspace_id=:workspace AND status IN ('active','past_due')
                """.trimIndent(),
            ).param("workspace", order.workspaceId)
            .update()
        jdbc
            .sql(
                """
                UPDATE toss_billing_orders SET status='canceled'
                WHERE workspace_id=:workspace AND environment=:provider
                  AND (status IN ('scheduled','suspend_pending') OR (kind='renewal' AND status='pending'))
                  AND EXISTS (SELECT 1 FROM workspaces WHERE id=:workspace AND user_id=:ownerId)
                """.trimIndent(),
            ).param("workspace", order.workspaceId)
            .param("provider", order.environment)
            .param("ownerId", ownerId)
            .update()
        jdbc
            .sql(
                """
                UPDATE toss_billing_sessions SET state='revoking'
                WHERE workspace_id=:workspace AND environment=:provider
                  AND state NOT IN ('issuing','revoking','revoked')
                  AND EXISTS (SELECT 1 FROM workspaces WHERE id=:workspace AND user_id=:ownerId)
                """.trimIndent(),
            ).param("workspace", order.workspaceId)
            .param("provider", order.environment)
            .param("ownerId", ownerId)
            .update()
    }

    private data class RefundCycle(
        val available: BigDecimal,
        val reconciled: Boolean,
    )
}
