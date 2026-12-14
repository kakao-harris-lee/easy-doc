package kr.easydoc.api.admin

import com.fasterxml.jackson.annotation.JsonProperty
import jakarta.validation.constraints.Max
import jakarta.validation.constraints.Min
import jakarta.validation.constraints.Pattern
import kr.easydoc.api.auth.AuthenticatedUser
import kr.easydoc.application.admin.AdminMetricMonth
import kr.easydoc.application.admin.AdminMetricsReport
import kr.easydoc.application.admin.AdminMetricsService
import kr.easydoc.application.admin.AdminWorkspaceMetric
import org.springframework.http.HttpStatus
import org.springframework.http.ResponseEntity
import org.springframework.web.bind.annotation.GetMapping
import org.springframework.web.bind.annotation.RequestParam
import org.springframework.web.bind.annotation.RestController
import java.math.BigDecimal
import java.util.UUID

@RestController
class AdminMetricsController(private val metrics: AdminMetricsService) {
    @GetMapping("/admin/metrics")
    fun read(
        user: AuthenticatedUser,
        @RequestParam
        @Pattern(regexp = "[0-9]{4}-(0[1-9]|1[0-2])")
        month: String,
        @RequestParam("workspace_id", required = false)
        @Pattern(regexp = "[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}")
        rawWorkspaceId: String?,
        @RequestParam(defaultValue = "1") @Min(1) @Max(100000) page: Int,
        @RequestParam(defaultValue = "20") @Min(1) @Max(100) size: Int,
    ): ResponseEntity<AdminMetricsResponse> {
        val workspaceId = rawWorkspaceId?.let(UUID::fromString)
        val report = metrics.report(month, workspaceId, page, size)
        if (workspaceId == null) {
            AdminActionLog.record("metrics", user.id)
        } else {
            AdminActionLog.record("metrics", user.id, workspaceId)
        }
        return adminResponse(HttpStatus.OK).body(AdminMetricsResponse.of(report))
    }
}

@Suppress("LongParameterList") // The wire contract places undated totals at the top level.
data class AdminMetricsResponse(
    @get:JsonProperty("month") val month: String,
    @get:JsonProperty("timezone") val timezone: String,
    @get:JsonProperty("as_of") val asOf: String,
    @get:JsonProperty("workspace_id") val workspaceId: UUID?,
    @get:JsonProperty("unknown_date_paid_krw") val unknownDatePaidKrw: Long,
    @get:JsonProperty("unknown_date_refund_krw") val unknownDateRefundKrw: Long,
    @get:JsonProperty("test_unknown_date_paid_krw") val testUnknownDatePaidKrw: Long,
    @get:JsonProperty("test_unknown_date_refund_krw") val testUnknownDateRefundKrw: Long,
    @get:JsonProperty("unknown_environment_unknown_date_paid_krw") val unknownEnvironmentUnknownDatePaidKrw: Long,
    @get:JsonProperty("unknown_environment_unknown_date_refund_krw") val unknownEnvironmentUnknownDateRefundKrw: Long,
    @get:JsonProperty("months") val months: List<AdminMetricMonthResponse>,
    @get:JsonProperty("items") val items: List<AdminWorkspaceMetricResponse>,
    @get:JsonProperty("page") val page: Int,
    @get:JsonProperty("size") val size: Int,
    @get:JsonProperty("total") val total: Long,
) {
    override fun toString(): String = "AdminMetricsResponse(redacted)"

    companion object {
        fun of(value: AdminMetricsReport): AdminMetricsResponse =
            AdminMetricsResponse(
                month = value.month,
                timezone = value.timezone,
                asOf = value.asOf.toString(),
                workspaceId = value.workspaceId,
                unknownDatePaidKrw = value.snapshot.undated.paidKrw,
                unknownDateRefundKrw = value.snapshot.undated.refundedKrw,
                testUnknownDatePaidKrw = value.snapshot.undated.testPaidKrw,
                testUnknownDateRefundKrw = value.snapshot.undated.testRefundedKrw,
                unknownEnvironmentUnknownDatePaidKrw = value.snapshot.undated.unknownEnvironmentPaidKrw,
                unknownEnvironmentUnknownDateRefundKrw = value.snapshot.undated.unknownEnvironmentRefundedKrw,
                months = value.snapshot.months.map(AdminMetricMonthResponse::of),
                items = value.snapshot.items.map(AdminWorkspaceMetricResponse::of),
                page = value.page,
                size = value.size,
                total = value.snapshot.total,
            )
    }
}

@Suppress("LongParameterList") // A month combines payment and usage measures at the same grain.
data class AdminMetricMonthResponse(
    @get:JsonProperty("month") val month: String,
    @get:JsonProperty("paid_krw") val paidKrw: Long,
    @get:JsonProperty("refunded_krw") val refundedKrw: Long,
    @get:JsonProperty("test_paid_krw") val testPaidKrw: Long,
    @get:JsonProperty("test_refunded_krw") val testRefundedKrw: Long,
    @get:JsonProperty("unknown_environment_paid_krw") val unknownEnvironmentPaidKrw: Long,
    @get:JsonProperty("unknown_environment_refunded_krw") val unknownEnvironmentRefundedKrw: Long,
    @get:JsonProperty("consumed") val consumed: BigDecimal,
    @get:JsonProperty("documents") val documents: Long,
    @get:JsonProperty("known_cost_usd") val knownCostUsd: String?,
    @get:JsonProperty("unknown_cost_calls") val unknownCostCalls: Long,
) {
    companion object {
        fun of(value: AdminMetricMonth): AdminMetricMonthResponse =
            AdminMetricMonthResponse(
                month = value.month,
                paidKrw = value.amounts.paidKrw,
                refundedKrw = value.amounts.refundedKrw,
                testPaidKrw = value.amounts.testPaidKrw,
                testRefundedKrw = value.amounts.testRefundedKrw,
                unknownEnvironmentPaidKrw = value.amounts.unknownEnvironmentPaidKrw,
                unknownEnvironmentRefundedKrw = value.amounts.unknownEnvironmentRefundedKrw,
                consumed = value.usage.consumed,
                documents = value.usage.documents,
                knownCostUsd = value.usage.knownCostUsd?.toPlainString(),
                unknownCostCalls = value.usage.unknownCostCalls,
            )
    }
}

data class AdminWorkspaceMetricResponse(
    @get:JsonProperty("workspace_id") val workspaceId: UUID,
    @get:JsonProperty("workspace_name") val workspaceName: String,
    @get:JsonProperty("consumed") val consumed: BigDecimal,
    @get:JsonProperty("documents") val documents: Long,
    @get:JsonProperty("known_cost_usd") val knownCostUsd: String?,
    @get:JsonProperty("unknown_cost_calls") val unknownCostCalls: Long,
) {
    override fun toString(): String = "AdminWorkspaceMetricResponse(workspaceId=$workspaceId)"

    companion object {
        fun of(value: AdminWorkspaceMetric): AdminWorkspaceMetricResponse =
            AdminWorkspaceMetricResponse(
                workspaceId = value.workspaceId,
                workspaceName = value.workspaceName,
                consumed = value.usage.consumed,
                documents = value.usage.documents,
                knownCostUsd = value.usage.knownCostUsd?.toPlainString(),
                unknownCostCalls = value.usage.unknownCostCalls,
            )
    }
}
