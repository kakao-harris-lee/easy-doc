package kr.easydoc.api

import ch.qos.logback.classic.Logger
import ch.qos.logback.classic.spi.ILoggingEvent
import ch.qos.logback.core.read.ListAppender
import kr.easydoc.api.admin.AdminMetricsController
import kr.easydoc.api.auth.AuthenticatedUser
import kr.easydoc.application.admin.AdminMetricAmounts
import kr.easydoc.application.admin.AdminMetricMonth
import kr.easydoc.application.admin.AdminMetricUsage
import kr.easydoc.application.admin.AdminMetricsRepository
import kr.easydoc.application.admin.AdminMetricsService
import kr.easydoc.application.admin.AdminMetricsSnapshot
import kr.easydoc.application.admin.AdminMonthPeriod
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.slf4j.LoggerFactory
import java.math.BigDecimal
import java.time.Clock
import java.time.Instant
import java.time.ZoneId
import java.util.UUID

class AdminMetricsRegressionTest {
    @Test
    fun `metrics audit records actor and optional workspace without query values`() {
        val requests = mutableListOf<Pair<UUID?, Pair<Int, Int>>>()
        val repository =
            object : AdminMetricsRepository {
                override fun snapshot(
                    workspaceId: UUID?,
                    periods: List<AdminMonthPeriod>,
                    page: Int,
                    size: Int,
                ): AdminMetricsSnapshot {
                    requests += workspaceId to (page to size)
                    val amounts = AdminMetricAmounts(0, 0, 0, 0, 0, 0)
                    val usage = AdminMetricUsage(BigDecimal.ZERO, 0, null, 0)
                    return AdminMetricsSnapshot(
                        undated = amounts,
                        months = periods.map { AdminMetricMonth(it.month, amounts, usage) },
                        items = emptyList(),
                        total = 0,
                    )
                }
            }
        val service =
            AdminMetricsService(
                repository,
                ZoneId.of("Asia/Seoul"),
                Clock.fixed(Instant.parse("2026-12-14T00:00:00Z"), ZoneId.of("UTC")),
            )
        val controller = AdminMetricsController(service)
        val actor = UUID.randomUUID()
        val workspace = UUID.randomUUID()
        val logger = LoggerFactory.getLogger("admin_action") as Logger
        val appender = ListAppender<ILoggingEvent>().apply { start() }
        logger.addAppender(appender)
        try {
            val workspaceResponse = controller.read(AuthenticatedUser(actor), "2024-05", workspace.toString(), 7, 11)
            val globalResponse = controller.read(AuthenticatedUser(actor), "2024-05", null, 3, 13)
            assertThat(workspaceResponse.statusCode.value()).isEqualTo(200)
            assertThat(globalResponse.statusCode.value()).isEqualTo(200)
        } finally {
            logger.detachAppender(appender)
            appender.stop()
        }

        assertThat(requests).containsExactly(workspace to (7 to 11), null to (3 to 13))
        assertThat(appender.list.map { it.formattedMessage })
            .containsExactly(
                "action=metrics actor=$actor target=$workspace",
                "action=metrics actor=$actor",
            )
    }
}
