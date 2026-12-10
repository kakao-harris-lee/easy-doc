package kr.easydoc.application.subscription

import kr.easydoc.core.exceptions.ConflictException
import kr.easydoc.core.exceptions.InvalidInputException
import kr.easydoc.core.security.Secret
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.Test
import java.time.Instant
import java.util.UUID

/**
 * 세 플랜(Start·Basic·Pro)을 모두 파는 뒤의 플랜 선택 규칙 — 동의 판, 플랜 값 청구, 구독 상태별
 * 신규 구매. 구매 가능 판정(검수 allowlist·실결제 전환·약관 시행 시각)은
 * [TossBillingLiveGateTest] 가 따로 잰다.
 *
 * 설계: `docs/plans/2026-12-10-open-all-plans.md`.
 */
class TossBillingPlanSelectionTest {
    @Test
    fun `live purchase accepts only the consent version of the requested plan`() {
        listOf("start", "basic", "pro").forEach { plan ->
            val f = live()

            val session = f.service.begin(f.owner, f.workspace, plan, consentVersion = PlanConsentVersions.of(plan))

            assertThat(session.planId).describedAs(plan).isEqualTo(plan)
            assertThat(session.consentVersion).isEqualTo("$plan-monthly-v1")
            assertThat(session.consentAt).isEqualTo(f.now)
        }
    }

    @Test
    fun `live purchase rejects a missing or mismatched consent version`() {
        listOf(
            "basic" to "start-monthly-v1",
            "basic" to null,
            "start" to "basic-monthly-v1",
            "pro" to "basic-monthly-v1",
            "start" to "start-monthly-v0",
        ).forEach { (plan, consent) ->
            val f = live()

            assertThatThrownBy { f.service.begin(f.owner, f.workspace, plan, consentVersion = consent) }
                .describedAs("$plan / $consent")
                .isInstanceOf(InvalidInputException::class.java)
                .hasMessage("정기결제 조건에 동의해 주세요")
            assertThat(f.store.currentSession).isNull()
        }
    }

    /** 테스트 환경은 동의 판을 요구하지 않는다 — 실결제 신규 구매에만 걸리는 관문이다. */
    @Test
    fun `test billing does not require a consent version`() {
        val f = TossBillingFixture()
        f.store.orders.clear()
        f.store.currentSession = null

        val session = f.service.begin(f.owner, f.workspace, "pro")

        assertThat(session.planId).isEqualTo("pro")
        assertThat(session.consentVersion).isNull()
    }

    /**
     * 첫 결제의 금액과 지급 제공량은 고른 플랜의 값이고, 만료된 Start 구독의 작업 공간이 Basic 을
     * 사면 구독 행이 Basic 값으로 바뀐다.
     */
    @Test
    fun `initial approval writes the bought plan values over an expired subscription`() {
        val f = live()
        f.current =
            Subscription(f.workspace, f.owner, "start", 50, 99_000, "expired", f.now, PaymentEnvironments.TOSS_LIVE)
        val order = basicOrder(f)
        f.gateway.payment = approved(order.id, 190_000, f.now)

        f.service.process(order.id)

        assertThat(f.current?.planId).isEqualTo("basic")
        assertThat(f.current?.allowance).isEqualTo(200)
        assertThat(f.current?.monthlyPrice).isEqualTo(190_000)
        assertThat(f.current?.status).isEqualTo("active")
    }

    @Test
    fun `initial approval of Pro grants the Pro allowance at the Pro price`() {
        val f = live()
        val order = proOrder(f)
        f.gateway.payment = approved(order.id, 599_000, f.now)

        f.service.process(order.id)

        assertThat(f.current?.planId).isEqualTo("pro")
        assertThat(f.current?.allowance).isEqualTo(1_000)
        assertThat(f.current?.monthlyPrice).isEqualTo(599_000)
    }

    /** 갱신은 구독 행의 금액으로 청구하고 그 플랜의 제공량을 다시 지급한다. */
    @Test
    fun `renewal charges the subscription plan price and grants that plan allowance`() {
        val f = live()
        f.current =
            Subscription(
                f.workspace,
                f.owner,
                "basic",
                200,
                190_000,
                "active",
                f.now.minusSeconds(1),
                PaymentEnvironments.TOSS_LIVE,
            )

        f.service.runDue()

        val renewal =
            f.store.orders.values
                .single()
        assertThat(renewal.kind).isEqualTo("renewal")
        assertThat(renewal.planId).isEqualTo("basic")
        assertThat(renewal.amount).isEqualTo(190_000)

        f.gateway.payment = approved(renewal.id, 190_000, f.now)
        f.service.process(renewal.id)

        assertThat(f.current?.planId).isEqualTo("basic")
        assertThat(f.current?.allowance).isEqualTo(200)
        assertThat(f.current?.monthlyPrice).isEqualTo(190_000)
        assertThat(f.paidAllowance).isEqualByComparingTo("200")
    }

    /**
     * 갱신은 **그 구독 행의 조건**으로 지급한다. 카탈로그의 제공량이 뒤에 바뀌어도 기존 구독자는
     * 자기가 산 조건을 그대로 받아야 한다 — 가격 문서는 Pro 제공량을 30일 운영 뒤 다시 정하기로
     * 했으므로 실제로 일어날 일이다. 금액도 같은 행에서 온다.
     */
    @Test
    fun `renewal grants the allowance stored on the subscription row not the catalog`() {
        val f = live()
        f.current =
            Subscription(
                f.workspace,
                f.owner,
                "basic",
                180,
                190_000,
                "active",
                f.now.minusSeconds(1),
                PaymentEnvironments.TOSS_LIVE,
            )

        f.service.runDue()
        val renewal =
            f.store.orders.values
                .single()
        assertThat(renewal.amount).isEqualTo(190_000)
        f.gateway.payment = approved(renewal.id, 190_000, f.now)
        f.service.process(renewal.id)

        assertThat(f.paidAllowance).isEqualByComparingTo("180")
        assertThat(f.current?.allowance).isEqualTo(180)
        assertThat(f.current?.planId).isEqualTo("basic")
    }

    /** 신규 구매는 카탈로그 값이다 — 옛 조건으로 끝난 구독이 남아 있어도 다시 사면 지금 조건이다. */
    @Test
    fun `buying the same plan again after the period ended grants the catalog allowance`() {
        val f = live()
        f.current =
            Subscription(
                f.workspace,
                f.owner,
                "basic",
                180,
                190_000,
                "expired",
                f.now,
                PaymentEnvironments.TOSS_LIVE,
            )
        val order = basicOrder(f)
        f.gateway.payment = approved(order.id, 190_000, f.now)

        f.service.process(order.id)

        assertThat(f.paidAllowance).isEqualByComparingTo("200")
        assertThat(f.current?.allowance).isEqualTo(200)
    }

    /** 플랜을 바꾸는 길은 하나다 — 갱신을 중단하고 이용 기간이 끝난 뒤 새로 결제한다. */
    @Test
    fun `a canceling subscription with time left blocks buying another plan`() {
        val f = live()
        f.current =
            Subscription(
                f.workspace,
                f.owner,
                "start",
                50,
                99_000,
                "canceling",
                f.now.plusSeconds(86_400),
                PaymentEnvironments.TOSS_LIVE,
            )

        assertThatThrownBy {
            f.service.begin(f.owner, f.workspace, "pro", consentVersion = "pro-monthly-v1")
        }.isInstanceOf(ConflictException::class.java)
            .hasMessage("현재 이용 기간이 끝난 뒤 다른 플랜을 결제할 수 있습니다")
    }

    @Test
    fun `an active subscription cannot be replaced by buying another plan`() {
        val f = live()
        f.current =
            Subscription(
                f.workspace,
                f.owner,
                "start",
                50,
                99_000,
                "active",
                f.now.plusSeconds(86_400),
                PaymentEnvironments.TOSS_LIVE,
            )

        assertThatThrownBy {
            f.service.begin(f.owner, f.workspace, "basic", consentVersion = "basic-monthly-v1")
        }.isInstanceOf(ConflictException::class.java)
            .hasMessage("이미 이용 중인 구독입니다")
    }

    /** `past_due` 는 카드가 아직 연결돼 있어 신규 구매가 아니라 카드 변경으로 풀어야 한다. */
    @Test
    fun `a past due subscription points at card replacement rather than a new purchase`() {
        val f = TossBillingFixture(environment = PaymentEnvironments.TOSS_LIVE, now = ALL_PLANS_IN_FORCE)
        f.store.orders.clear()
        f.current =
            Subscription(
                f.workspace,
                f.owner,
                "start",
                50,
                99_000,
                "past_due",
                f.now.plusSeconds(86_400),
                PaymentEnvironments.TOSS_LIVE,
            )

        assertThatThrownBy {
            f.service.begin(f.owner, f.workspace, "basic", consentVersion = "basic-monthly-v1")
        }.isInstanceOf(ConflictException::class.java)
            .hasMessage("기존 카드가 연결되어 있습니다")
    }

    /** 카드 변경은 이용 중인 그 플랜의 것만 가능하다 — 다른 플랜의 카드 변경은 바꿀 구독이 없다. */
    @Test
    fun `card replacement for another plan has no subscription to replace`() {
        val f = TossBillingFixture(environment = PaymentEnvironments.TOSS_LIVE, now = ALL_PLANS_IN_FORCE)
        f.store.orders.clear()
        f.current =
            Subscription(
                f.workspace,
                f.owner,
                "start",
                50,
                99_000,
                "active",
                f.now.plusSeconds(86_400),
                PaymentEnvironments.TOSS_LIVE,
            )

        assertThatThrownBy {
            f.service.begin(f.owner, f.workspace, "basic", "replace_card")
        }.isInstanceOf(ConflictException::class.java)
            .hasMessage("카드를 변경할 구독이 없습니다")
    }

    /**
     * 구매 전 상태 — 주문도 세션도 없는 실결제 작업 공간.
     *
     * 시계는 세 플랜의 조건이 모두 시행 중인 시각이다. 약관 시행 전에는 그 플랜을 팔 수 없고,
     * 그 관문 자체는 [TossBillingPlanSaleGateTest] 가 잰다 — 여기서는 팔 수 있는 상태의 플랜
     * 선택 규칙만 본다.
     */
    private fun live(): TossBillingFixture =
        TossBillingFixture(environment = PaymentEnvironments.TOSS_LIVE, now = ALL_PLANS_IN_FORCE).also {
            it.store.orders.clear()
            it.store.currentSession = null
        }

    private fun basicOrder(f: TossBillingFixture): BillingOrder = planOrder(f, "basic", 190_000)

    private fun proOrder(f: TossBillingFixture): BillingOrder = planOrder(f, "pro", 599_000)

    private fun planOrder(
        f: TossBillingFixture,
        planId: String,
        amount: Int,
    ): BillingOrder {
        val order = f.order.copy(planId = planId, amount = amount)
        f.store.orders[order.id] = order
        return order
    }

    private fun approved(
        order: UUID,
        amount: Int,
        at: Instant,
    ): TossPayment = TossPayment(Secret("payment"), order, "DONE", amount, amount, Secret("receipt"), at)

    private companion object {
        /** Basic·Pro 의 조건을 정한 `terms-2026-12-11` 의 시행 시각. */
        val ALL_PLANS_IN_FORCE: Instant = Instant.parse("2026-12-11T00:00:00+09:00")
    }
}
