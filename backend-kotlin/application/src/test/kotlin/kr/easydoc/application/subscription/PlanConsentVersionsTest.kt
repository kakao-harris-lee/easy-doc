package kr.easydoc.application.subscription

import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test

/** 동의 판과 그 판을 처음 정한 약관 버전의 표. 설계: `docs/plans/2026-12-10-open-all-plans.md` 「동의 판」. */
class PlanConsentVersionsTest {
    @Test
    fun `동의 판은 플랜 id 에서 끌어낸다`() {
        assertThat(PlanConsentVersions.of("start")).isEqualTo("start-monthly-v1")
        assertThat(PlanConsentVersions.of("basic")).isEqualTo("basic-monthly-v1")
        assertThat(PlanConsentVersions.of("pro")).isEqualTo("pro-monthly-v1")
    }

    @Test
    fun `파는 세 플랜의 동의 판은 모두 약관이 정한 판이다`() {
        SubscriptionPlanCatalog.all().forEach { plan ->
            assertThat(PlanConsentVersions.definedBy(PlanConsentVersions.of(plan.id)))
                .describedAs(plan.id)
                .isIn(LegalSnapshot.TERMS_VERSIONS)
        }
    }

    @Test
    fun `Start 판은 첫 약관이 정했고 Basic 과 Pro 판은 2026-12-11 약관이 정했다`() {
        assertThat(PlanConsentVersions.definedBy("start-monthly-v1")).isEqualTo("2026-11-01")
        assertThat(PlanConsentVersions.definedBy("basic-monthly-v1")).isEqualTo("2026-12-11")
        assertThat(PlanConsentVersions.definedBy("pro-monthly-v1")).isEqualTo("2026-12-11")
    }

    @Test
    fun `약관이 정한 적 없는 판은 가리킬 약관이 없다`() {
        listOf("start-monthly-v0", "enterprise-monthly-v1", "basic-monthly-v2", "").forEach { unknown ->
            assertThat(PlanConsentVersions.definedBy(unknown)).describedAs(unknown).isNull()
        }
    }
}
