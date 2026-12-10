package kr.easydoc.application.subscription

import kr.easydoc.core.exceptions.ConflictException
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.Test
import java.time.Instant

/**
 * 플랜은 **그 조건을 정한 약관이 시행된 뒤에만** 실결제로 팔 수 있다.
 *
 * Start 에는 이미 관문이 있었다([TossBillingService.purchaseAllowed] 의
 * [LegalSnapshot.EFFECTIVE_AT] 검사). Basic·Pro 는 `terms-2026-12-11` 이 처음 정했으므로 그 전에
 * 구매 플래그가 켜지면 599,000원이 승인되고도 그 동의는 시스템이 스스로 불완전한 증거로
 * 격리한다. 운영 절차가 아니라 코드로 막는다.
 *
 * 관문은 `toss_live` 에만 걸린다 — 테스트 결제는 실제 시계로 도는 E2E 가 쓴다. 갱신과 카드
 * 변경에도 걸지 않는다(이미 팔린 구독의 뒤처리다).
 */
class TossBillingPlanSaleGateTest {
    /** Basic·Pro 의 조건을 정한 `terms-2026-12-11` 의 시행 시각. */
    private val basicAndProInForce: Instant = Instant.parse("2026-12-11T00:00:00+09:00")

    @Test
    fun `live purchase of a plan whose terms are not yet in force is refused`() {
        listOf("basic", "pro").forEach { plan ->
            val f = beforePurchase(LegalSnapshot.EFFECTIVE_AT)

            assertThatThrownBy { f.service.begin(f.owner, f.workspace, plan, consentVersion = consent(plan)) }
                .describedAs(plan)
                .isInstanceOf(ConflictException::class.java)
                .hasMessage("이 플랜은 아직 결제할 수 없습니다")
            assertThat(f.store.currentSession).isNull()
        }
    }

    @Test
    fun `Start is sellable from the first terms as before`() {
        val f = beforePurchase(LegalSnapshot.EFFECTIVE_AT)

        val session = f.service.begin(f.owner, f.workspace, "start", consentVersion = consent("start"))

        assertThat(session.planId).isEqualTo("start")
    }

    @Test
    fun `a plan opens by itself the instant its terms take effect`() {
        listOf("basic", "pro").forEach { plan ->
            val justBefore = beforePurchase(basicAndProInForce.minusSeconds(1))
            assertThatThrownBy {
                justBefore.service.begin(justBefore.owner, justBefore.workspace, plan, consentVersion = consent(plan))
            }.describedAs(plan)
                .isInstanceOf(ConflictException::class.java)
                .hasMessage("이 플랜은 아직 결제할 수 없습니다")

            val onEffective = beforePurchase(basicAndProInForce)
            val session =
                onEffective.service.begin(
                    onEffective.owner,
                    onEffective.workspace,
                    plan,
                    consentVersion = consent(plan),
                )
            assertThat(session.planId).describedAs(plan).isEqualTo(plan)
        }
    }

    /** 테스트 결제는 실제 시계로 도는 E2E 가 쓴다 — 약관 시행 시각으로 막지 않는다. */
    @Test
    fun `test billing is not gated by the terms of a plan`() {
        listOf("basic", "pro").forEach { plan ->
            val f = TossBillingFixture(now = LegalSnapshot.EFFECTIVE_AT.minusSeconds(1))
            f.store.orders.clear()
            f.store.currentSession = null

            assertThat(f.service.begin(f.owner, f.workspace, plan).planId).describedAs(plan).isEqualTo(plan)
        }
    }

    /**
     * 조회의 `plans` 는 **지금 이 환경에서 살 수 있는** 플랜이다. 프런트가 서버 `plans` 에 없는
     * 플랜을 「결제 준비 중」으로 보이므로, 자정 전에는 Basic·Pro 가 준비 중이고 자정부터 저절로
     * 열린다 — 배포나 플래그를 그 시각에 맞춰 손댈 필요가 없다.
     */
    @Test
    fun `overview lists only the plans that can be bought now`() {
        val beforeMidnight = beforePurchase(Instant.parse("2026-12-10T23:59:59+09:00"))
        assertThat(beforeMidnight.overview().plans.map { it.id }).containsExactly("start")

        val onEffective = beforePurchase(basicAndProInForce)
        assertThat(onEffective.overview().plans.map { it.id }).containsExactly("start", "basic", "pro")
        assertThat(onEffective.overview().plans.map { it.monthlyPrice }).containsExactly(99_000, 190_000, 599_000)

        val test = TossBillingFixture(now = LegalSnapshot.EFFECTIVE_AT.minusSeconds(1))
        assertThat(test.overview().plans.map { it.id }).containsExactly("start", "basic", "pro")
    }

    /**
     * 등록은 됐는데 청구 시점에 아직 팔 수 없는 `charge` 주문은 청구되지 않고 보류·재시도로
     * 돌아간다 — 기존의 불확실 결과 흐름 그대로다.
     */
    @Test
    fun `a charge order for a plan that cannot be sold yet is held instead of charged`() {
        val f = withCard(LegalSnapshot.EFFECTIVE_AT)
        val order = basicCharge(f)

        f.service.process(order.id)

        assertThat(f.gateway.charges).isZero()
        assertThat(f.store.releases.map { it.first }).containsExactly(order.id)
        assertThat(f.current).isNull()
    }

    @Test
    fun `the same charge order is attempted once its plan can be sold`() {
        val f = withCard(basicAndProInForce)
        val order = basicCharge(f)

        f.service.process(order.id)

        assertThat(f.gateway.charges).isEqualTo(1)
    }

    /** 갱신은 이미 팔린 구독의 뒤처리다 — 관문에 걸지 않는다. */
    @Test
    fun `renewal of an existing subscription is not gated`() {
        val f = withCard(LegalSnapshot.EFFECTIVE_AT)
        val order = basicCharge(f).copy(kind = "renewal")
        f.store.orders[order.id] = order

        f.service.process(order.id)

        assertThat(f.gateway.charges).isEqualTo(1)
    }

    /** 카드 변경도 이미 팔린 구독의 뒤처리다. */
    @Test
    fun `card replacement for an existing subscription is not gated`() {
        val f = withCard(LegalSnapshot.EFFECTIVE_AT)
        f.store.orders.clear()
        f.current =
            Subscription(
                f.workspace,
                f.owner,
                "basic",
                200,
                190_000,
                "active",
                f.now.plusSeconds(86_400),
                PaymentEnvironments.TOSS_LIVE,
            )

        val session = f.service.begin(f.owner, f.workspace, "basic", "replace_card")

        assertThat(session.purpose).isEqualTo("replace_card")
        assertThat(session.planId).isEqualTo("basic")
    }

    private fun consent(planId: String): String = PlanConsentVersions.of(planId)

    /** 구매 전 상태 — 주문도 세션도 없는 실결제 작업 공간. */
    private fun beforePurchase(at: Instant): TossBillingFixture =
        TossBillingFixture(environment = PaymentEnvironments.TOSS_LIVE, now = at).also {
            it.store.orders.clear()
            it.store.currentSession = null
        }

    /** 카드는 등록됐고 주문만 없는 실결제 작업 공간. */
    private fun withCard(at: Instant): TossBillingFixture =
        TossBillingFixture(environment = PaymentEnvironments.TOSS_LIVE, now = at).also {
            it.store.orders.clear()
        }

    private fun basicCharge(f: TossBillingFixture): BillingOrder {
        val order = f.order.copy(planId = "basic", amount = 190_000)
        f.store.orders[order.id] = order
        return order
    }
}
