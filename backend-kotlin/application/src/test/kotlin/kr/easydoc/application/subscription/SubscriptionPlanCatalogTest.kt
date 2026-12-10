package kr.easydoc.application.subscription

import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.Test

class SubscriptionPlanCatalogTest {
    /**
     * 가격·제공량의 정본은 이 카탈로그 하나다 — 숫자를 다른 주 코드에 다시 적지 않는다.
     * 값은 `docs/plans/2026-12-10-open-all-plans.md` 의 가격표다.
     */
    @Test
    fun `all and require share the three sold plans`() {
        val start = SubscriptionPlan("start", "Start", 50, 99_000)
        val basic = SubscriptionPlan("basic", "Basic", 200, 190_000)
        val pro = SubscriptionPlan("pro", "Pro", 1_000, 599_000)

        assertThat(SubscriptionPlanCatalog.all()).containsExactly(start, basic, pro)
        assertThat(SubscriptionPlanCatalog.require("start")).isEqualTo(start)
        assertThat(SubscriptionPlanCatalog.require("basic")).isEqualTo(basic)
        assertThat(SubscriptionPlanCatalog.require("pro")).isEqualTo(pro)
    }

    @Test
    fun `require rejects plans outside the catalog`() {
        listOf("enterprise", "starter", "Start", "").forEach { unknown ->
            assertThatThrownBy { SubscriptionPlanCatalog.require(unknown) }
                .describedAs(unknown)
                .isInstanceOf(kr.easydoc.core.exceptions.InvalidInputException::class.java)
                .hasMessage("알 수 없는 구독 플랜입니다")
        }
    }
}
