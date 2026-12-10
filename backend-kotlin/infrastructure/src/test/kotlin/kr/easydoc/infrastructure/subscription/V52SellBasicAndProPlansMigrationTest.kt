package kr.easydoc.infrastructure.subscription

import kr.easydoc.application.subscription.SubscriptionPlanCatalog
import kr.easydoc.infrastructure.DatabaseHandle
import kr.easydoc.infrastructure.PostgresTestSupport
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.flywaydb.core.Flyway
import org.junit.jupiter.api.Test
import java.sql.SQLException
import java.time.Instant
import java.util.UUID

/**
 * `V52__sell_basic_and_pro_plans.sql` — V25 가 `plan_id = 'start'` 로 좁혀 둔
 * `workspace_subscriptions_plan_id_check` 를 카탈로그의 세 플랜으로 되돌리는 마이그레이션.
 *
 * 제약은 카탈로그와 **같은 집합**이어야 한다 — 한쪽만 넓히면 카탈로그가 파는 플랜을 DB 가
 * 거절하거나, DB 가 카탈로그에 없는 plan_id 를 받는다.
 */
class V52SellBasicAndProPlansMigrationTest {
    @Test
    fun `workspace subscriptions accept every catalog plan and reject anything else`() {
        val database = PostgresTestSupport.createEmptyDatabase("v52_plan_id_check")
        migrate(database)
        val workspace = seedWorkspace(database)

        SubscriptionPlanCatalog.all().forEach { plan ->
            insertSubscription(database, workspace, plan.id, plan.allowance, plan.monthlyPrice)
            assertThat(
                database.queryInt(
                    "SELECT count(*) FROM workspace_subscriptions " +
                        "WHERE workspace_id='$workspace' AND plan_id='${plan.id}'",
                ),
            ).describedAs(plan.id).isEqualTo(1)
            database.execute("DELETE FROM workspace_subscriptions WHERE workspace_id='$workspace'")
        }

        listOf("enterprise", "starter", "Start").forEach { unknown ->
            assertThatThrownBy { insertSubscription(database, workspace, unknown, 50, 99_000) }
                .describedAs(unknown)
                .isInstanceOf(SQLException::class.java)
        }
    }

    private fun insertSubscription(
        database: DatabaseHandle,
        workspace: UUID,
        planId: String,
        allowance: Int,
        monthlyPrice: Int,
    ) {
        database.execute(
            """
            INSERT INTO workspace_subscriptions
              (workspace_id, plan_id, allowance, monthly_price, status, cycle_ends_at, provider)
            VALUES ('$workspace','$planId',$allowance,$monthlyPrice,'active','${
                Instant.parse("2027-01-01T00:00:00Z")
            }','toss_live')
            """.trimIndent(),
        )
    }

    private fun migrate(database: DatabaseHandle) {
        Flyway
            .configure()
            .dataSource(database.jdbcUrl, database.username, database.password)
            .locations("classpath:db/migration")
            .load()
            .migrate()
    }

    private fun seedWorkspace(database: DatabaseHandle): UUID {
        val user = UUID.randomUUID()
        val workspace = UUID.randomUUID()
        database.execute("INSERT INTO users(id,email,password_hash) VALUES ('$user','v52@example.test','test')")
        database.execute("INSERT INTO workspaces(id,user_id,name) VALUES ('$workspace','$user','V52')")
        return workspace
    }
}
