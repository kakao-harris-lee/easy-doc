package kr.easydoc.application.subscription

import kr.easydoc.application.auth.TransactionRunner
import kr.easydoc.application.auth.UserRepository
import kr.easydoc.application.credit.CreditAccountService
import kr.easydoc.core.credit.CreditReason
import kr.easydoc.core.exceptions.ConflictException
import java.time.Clock
import java.time.Instant
import java.time.ZoneId
import java.util.UUID

/** 서버가 허용하는 테스트 결제 플랜. 실제 청구는 test/stub 프로필에서만 가능하다. */
data class SubscriptionPlan(
    val id: String,
    val name: String,
    val allowance: Int,
    val monthlyPrice: Int,
) {
    override fun toString(): String = "SubscriptionPlan(id=$id, allowance=$allowance, monthlyPrice=$monthlyPrice)"
}

data class Subscription(
    val workspaceId: UUID,
    val ownerId: UUID,
    val planId: String,
    val allowance: Int,
    val monthlyPrice: Int,
    val status: String,
    val cycleEndsAt: Instant,
    val provider: String = "stub",
)

data class SubscriptionPayment(
    val id: UUID,
    val workspaceId: UUID,
    val planId: String,
    val amount: Int,
    val status: String,
    val createdAt: Instant,
    val simulatedFailure: Boolean,
    val provider: String = "stub",
    val refundedAmount: Int = 0,
    val approvedAt: Instant? = null,
    val canceledAt: Instant? = null,
)

data class SubscriptionOverview(
    val mockEnabled: Boolean,
    val plans: List<SubscriptionPlan>,
    val subscription: Subscription?,
    val payments: List<SubscriptionPayment>,
    val tossEnabled: Boolean = false,
    val pending: Boolean = false,
    val billingState: String? = null,
    val billingEnvironment: String? = null,
    val purchaseEnabled: Boolean = false,
    val autoChargeEnabled: Boolean = false,
    val currentPeriodStart: Instant? = null,
    val nextBillingAt: Instant? = null,
    val retryAt: Instant? = null,
    val retryCount: Int = 0,
    val firstFailureAt: Instant? = null,
    val manualReview: Boolean = false,
    val cardLastFour: String? = null,
)

interface PaymentGateway {
    /** Stable order id is the idempotency key. No card details are collected by the stub. */
    fun charge(
        orderId: UUID,
        amount: Int,
        fail: Boolean,
    ): Boolean
}

interface SubscriptionStore {
    /** Lock the owned workspace before reading or mutating subscription state; other owners get 404. */
    fun lockOwned(
        ownerId: UUID,
        workspaceId: UUID,
    )

    fun find(workspaceId: UUID): Subscription?

    fun save(subscription: Subscription)

    fun payments(workspaceId: UUID): List<SubscriptionPayment>

    fun payment(
        workspaceId: UUID,
        id: UUID,
    ): SubscriptionPayment?

    fun record(payment: SubscriptionPayment)

    fun due(now: Instant): List<Subscription>
}

@Suppress("LongParameterList")
class SubscriptionService(
    private val store: SubscriptionStore,
    private val credits: CreditAccountService,
    private val transaction: TransactionRunner,
    private val gateway: PaymentGateway,
    private val enabled: Boolean,
    private val clock: Clock,
    private val zone: ZoneId,
    private val users: UserRepository,
    private val toss: TossBillingService? = null,
) {
    fun read(
        ownerId: UUID,
        workspaceId: UUID,
    ): SubscriptionOverview =
        transaction.inTransaction {
            store.lockOwned(ownerId, workspaceId)
            overview(workspaceId)
        }

    fun checkout(
        ownerId: UUID,
        workspaceId: UUID,
        planId: String,
        orderId: UUID,
        fail: Boolean,
    ): SubscriptionOverview =
        transaction.inTransaction {
            store.lockOwned(ownerId, workspaceId)
            requireEnabled()
            val user = users.findById(ownerId)
            requirePaymentEligible(user, PaymentAction.CHECKOUT)
            val plan = SubscriptionPlanCatalog.require(planId)
            val previous = store.payment(workspaceId, orderId)
            if (previous != null) {
                if (previous.planId != planId ||
                    previous.simulatedFailure != fail
                ) {
                    throw ConflictException("같은 주문 번호로 다른 결제를 요청할 수 없습니다")
                }
                return@inTransaction overview(workspaceId)
            }
            val current = store.find(workspaceId)
            if (current?.status in
                listOf("active", "canceling")
            ) {
                throw ConflictException("이용 중인 구독이 있습니다. 종료 후 새 플랜을 선택하세요")
            }
            val now = clock.instant()
            val paid = gateway.charge(orderId, plan.monthlyPrice, fail)
            store.record(
                SubscriptionPayment(
                    orderId,
                    workspaceId,
                    planId,
                    plan.monthlyPrice,
                    if (paid) "paid" else "failed",
                    now,
                    fail,
                ),
            )
            if (paid) {
                val subscription =
                    Subscription(
                        workspaceId,
                        ownerId,
                        planId,
                        plan.allowance,
                        plan.monthlyPrice,
                        "active",
                        nextMonth(now),
                    )
                store.save(subscription)
                applyAllowance(subscription, orderId)
            }
            overview(workspaceId)
        }

    fun cancel(
        ownerId: UUID,
        workspaceId: UUID,
    ): SubscriptionOverview {
        if (toss?.owns(workspaceId) == true) {
            toss.cancel(ownerId, workspaceId)
            return read(ownerId, workspaceId)
        }
        return transaction.inTransaction {
            store.lockOwned(ownerId, workspaceId)
            requireEnabled()
            val current = store.find(workspaceId) ?: throw ConflictException("이용 중인 구독이 없습니다")
            if (current.status == "active") store.save(current.copy(status = "canceling"))
            overview(workspaceId)
        }
    }

    /** Stub-only renewal. Each workspace and allowance change commits atomically with its payment record. */
    fun renewDue() {
        val now = clock.instant()
        store.due(now).filter { it.provider == "stub" }.forEach { candidate ->
            transaction.inTransaction {
                store.lockOwned(candidate.ownerId, candidate.workspaceId)
                val current = store.find(candidate.workspaceId) ?: return@inTransaction
                if (current.cycleEndsAt > now || current.status !in listOf("active", "canceling")) return@inTransaction
                if (current.status == "canceling" || !enabled) {
                    expire(current, "expired")
                } else {
                    val id =
                        UUID.nameUUIDFromBytes(
                            "${current.workspaceId}:${current.cycleEndsAt}".toByteArray(Charsets.UTF_8),
                        )
                    val paid = gateway.charge(id, current.monthlyPrice, false)
                    store.record(
                        SubscriptionPayment(
                            id,
                            current.workspaceId,
                            current.planId,
                            current.monthlyPrice,
                            if (paid) "paid" else "failed",
                            now,
                            false,
                        ),
                    )
                    if (paid) {
                        // No back charging for missed months; open one new monthly period from processing time.
                        val renewed = current.copy(cycleEndsAt = nextMonth(now))
                        store.save(renewed)
                        applyAllowance(renewed, id)
                    } else {
                        expire(current, "past_due")
                    }
                }
            }
        }
    }

    private fun expire(
        current: Subscription,
        status: String,
    ) {
        store.save(current.copy(status = status))
        credits.setAllowance(
            current.workspaceId,
            current.ownerId,
            0,
            current.cycleEndsAt,
            false,
            CreditReason.CYCLE_END,
            "mock subscription ended",
        )
    }

    private fun applyAllowance(
        subscription: Subscription,
        paymentId: UUID,
    ) {
        credits.setPaidAllowance(
            subscription.workspaceId,
            subscription.ownerId,
            subscription.allowance,
            subscription.cycleEndsAt,
            CreditReason.PLAN_MONTHLY,
            "mock subscription",
            paymentId,
        )
    }

    private fun nextMonth(at: Instant): Instant = at.atZone(zone).plusMonths(1).toInstant()

    private fun requireEnabled() {
        if (!enabled) throw ConflictException("테스트 결제가 활성화되어 있지 않습니다")
    }

    private fun overview(workspaceId: UUID) =
        SubscriptionOverview(
            enabled,
            // 지금 이 결제 환경에서 살 수 있는 플랜만 알린다 — 토스 연동이 없는 mock 결제는
            // 약관 시행과 무관하므로 카탈로그 전체다.
            toss?.sellablePlans() ?: SubscriptionPlanCatalog.all(),
            store.find(workspaceId),
            store.payments(workspaceId),
            toss?.enabled == true,
            toss?.pending(workspaceId) == true,
            toss?.state(workspaceId),
            store.find(workspaceId)?.provider ?: toss?.environment,
            toss?.purchaseAllowed(workspaceId) == true,
            toss?.autoChargeEnabled == true,
            store.payments(workspaceId).mapNotNull { it.approvedAt }.maxOrNull(),
            store.find(workspaceId)?.takeIf { it.status == "active" }?.cycleEndsAt,
            toss
                ?.latestOrder(
                    workspaceId,
                )?.takeIf { it.firstFailureAt != null && it.status == "scheduled" }
                ?.nextAttemptAt,
            toss?.latestOrder(workspaceId)?.attempt ?: 0,
            toss?.latestOrder(workspaceId)?.firstFailureAt,
            toss?.latestOrder(workspaceId)?.status == "manual_review" || toss?.state(workspaceId) == "manual_review",
            toss?.cardLastFour(workspaceId),
        )
}
