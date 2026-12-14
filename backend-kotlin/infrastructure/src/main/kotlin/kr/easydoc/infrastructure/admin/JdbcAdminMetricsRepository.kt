package kr.easydoc.infrastructure.admin

import kr.easydoc.application.admin.AdminMetricAmounts
import kr.easydoc.application.admin.AdminMetricMonth
import kr.easydoc.application.admin.AdminMetricUsage
import kr.easydoc.application.admin.AdminMetricsRepository
import kr.easydoc.application.admin.AdminMetricsSnapshot
import kr.easydoc.application.admin.AdminMonthPeriod
import kr.easydoc.application.admin.AdminWorkspaceMetric
import kr.easydoc.core.exceptions.NotFoundException
import org.springframework.jdbc.core.simple.JdbcClient
import org.springframework.transaction.PlatformTransactionManager
import org.springframework.transaction.TransactionDefinition
import org.springframework.transaction.support.TransactionTemplate
import java.sql.ResultSet
import java.time.ZoneOffset
import java.util.UUID

/** The monthly series, selected-month page and total share a repeatable-read snapshot. */
class JdbcAdminMetricsRepository(
    private val jdbc: JdbcClient,
    manager: PlatformTransactionManager,
) : AdminMetricsRepository {
    private val transaction =
        TransactionTemplate(manager).apply {
            isReadOnly = true
            isolationLevel = TransactionDefinition.ISOLATION_REPEATABLE_READ
        }

    override fun snapshot(
        workspaceId: UUID?,
        periods: List<AdminMonthPeriod>,
        page: Int,
        size: Int,
    ): AdminMetricsSnapshot =
        transaction.execute {
            val total = countWorkspaces(workspaceId)
            if (workspaceId != null && total == 0L) throw NotFoundException("작업공간을 찾을 수 없습니다")
            AdminMetricsSnapshot(
                undated = undated(workspaceId),
                months = months(workspaceId, periods),
                items = workspacePage(workspaceId, periods.first(), page, size),
                total = total,
            )
        }

    private fun countWorkspaces(workspaceId: UUID?): Long =
        jdbc
            .sql("SELECT count(*) FROM workspaces ${workspaceFilter(workspaceId)}")
            .bindWorkspace(workspaceId)
            .query(Long::class.java)
            .single()

    private fun undated(workspaceId: UUID?): AdminMetricAmounts =
        jdbc
            .sql(
                """
                SELECT $PAYMENT_COLUMNS $PAYMENT_SOURCE
                WHERE e.occurred_at IS NULL ${ledgerFilter(workspaceId, "e.")}
                """.trimIndent(),
            ).bindWorkspace(workspaceId)
            .query { rs, _ -> rs.amounts() }
            .single()

    private fun months(
        workspaceId: UUID?,
        periods: List<AdminMonthPeriod>,
    ): List<AdminMetricMonth> {
        // Three independent ledger aggregates per period avoid multiplying sibling rows.
        // Whole-service sums retain anonymized ledger data while the workspace page only exposes current workspaces.
        val filter = ledgerFilter(workspaceId)
        val paymentFilter = ledgerFilter(workspaceId, "e.")
        val ranges =
            periods.indices.joinToString(",") {
                "(CAST(:month$it AS text), CAST(:from$it AS timestamptz), CAST(:until$it AS timestamptz))"
            }
        val query =
            jdbc
                .sql(
                    """
                    WITH periods(month_key,starts,ends) AS (VALUES $ranges)
                    SELECT m.month_key, p.*, c.consumed, u.*
                    FROM periods m
                    CROSS JOIN LATERAL (
                        SELECT $PAYMENT_COLUMNS $PAYMENT_SOURCE
                        WHERE e.occurred_at>=m.starts AND e.occurred_at<m.ends $paymentFilter
                    ) p
                    CROSS JOIN LATERAL (
                        SELECT coalesce(-sum(balance_delta),0) AS consumed FROM credit_transactions
                        WHERE kind='consume' AND created_at>=m.starts AND created_at<m.ends $filter
                    ) c
                    CROSS JOIN LATERAL (
                        SELECT $USAGE_COLUMNS FROM llm_calls
                        WHERE called_at>=m.starts AND called_at<m.ends $filter
                    ) u
                    ORDER BY m.starts DESC
                    """.trimIndent(),
                ).bindWorkspace(workspaceId)
        periods.forEachIndexed { index, period ->
            query
                .param("month$index", period.month)
                .param("from$index", period.from.atOffset(ZoneOffset.UTC))
                .param("until$index", period.until.atOffset(ZoneOffset.UTC))
        }
        return query.query { rs, _ -> AdminMetricMonth(rs.getString("month_key"), rs.amounts(), rs.usage()) }.list()
    }

    private fun workspacePage(
        workspaceId: UUID?,
        period: AdminMonthPeriod,
        page: Int,
        size: Int,
    ): List<AdminWorkspaceMetric> =
        jdbc
            .sql(
                """
                WITH workspace_page AS (
                    SELECT id,name FROM workspaces ${workspaceFilter(workspaceId)}
                    ORDER BY name,id LIMIT :size OFFSET :offset
                ), consumed AS (
                    SELECT c.workspace_id,-sum(c.balance_delta) AS consumed
                    FROM credit_transactions c JOIN workspace_page w ON w.id=c.workspace_id
                    WHERE c.kind='consume' AND c.created_at>=:from AND c.created_at<:until
                    GROUP BY c.workspace_id
                ), usage AS (
                    SELECT l.workspace_id,$USAGE_COLUMNS
                    FROM llm_calls l JOIN workspace_page w ON w.id=l.workspace_id
                    WHERE l.called_at>=:from AND l.called_at<:until
                    GROUP BY l.workspace_id
                )
                SELECT w.id,w.name,coalesce(c.consumed,0) AS consumed,coalesce(u.documents,0) AS documents,
                       u.known_cost_usd,coalesce(u.unknown_cost_calls,0) AS unknown_cost_calls
                FROM workspace_page w
                LEFT JOIN consumed c ON c.workspace_id=w.id
                LEFT JOIN usage u ON u.workspace_id=w.id
                ORDER BY w.name,w.id
                """.trimIndent(),
            ).bindWorkspace(workspaceId)
            .param("from", period.from.atOffset(ZoneOffset.UTC))
            .param("until", period.until.atOffset(ZoneOffset.UTC))
            .param("size", size)
            .param("offset", (page.toLong() - 1) * size)
            .query { rs, _ ->
                AdminWorkspaceMetric(
                    workspaceId = rs.getObject("id", UUID::class.java),
                    workspaceName = rs.getString("name"),
                    usage = rs.usage(),
                )
            }.list()

    private fun workspaceFilter(workspaceId: UUID?): String = if (workspaceId == null) "" else "WHERE id=:workspace"

    private fun ledgerFilter(
        workspaceId: UUID?,
        qualifier: String = "",
    ): String = if (workspaceId == null) "" else "AND ${qualifier}workspace_id=:workspace"

    private fun JdbcClient.StatementSpec.bindWorkspace(workspaceId: UUID?): JdbcClient.StatementSpec =
        if (workspaceId == null) this else param("workspace", workspaceId)

    private fun ResultSet.amounts(): AdminMetricAmounts =
        AdminMetricAmounts(
            getLong("paid"),
            getLong("refunded"),
            getLong("test_paid"),
            getLong("test_refunded"),
            getLong("unknown_environment_paid"),
            getLong("unknown_environment_refunded"),
        )

    private fun ResultSet.usage(): AdminMetricUsage =
        AdminMetricUsage(
            getBigDecimal("consumed"),
            getLong("documents"),
            getBigDecimal("known_cost_usd"),
            getLong("unknown_cost_calls"),
        )

    private companion object {
        const val PAYMENT_SOURCE =
            """
            FROM subscription_payment_events e
            LEFT JOIN subscription_payments p ON p.workspace_id=e.workspace_id AND p.id=e.payment_id
            CROSS JOIN LATERAL (
                SELECT CASE
                    WHEN p.provider='toss_live' AND NOT e.is_test THEN 'live'
                    WHEN p.provider IN ('stub','toss_test') AND e.is_test THEN 'test'
                    ELSE 'unknown'
                END AS environment
            ) classification
            """

        const val PAYMENT_COLUMNS =
            """
            coalesce(sum(e.amount_krw) FILTER (WHERE environment='live' AND e.kind='payment'),0) AS paid,
            coalesce(sum(e.amount_krw) FILTER (WHERE environment='live' AND e.kind='refund'),0) AS refunded,
            coalesce(sum(e.amount_krw) FILTER (WHERE environment='test' AND e.kind='payment'),0) AS test_paid,
            coalesce(sum(e.amount_krw) FILTER (WHERE environment='test' AND e.kind='refund'),0) AS test_refunded,
            coalesce(sum(e.amount_krw) FILTER (WHERE environment='unknown' AND e.kind='payment'),0) AS unknown_environment_paid,
            coalesce(sum(e.amount_krw) FILTER (WHERE environment='unknown' AND e.kind='refund'),0) AS unknown_environment_refunded
            """

        // Same completed-document and cost semantics as JdbcAdminMonthlyReportRepository.
        const val USAGE_COLUMNS =
            """
            count(DISTINCT document_id) FILTER (WHERE outcome='completed' AND purpose IN ('convert','repair','reconvert')) AS documents,
            sum(estimated_cost_usd) FILTER (WHERE outcome='completed') AS known_cost_usd,
            count(*) FILTER (WHERE estimated_cost_usd IS NULL) AS unknown_cost_calls
            """
    }
}
