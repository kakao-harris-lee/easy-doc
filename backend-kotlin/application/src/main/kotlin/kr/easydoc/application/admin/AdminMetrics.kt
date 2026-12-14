package kr.easydoc.application.admin

import kr.easydoc.core.exceptions.InvalidInputException
import java.math.BigDecimal
import java.time.Clock
import java.time.Instant
import java.time.YearMonth
import java.time.ZoneId
import java.time.temporal.ChronoUnit
import java.util.UUID

data class AdminMetricAmounts(
    val paidKrw: Long,
    val refundedKrw: Long,
    val testPaidKrw: Long,
    val testRefundedKrw: Long,
    val unknownEnvironmentPaidKrw: Long,
    val unknownEnvironmentRefundedKrw: Long,
)

data class AdminMetricUsage(
    val consumed: BigDecimal,
    val documents: Long,
    val knownCostUsd: BigDecimal?,
    val unknownCostCalls: Long,
)

data class AdminMetricMonth(
    val month: String,
    val amounts: AdminMetricAmounts,
    val usage: AdminMetricUsage,
)

data class AdminWorkspaceMetric(
    val workspaceId: UUID,
    val workspaceName: String,
    val usage: AdminMetricUsage,
) {
    override fun toString(): String = "AdminWorkspaceMetric(workspaceId=$workspaceId)"
}

data class AdminMetricsSnapshot(
    val undated: AdminMetricAmounts,
    val months: List<AdminMetricMonth>,
    val items: List<AdminWorkspaceMetric>,
    val total: Long,
)

data class AdminMetricsReport(
    val month: String,
    val timezone: String,
    val asOf: Instant,
    val workspaceId: UUID?,
    val page: Int,
    val size: Int,
    val snapshot: AdminMetricsSnapshot,
)

interface AdminMetricsRepository {
    fun snapshot(
        workspaceId: UUID?,
        periods: List<AdminMonthPeriod>,
        page: Int,
        size: Int,
    ): AdminMetricsSnapshot
}

class AdminMetricsService(
    private val repository: AdminMetricsRepository,
    private val zone: ZoneId,
    private val clock: Clock,
) {
    fun report(
        rawMonth: String,
        workspaceId: UUID?,
        page: Int,
        size: Int,
    ): AdminMetricsReport {
        validateAdminReportPage(page, size)
        val asOf = clock.instant().truncatedTo(ChronoUnit.MICROS)
        val resolver = AdminMonthResolver(zone, Clock.fixed(asOf, zone))
        val selected = resolver.resolve(rawMonth)
        val month = YearMonth.parse(selected.month)
        val previous = month.minusMonths(1)
        val oldest = month.minusMonths(2)
        if (oldest.year < 1) throw InvalidInputException("조회 월은 0001-03 이후여야 합니다")
        val periods =
            listOf(
                if (selected.current) selected.copy(until = asOf) else selected,
                resolver.resolve(previous.toString()),
                resolver.resolve(oldest.toString()),
            )
        return AdminMetricsReport(
            month = selected.month,
            timezone = zone.id,
            asOf = asOf,
            workspaceId = workspaceId,
            page = page,
            size = size,
            snapshot = repository.snapshot(workspaceId, periods, page, size),
        )
    }
}
