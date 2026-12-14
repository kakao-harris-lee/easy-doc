package kr.easydoc.application.subscription

import kr.easydoc.application.auth.TransactionRunner
import kr.easydoc.application.credit.CreditAccountRepository
import kr.easydoc.application.credit.CreditAccountService
import kr.easydoc.application.notification.OperatorNotificationEvent
import kr.easydoc.application.notification.OperatorNotifications
import kr.easydoc.application.notification.OperatorPaymentKind
import kr.easydoc.core.credit.CreditReason
import kr.easydoc.core.exceptions.ConflictException
import kr.easydoc.core.exceptions.InvalidInputException
import kr.easydoc.core.exceptions.NotFoundException
import kr.easydoc.core.security.Secret
import org.slf4j.LoggerFactory
import java.time.Clock
import java.time.Duration
import java.time.Instant
import java.time.ZoneId
import java.util.UUID

/**
 * Persisted payment environment is checked before every provider operation.
 * Recovery paths share one workspace lock and transaction boundary.
 */
@Suppress("LongParameterList", "TooManyFunctions", "LargeClass")
class TossBillingService(
    private val store: TossBillingStore,
    private val subscriptions: SubscriptionStore,
    private val accounts: CreditAccountRepository,
    private val credits: CreditAccountService,
    private val transaction: TransactionRunner,
    private val gateway: TossGateway,
    val enabled: Boolean,
    private val clock: Clock,
    private val zone: ZoneId,
    val clientKey: Secret = Secret.EMPTY,
    private val users: kr.easydoc.application.auth.UserRepository,
    private val timing: TossBillingTiming = TossBillingTiming(),
    val environment: String = PaymentEnvironments.TOSS_TEST,
    val purchaseEnabled: Boolean = enabled,
    val autoChargeEnabled: Boolean = enabled,
    val allowedWorkspaces: Set<UUID> = emptySet(),
    private val operatorNotifications: OperatorNotifications,
) {
    private val log = LoggerFactory.getLogger(TossBillingService::class.java)

    /**
     * 실결제는 공개한 약관의 시행 시각([LegalSnapshot.EFFECTIVE_AT]) 전에는 열지 않는다. 그 전의
     * 구매는 동의 기록이 가리킬 약관이 아직 효력이 없는 상태에서 돈을 받는 것이다. 검수
     * allowlist 는 실결제에서 보지 않는다 — 실결제 여부는 설정 하나로만 정한다.
     */
    fun purchaseAllowed(workspace: UUID): Boolean =
        if (environment == PaymentEnvironments.TOSS_LIVE) {
            purchaseEnabled && !clock.instant().isBefore(LegalSnapshot.EFFECTIVE_AT)
        } else {
            purchaseEnabled || workspace in allowedWorkspaces
        }

    /**
     * 지금 이 결제 환경에서 살 수 있는 플랜.
     *
     * 실결제에서는 **그 플랜의 조건을 정한 약관이 시행된 뒤부터** 판다 — Basic·Pro 를
     * `terms-2026-12-11` 보다 먼저 팔면 결제는 승인되는데 그 동의는 보존 쪽에서 스스로 불완전한
     * 증거로 격리된다. 조회·등록·청구가 이 한 함수를 본다.
     *
     * 이 관문이 플래그와 무관하게 막는 것은 Basic·Pro 다. Start 는 2026-11-01 부터 팔 수 있어
     * 여기에 걸리지 않으므로, 구매 플래그는 여전히 새 약관의 시행 시각 뒤에 켠다 — 화면 약관이
     * 12-11 판으로 바뀐 뒤 자정 전에 구매를 열면 Start 구매자가 본 판(12-11)과 증빙에 남는
     * 판(그 시각의 시행 판 11-17)이 갈린다.
     *
     * 테스트 결제·stub 에는 걸지 않는다 — E2E 는 실제 시계로 돌고 거기서 돈이 움직이지 않는다.
     */
    fun sellablePlans(): List<SubscriptionPlan> = SubscriptionPlanCatalog.all().filter { sellable(it.id) }

    private fun sellable(planId: String): Boolean =
        environment != PaymentEnvironments.TOSS_LIVE ||
            PlanConsentVersions.inForceAt(PlanConsentVersions.of(planId), clock.instant())

    fun owns(workspace: UUID): Boolean =
        subscriptions.find(workspace)?.let {
            it.provider in setOf(PaymentEnvironments.TOSS_TEST, PaymentEnvironments.TOSS_LIVE)
        }
            ?: (enabled && store.session(workspace) != null)

    fun cardLastFour(workspace: UUID): String? =
        store.session(workspace)?.let {
            it.cardLastFour
                ?: it.previousCardLastFour
        }

    fun latestOrder(workspace: UUID): BillingOrder? = store.latestOrder(workspace)

    fun pending(workspace: UUID): Boolean = store.pending(workspace) || store.session(workspace)?.state == "issuing"

    fun state(workspace: UUID): String? = store.session(workspace)?.state

    fun begin(
        owner: UUID,
        workspace: UUID,
        planId: String,
        purpose: String = "purchase",
        consentVersion: String? = null,
    ): BillingSession =
        owned(owner, workspace) {
            requireEnabled()
            validateRegistrationRequest(
                purpose,
                consentVersion,
                environment,
                purchaseAllowed(workspace),
                planId,
            )
            val ownerUser = users.findById(owner)
            requirePaymentEligible(ownerUser, PaymentAction.CARD_REGISTRATION)
            // 카탈로그에 없는 id 를 먼저 거절해야 「알 수 없는 구독 플랜입니다」가 그대로 남는다 —
            // 아래 관문은 그런 id 도 「아직 결제할 수 없다」고 답한다.
            plan(planId)
            if (purpose == "purchase" && !sellable(planId)) conflict("이 플랜은 아직 결제할 수 없습니다")
            val blocked =
                if (purpose ==
                    "replace_card"
                ) {
                    store.replacementBlocked(workspace)
                } else {
                    store.pending(workspace)
                }
            if (blocked) conflict("처리 중인 결제가 있습니다. 결과를 먼저 확인하세요")
            if (store.refundRecoveryPending(workspace)) conflict("환불된 이용 기간의 작업이 끝난 뒤 결제하세요")
            val subscription = subscriptions.find(workspace)
            validateRegistrationSubscription(subscription, purpose, planId, environment, clock.instant())
            var previous = store.session(workspace)
            if (previous?.state == "authorizing" && previous.purpose == "replace_card") {
                restoreReplacement(owner, workspace, previous.id)
                previous = store.session(workspace)
            }
            validatePreviousSession(previous, purpose, environment)
            BillingSession(
                workspace,
                UUID.randomUUID(),
                UUID.randomUUID(),
                planId,
                clock.instant().plus(timing.sessionTtl),
                environment = environment,
                purpose = purpose,
                consentVersion = consentVersion ?: previous?.consentVersion,
                consentAt = consentVersion?.let { clock.instant() } ?: previous?.consentAt,
                previousBillingKey = previous?.billingKey,
                previousCustomer = previous?.customer,
                previousCardLastFour = previous?.cardLastFour,
            ).also(store::saveSession)
        }

    @Suppress("CyclomaticComplexMethod") // Session binding and replay checks stay together.
    fun complete(
        owner: UUID,
        workspace: UUID,
        id: UUID,
        customer: UUID,
        auth: Secret,
        fail: Boolean,
    ) {
        val session =
            owned(owner, workspace) {
                requireEnabled()
                val current = store.session(workspace) ?: conflict("카드 등록을 다시 시작하세요")
                val next = validateBillingCallback(current, id, customer, auth, fail, environment, clock.instant())
                if (current.purpose == "replace_card" && current.state == "authorizing" &&
                    !subscriptions.find(workspace).allowsCardReplacement(current.planId, environment)
                ) {
                    conflict("카드를 변경할 구독이 없습니다")
                }
                if (next != current) store.saveSession(next)
                next
            }
        if (session.state == "active") {
            process(session.id)
            return
        }
        if (retryWindowElapsed(session.expiresAt)) {
            conflict("카드 등록 결과를 관리자에게 문의하세요")
        }
        val key =
            try {
                gateway.issueCard(auth, Secret(customer.toString()), id)
            } catch (failure: TossDeclined) {
                restoreReplacement(owner, workspace, id)
                throw failure
            }
        owned(owner, workspace) {
            val current = store.session(workspace) ?: conflict("카드 등록을 다시 시작하세요")
            if (current.id != id || current.state !in listOf("issuing", "active")) conflict("카드 등록 상태가 바뀌었습니다")
            if (current.state == "active") return@owned
            if (current.purpose == "replace_card") {
                replaceSubscriptionCard(current, key)
                return@owned
            }
            store.saveSession(current.withIssuedCard(key, "active"))
            val selected = plan(current.planId)
            val now = clock.instant()
            store.saveOrder(
                BillingOrder(
                    id,
                    workspace,
                    selected.id,
                    selected.monthlyPrice,
                    now,
                    now.atZone(zone).plusMonths(1).toInstant(),
                    simulateFailure = current.simulateFailure,
                    environment = environment,
                ),
            )
        }
        process(id)
    }

    private fun BillingSession.withIssuedCard(
        key: IssuedBillingCard,
        state: String,
    ): BillingSession = copy(billingKey = key.key, cardLastFour = key.lastFour, state = state, authKey = null)

    private fun replaceSubscriptionCard(
        session: BillingSession,
        key: IssuedBillingCard,
    ) {
        val subscription = subscriptions.find(session.workspaceId)
        if (subscription == null || !subscription.allowsCardReplacement(session.planId, session.environment)) {
            // The subscription can close while Toss is issuing the replacement key.
            store.saveSession(session.withIssuedCard(key, "revoking"))
            return
        }

        store.saveSession(session.withIssuedCard(key, "active"))
        if (subscription.status == "past_due") {
            val now = clock.instant()
            store.saveOrder(
                BillingOrder(
                    session.id,
                    session.workspaceId,
                    session.planId,
                    subscription.monthlyPrice,
                    now,
                    now.atZone(zone).plusMonths(1).toInstant(),
                    kind = "renewal",
                    environment = session.environment,
                ),
            )
        } else {
            store.latestOrder(session.workspaceId)?.takeIf { it.status == "scheduled" }?.let {
                store.saveOrder(it.copy(nextAttemptAt = clock.instant()))
            }
        }
    }

    /** Stop future collection while preserving credentials needed to resolve an in-flight result. */
    fun stopRenewal(
        owner: UUID,
        workspace: UUID,
    ) {
        val events =
            owned(owner, workspace) {
                val events =
                    subscriptions.find(workspace)?.let { current ->
                        val events = subscriptionEventsForTransition(current, "canceling")
                        subscriptions.save(current.copy(status = "canceling"))
                        events
                    } ?: emptyList()
                store.stopScheduled(workspace)
                store.session(workspace)?.let {
                    if (it.state == "issuing") conflict("카드 등록 결과를 먼저 확인하세요")
                    store.saveSession(
                        it.copy(state = if (store.replacementBlocked(workspace)) "cancel_requested" else "revoking"),
                    )
                }
                events
            }
        notifyAll(events)
    }

    fun cancel(
        owner: UUID,
        workspace: UUID,
    ) {
        val events =
            owned(owner, workspace) {
                if (store.replacementBlocked(workspace)) conflict("처리 중인 결제 결과를 확인한 후 해지하세요")
                store.stopScheduled(workspace)
                val session = store.session(workspace)
                if (session?.state == "issuing") {
                    conflict("처리 중인 카드 등록 결과를 확인한 후 해지하세요")
                }
                val events =
                    subscriptions.find(workspace)?.let { current ->
                        if (current.status != "active") return@let emptyList()
                        val events = subscriptionEventsForTransition(current, "canceling")
                        subscriptions.save(current.copy(status = "canceling"))
                        events
                    } ?: emptyList()
                store.session(workspace)?.let { store.saveSession(it.copy(state = "revoking", authKey = null)) }
                events
            }
        notifyAll(events)
        revoke(workspace)
    }

    fun receipt(
        owner: UUID,
        workspace: UUID,
        id: UUID,
    ): Secret =
        owned(owner, workspace) {
            val order =
                store.order(id)?.takeIf { it.workspaceId == workspace && it.kind in listOf("charge", "renewal") }
                    ?: throw NotFoundException("결제 내역이 없습니다")
            order.payment?.receipt ?: throw NotFoundException("영수증이 아직 없습니다")
        }

    fun refund(
        owner: UUID,
        workspace: UUID,
        originalId: UUID,
        operation: UUID,
        amount: Int,
    ) {
        prepareRefund(owner, workspace, originalId, operation, amount)
        process(operation)
    }

    fun prepareRefund(
        owner: UUID,
        workspace: UUID,
        originalId: UUID,
        operation: UUID,
        amount: Int,
    ) {
        owned(owner, workspace) {
            val previous = store.order(operation)
            if (previous != null) {
                if (previous.workspaceId != workspace || previous.originalId != originalId ||
                    previous.amount != amount
                ) {
                    conflict("다른 환불 요청에 사용된 주문 번호입니다")
                }
                return@owned
            }
            if (store.pending(workspace)) conflict("처리 중인 결제가 있습니다")
            val original =
                store
                    .order(
                        originalId,
                    )?.takeIf { it.workspaceId == workspace && it.kind in listOf("charge", "renewal") }
                    ?: throw NotFoundException("결제 내역이 없습니다")
            val payment = original.payment ?: conflict("승인된 결제가 없습니다")
            if (amount <= 0 || amount > payment.remainingAmount) throw InvalidInputException("환불 가능 금액을 확인하세요")
            store.saveOrder(
                BillingOrder(
                    operation,
                    workspace,
                    original.planId,
                    amount,
                    clock.instant(),
                    original.cycleEndsAt,
                    "refund",
                    originalId,
                    payment.remainingAmount,
                    environment = original.environment,
                ),
            )
        }
    }

    /** A webhook is only a hint. Amount and status always come from an authenticated Toss GET. */
    fun requestSync(id: UUID) {
        store.requestSync(id)
    }

    /** Operator lookup never creates an external charge or refund. */
    fun recheck(id: UUID) {
        val order = store.order(id) ?: return
        if (order.environment != environment) throw TossUncertain()
        val target = order.originalId ?: order.id
        val payment = gateway.find(target) ?: throw TossUncertain()
        finish(order, payment)
    }

    /** A matching deletion signal blocks future charges, never removes the paid allowance. */
    fun billingDeleted(key: Secret) {
        val session = store.sessionByBillingKey(key, environment) ?: return
        val owner = accounts.ownerOf(session.workspaceId) ?: return
        owned(owner, session.workspaceId) {
            val current = store.session(session.workspaceId) ?: return@owned
            if (current.billingKey == key && current.environment == environment && current.state == "active") {
                store.saveSession(current.copy(state = "needs_card"))
            }
        }
    }

    private fun restoreReplacement(
        owner: UUID,
        workspace: UUID,
        id: UUID,
    ) {
        owned(owner, workspace) {
            val current = store.session(workspace) ?: return@owned
            if (current.id == id && current.previousBillingKey != null &&
                current.state in listOf("authorizing", "issuing")
            ) {
                if (!subscriptions.find(workspace).allowsCardReplacement(current.planId, current.environment)) {
                    store.saveSession(current.copy(state = "revoking", authKey = null))
                    return@owned
                }
                store.saveSession(
                    current.copy(
                        billingKey = current.previousBillingKey,
                        customer = requireNotNull(current.previousCustomer),
                        cardLastFour = current.previousCardLastFour,
                        previousCardLastFour = null,
                        previousBillingKey = null,
                        previousCustomer = null,
                        authKey = null,
                        state = "active",
                        purpose = "purchase",
                    ),
                )
            }
        }
    }

    fun runDue() {
        store.expiredReplacements(clock.instant()).forEach { workspace ->
            val owner = accounts.ownerOf(workspace) ?: return@forEach
            val session = store.session(workspace) ?: return@forEach
            restoreReplacement(owner, workspace, session.id)
        }
        if (enabled) recoverAuthorizations()
        subscriptions.due(clock.instant()).filter { it.provider == environment }.forEach { candidate ->
            val events =
                owned(candidate.ownerId, candidate.workspaceId) {
                    val current = subscriptions.find(candidate.workspaceId) ?: return@owned emptyList()
                    if (current.cycleEndsAt > clock.instant() || store.pending(current.workspaceId)) {
                        return@owned emptyList()
                    }
                    if (current.status == "canceling") return@owned expire(current, "expired")
                    if (current.status != "active" || !enabled || !autoChargeEnabled) return@owned emptyList()
                    val id = UUID.nameUUIDFromBytes("toss:${current.workspaceId}:${current.cycleEndsAt}".toByteArray())
                    if (store.order(id) == null) {
                        val now = clock.instant()
                        store.saveOrder(
                            BillingOrder(
                                id,
                                current.workspaceId,
                                current.planId,
                                current.monthlyPrice,
                                now,
                                now.atZone(zone).plusMonths(1).toInstant(),
                                environment = environment,
                                kind = "renewal",
                            ),
                        )
                    }
                    emptyList()
                }
            notifyAll(events)
        }
        store.candidates(clock.instant()).forEach(::process)
        store.cleanupCandidates().forEach(::revoke)
    }

    private fun recoverAuthorizations() {
        val retryCutoff = clock.instant().minus(timing.retryWindow)
        store.authorizationCandidates(retryCutoff).forEach { workspace ->
            val session = store.session(workspace) ?: return@forEach
            val auth = session.authKey ?: return@forEach
            val owner = accounts.ownerOf(workspace) ?: return@forEach
            if (retryWindowElapsed(session.expiresAt)) {
                owned(owner, workspace) {
                    val current = store.session(workspace) ?: return@owned
                    if (current.id == session.id && current.state == "issuing") {
                        store.saveSession(current.copy(state = "manual_review"))
                    }
                }
                return@forEach
            }
            try {
                complete(owner, workspace, session.id, session.customer, auth, session.simulateFailure)
            } catch (
                _: TossUncertain,
            ) {
                // The same session and idempotency key are retried.
            } catch (_: TossDeclined) {
                rejectAuthorization(owner, workspace, session.id)
            }
        }
    }

    private fun rejectAuthorization(
        owner: UUID,
        workspace: UUID,
        id: UUID,
    ) {
        owned(owner, workspace) {
            val current = store.session(workspace) ?: return@owned
            if (current.id == id && current.state == "issuing") {
                if (current.previousBillingKey != null) {
                    restoreReplacement(owner, workspace, current.id)
                } else {
                    store.saveSession(current.copy(state = "revoking", authKey = null))
                }
            }
        }
    }

    private fun waitForCard(
        existing: BillingOrder,
        owner: UUID,
    ): Boolean {
        if (existing.status != "scheduled" || store.session(existing.workspaceId)?.state != "needs_card") return false
        val events =
            owned(owner, existing.workspaceId) {
                val current = store.order(existing.id) ?: return@owned emptyList()
                if (store.session(existing.workspaceId)?.state != "needs_card" || current.status != "scheduled") {
                    return@owned emptyList()
                }
                val first = current.firstFailureAt ?: current.createdAt
                val suspendAt = first.plus(SUSPENSION_DELAY)
                if (clock.instant() >= suspendAt) {
                    val events =
                        subscriptions
                            .find(existing.workspaceId)
                            ?.let { expire(it, "past_due") }
                            .orEmpty()
                            .toMutableList()
                    failedOrderEvent(owner, current)?.let(events::add)
                    store.saveOrder(current.copy(status = "failed"))
                    events
                } else {
                    store.release(current.id, suspendAt)
                    emptyList()
                }
            }
        notifyAll(events)
        return true
    }

    private fun deferClaimedOrder(order: BillingOrder): Boolean {
        val next =
            when {
                order.environment != environment -> clock.instant().plus(timing.retryInterval)

                order.status in listOf("pending", "scheduled", "suspend_pending") &&
                    order.nextAttemptAt > clock.instant() -> order.nextAttemptAt

                else -> null
            }
        if (next != null) transaction.inTransaction { store.release(order.id, next) }
        return next != null
    }

    @Suppress("ReturnCount") // Guard exits release claimed work or stop unsafe external effects.
    fun process(id: UUID) {
        val existing = store.order(id) ?: return
        val owner = accounts.ownerOf(existing.workspaceId) ?: return
        if (waitForCard(existing, owner)) return
        val order = owned(owner, existing.workspaceId) { store.claim(id, clock.instant()) } ?: return
        if (deferClaimedOrder(order)) return
        // 알림은 결제 예외 처리와 섞이지 않도록 try 밖에서 한 번만 보낸다.
        var suspended = emptyList<OperatorNotificationEvent.Payment>()
        try {
            if (order.status == "suspend_pending") {
                suspended =
                    owned(owner, order.workspaceId) {
                        val current = store.order(order.id) ?: return@owned emptyList()
                        if (current.status != "suspend_pending") return@owned emptyList()
                        val events = subscriptions.find(order.workspaceId)?.let { expire(it, "past_due") }.orEmpty()
                        store.saveOrder(current.copy(status = "failed"))
                        events
                    }
            } else {
                val payment = if (order.kind == "refund") refundResult(order) else chargeResult(order)
                finish(order, payment)
            }
        } catch (failure: TossDeclined) {
            failed(order, failure.requiresCard)
        } catch (_: TossUncertain) {
            handleUncertain(owner, order)
        }
        notifyAll(suspended)
    }

    private fun handleUncertain(
        owner: UUID,
        order: BillingOrder,
    ) {
        // Serialize meaningful revision stamps with every other workspace billing writer.
        // Re-read after the provider call so a late uncertain result cannot overwrite a settled order.
        val events =
            owned(owner, order.workspaceId) {
                val current = store.order(order.id) ?: return@owned emptyList()
                if (current.status in listOf("paid", "failed", "canceled")) return@owned emptyList()
                if (retryWindowElapsed(current.createdAt) && current.status in FAILURE_SOURCE_STATUSES) {
                    val saved = current.copy(status = "manual_review")
                    store.saveOrder(saved)
                    listOf(paymentEvent(owner, saved, OperatorPaymentKind.PAYMENT_MANUAL_REVIEW))
                } else {
                    store.release(order.id, clock.instant().plus(timing.retryInterval))
                    emptyList()
                }
            }
        notifyAll(events)
    }

    /**
     * 이 주문을 외부에 청구해도 되는가.
     *
     * 등록은 됐는데 청구 시점에 아직 팔 수 없는 플랜이면 청구하지 않는다 — 거짓이면 불확실 결과로
     * 돌려 기존의 보류·재시도 흐름을 탄다. 갱신은 이미 팔린 구독의 뒤처리라 [sellablePlans] 관문에
     * 걸지 않고 자동 청구 플래그만 본다.
     */
    private fun chargeAllowed(order: BillingOrder): Boolean =
        enabled && !store.refundRecoveryPending(order.workspaceId) &&
            when (order.kind) {
                "renewal" -> autoChargeEnabled && !renewalStopped(order.workspaceId)
                "charge" -> purchaseAllowed(order.workspaceId) && sellable(order.planId)
                else -> false
            }

    private fun renewalStopped(workspace: UUID): Boolean =
        subscriptions.find(workspace)?.status in listOf("canceling", "expired")

    @Suppress("ThrowsCount") // Missing durable credentials must stop an external charge.
    private fun chargeResult(order: BillingOrder): TossPayment {
        gateway.find(order.id)?.let { return it }
        if (order.status !in listOf("pending", "processing", "scheduled") ||
            retryWindowElapsed(order.createdAt)
        ) {
            throw TossUncertain()
        }
        if (!chargeAllowed(order)) throw TossUncertain()
        val session = store.session(order.workspaceId) ?: throw TossUncertain()
        if (session.environment != order.environment) throw TossUncertain()
        if (session.state in listOf("needs_card", "revoked", "revoking", "cancel_requested")) throw TossUncertain()
        val replacing = session.purpose == "replace_card" && session.state != "active"
        if (replacing) throw TossUncertain()
        val key = session.billingKey ?: throw TossUncertain()
        val customer = session.customer
        return gateway.charge(
            key,
            Secret(customer.toString()),
            order.id,
            order.amount,
            order.planId,
            order.simulateFailure,
        )
    }

    @Suppress("ThrowsCount") // Each reconciliation mismatch stops an external refund.
    private fun refundResult(order: BillingOrder): TossPayment {
        val original = store.order(requireNotNull(order.originalId)) ?: throw TossUncertain()
        val payment = gateway.find(original.id) ?: throw TossUncertain()
        validate(original, payment)
        val remaining = order.previousRemaining - order.amount
        if (payment.remainingAmount == remaining) return payment
        if (payment.remainingAmount != order.previousRemaining || !refundRequestAllowed(order)) {
            throw TossUncertain()
        }
        return gateway.refund(payment.key, order.amount, order.id, expectedRemaining = payment.remainingAmount)
    }

    private fun refundRequestAllowed(order: BillingOrder): Boolean =
        !retryWindowElapsed(order.createdAt) &&
            order.status in FAILURE_SOURCE_STATUSES &&
            store.refundAuthorized(order.id)

    private fun paymentEvent(
        owner: UUID,
        order: BillingOrder,
        kind: OperatorPaymentKind,
    ): OperatorNotificationEvent.Payment =
        OperatorNotificationEvent.Payment(
            userId = owner,
            occurredAt = clock.instant(),
            kind = kind,
            workspaceId = order.workspaceId,
            orderId = order.id,
            planId = order.planId,
            amountKrw = order.amount,
            environment = order.environment,
        )

    private fun notifyAll(events: List<OperatorNotificationEvent.Payment>) {
        events.forEach(operatorNotifications::notify)
    }

    // `waitForCard` 는 `scheduled` 주문만 이 함수로 넘기는데 환불 주문은 그 상태가 되지 않는다
    // (`scheduled` 전이는 renewal 재시도에만 있다). 환불 실패는 `failed` 경로에서만 알린다.
    private fun failedOrderEvent(
        owner: UUID,
        current: BillingOrder,
    ): OperatorNotificationEvent.Payment? =
        current.takeIf { it.status in FAILURE_SOURCE_STATUSES }?.let { failed ->
            when (failed.kind) {
                "charge" -> paymentEvent(owner, failed, OperatorPaymentKind.PAYMENT_FAILED)
                "renewal" -> paymentEvent(owner, failed, OperatorPaymentKind.RENEWAL_FAILED)
                "refund" -> paymentEvent(owner, failed, OperatorPaymentKind.REFUND_FAILED)
                else -> null
            }
        }

    private fun approvedKind(order: BillingOrder): OperatorPaymentKind =
        when (order.kind) {
            "charge" -> OperatorPaymentKind.PAYMENT_APPROVED
            "renewal" -> OperatorPaymentKind.RENEWAL_APPROVED
            else -> throw IllegalArgumentException("unsupported approval kind")
        }

    private fun originalForFinish(
        order: BillingOrder,
        payment: TossPayment,
    ): BillingOrder {
        val original =
            if (order.kind == "refund") {
                store.order(requireNotNull(order.originalId)) ?: throw TossUncertain()
            } else {
                order
            }
        validate(original, payment)
        if (order.kind == "refund" && payment.remainingAmount != order.previousRemaining - order.amount) {
            throw TossUncertain()
        }
        return original
    }

    @Suppress("ThrowsCount") // Ownership and persisted state are rechecked under the lock.
    private fun finish(
        order: BillingOrder,
        payment: TossPayment,
    ) {
        val original = originalForFinish(order, payment)
        val owner = accounts.ownerOf(order.workspaceId) ?: throw TossUncertain()
        val events =
            owned(owner, order.workspaceId) {
                val events = mutableListOf<OperatorNotificationEvent.Payment>()
                val latestOriginal = store.order(original.id) ?: throw TossUncertain()
                val effective =
                    latestOriginal.payment?.takeIf { it.remainingAmount < payment.remainingAmount } ?: payment
                val endsAt = (effective.approvedAt ?: clock.instant()).atZone(zone).plusMonths(1).toInstant()
                val savedOriginal =
                    latestOriginal.copy(
                        status = "paid",
                        payment = effective,
                        cycleEndsAt = endsAt,
                        nextAttemptAt = clock.instant().plus(Duration.ofDays(1)),
                    )

                if (order.kind in listOf("charge", "renewal") &&
                    latestOriginal.status in UNSETTLED_ORDER_STATUSES && payment.status == "DONE"
                ) {
                    if (store.refundRecoveryPending(order.workspaceId)) {
                        return@owned deferApproval(latestOriginal, payment, owner)
                    }
                    grantApprovedPeriod(original, payment, owner)
                    events += paymentEvent(owner, savedOriginal, approvedKind(savedOriginal))
                }

                store.saveOrder(savedOriginal)
                store.savePayment(original, effective)
                store.session(order.workspaceId)?.takeIf { it.state == "cancel_requested" }?.let {
                    store.saveSession(it.copy(state = "revoking", authKey = null))
                }

                if (order.kind == "refund") {
                    val latestOperation = store.order(order.id) ?: throw TossUncertain()
                    val savedOperation = latestOperation.copy(status = "paid", payment = payment)
                    store.saveOrder(savedOperation)
                    if (latestOperation.status in UNSETTLED_ORDER_STATUSES) {
                        events += paymentEvent(owner, savedOperation, OperatorPaymentKind.REFUND_APPROVED)
                    }
                }
                events
            }
        notifyAll(events)
    }

    private fun deferApproval(
        order: BillingOrder,
        payment: TossPayment,
        owner: UUID,
    ): List<OperatorNotificationEvent.Payment> {
        // The approval is recorded on the order without overwriting credits held by earlier work.
        val review = order.copy(status = "manual_review", payment = payment)
        store.saveOrder(review)
        return if (order.status == "manual_review") {
            emptyList()
        } else {
            listOf(paymentEvent(owner, review, OperatorPaymentKind.PAYMENT_MANUAL_REVIEW))
        }
    }

    private fun grantApprovedPeriod(
        original: BillingOrder,
        payment: TossPayment,
        owner: UUID,
    ) {
        val selected = plan(original.planId)
        val existing = subscriptions.find(original.workspaceId)
        // 갱신은 **그 구독 행의 제공량**으로 지급한다 — 카탈로그 값이 뒤에 바뀌어도 기존 구독자는
        // 자기가 산 조건을 그대로 받는다. 금액도 같은 행에서 온 주문 금액이다. 신규 구매는 지금
        // 카탈로그의 값이며, 행이 없거나 플랜이 다르면 비교할 조건이 없으므로 카탈로그로 떨어진다.
        val granted =
            if (original.kind == "renewal" && existing?.planId == selected.id) {
                existing.allowance
            } else {
                selected.allowance
            }
        val subscription =
            Subscription(
                original.workspaceId,
                owner,
                selected.id,
                granted,
                original.amount,
                if (existing?.status == "canceling" ||
                    store.session(original.workspaceId)?.state == "cancel_requested"
                ) {
                    "canceling"
                } else {
                    "active"
                },
                (payment.approvedAt ?: clock.instant()).atZone(zone).plusMonths(1).toInstant(),
                original.environment,
            )
        subscriptions.save(subscription)
        credits.setPaidAllowance(
            subscription.workspaceId,
            owner,
            subscription.allowance,
            subscription.cycleEndsAt,
            CreditReason.PLAN_MONTHLY,
            "Toss subscription",
            original.id,
        )
    }

    private fun failed(
        order: BillingOrder,
        requiresCard: Boolean,
    ) {
        val owner = accounts.ownerOf(order.workspaceId) ?: return
        val events =
            owned(owner, order.workspaceId) {
                val current = store.order(order.id) ?: return@owned emptyList()
                if (current.status !in FAILURE_SOURCE_STATUSES) return@owned emptyList()
                val event = failedOrderEvent(owner, current)
                store.saveOrder(current.copy(status = "failed"))
                if (order.kind in listOf("charge", "renewal")) {
                    val stoppedRenewal = order.kind == "renewal" && renewalStopped(order.workspaceId)
                    if (requiresCard && !stoppedRenewal) {
                        store.session(order.workspaceId)?.let {
                            store.saveSession(it.copy(state = "needs_card"))
                        }
                    }
                    subscriptions.record(
                        SubscriptionPayment(
                            order.id,
                            order.workspaceId,
                            order.planId,
                            order.amount,
                            "failed",
                            order.createdAt,
                            order.simulateFailure,
                            order.environment,
                        ),
                    )
                    if (order.kind == "charge") {
                        store.session(order.workspaceId)?.let {
                            store.saveSession(it.copy(state = "revoking", authKey = null))
                        }
                        return@owned listOfNotNull(event)
                    }
                    if (stoppedRenewal) {
                        store.session(order.workspaceId)?.takeIf { it.state == "cancel_requested" }?.let {
                            store.saveSession(it.copy(state = "revoking", authKey = null))
                        }
                    } else {
                        scheduleRenewalFailure(order)
                    }
                }
                listOfNotNull(event)
            }
        notifyAll(events)
    }

    private fun scheduleRenewalFailure(order: BillingOrder) {
        val first = order.firstFailureAt ?: clock.instant()
        if (order.attempt < RETRY_DELAYS.size) {
            val next = first.plus(RETRY_DELAYS[order.attempt])
            store.saveOrder(
                order.copy(
                    id = UUID.nameUUIDFromBytes("${order.cycleId}:${order.attempt + 1}".toByteArray()),
                    status = "scheduled",
                    payment = null,
                    attempt = order.attempt + 1,
                    firstFailureAt = first,
                    createdAt = clock.instant(),
                    nextAttemptAt = next,
                ),
            )
        } else {
            store.saveOrder(
                order.copy(
                    status = "suspend_pending",
                    firstFailureAt = first,
                    nextAttemptAt = first.plus(SUSPENSION_DELAY),
                ),
            )
        }
    }

    fun retryCardDeletion(workspace: UUID) = revoke(workspace)

    @Suppress("ReturnCount") // Environment and durable cleanup-state guards prevent deleting an unrelated key.
    private fun revoke(workspace: UUID) {
        val session = store.session(workspace) ?: return
        if (session.environment != environment) return
        val previous = session.previousBillingKey
        if (session.state != "revoking" &&
            !(session.state in listOf("active", "needs_card") && previous != null)
        ) {
            return
        }
        try {
            if (session.state == "revoking") session.billingKey?.let(gateway::revoke)
            previous?.let(gateway::revoke)
            val owner = accounts.ownerOf(workspace) ?: return
            owned(owner, workspace) {
                val current = store.session(workspace) ?: return@owned
                if (current.id == session.id && current.state == session.state) {
                    store.saveSession(
                        if (current.state == "revoking") {
                            current.copy(
                                state = "revoked",
                                cardLastFour = null,
                                previousCardLastFour = null,
                                billingKey = null,
                                authKey = null,
                                previousBillingKey = null,
                                previousCustomer = null,
                            )
                        } else {
                            current.copy(
                                previousBillingKey = null,
                                previousCustomer = null,
                                previousCardLastFour = null,
                            )
                        },
                    )
                }
            }
        } catch (_: TossUncertain) {
            // The durable revocation is retried by the worker.
        } catch (_: TossDeclined) {
            // Keep the credential until deletion is confirmed.
        }
    }

    @Suppress("ThrowsCount") // Each mismatch rejects an untrusted provider result independently.
    private fun validate(
        order: BillingOrder,
        payment: TossPayment,
    ) {
        if (order.environment == PaymentEnvironments.TOSS_LIVE && payment.approvedAt == null) throw TossUncertain()
        if (payment.orderId != order.id || payment.amount != order.amount ||
            payment.remainingAmount !in 0..order.amount
        ) {
            throw TossUncertain()
        }
        val expectedStatus =
            when (payment.remainingAmount) {
                order.amount -> "DONE"
                0 -> "CANCELED"
                else -> "PARTIAL_CANCELED"
            }
        if (payment.key.reveal().isBlank() || payment.status != expectedStatus) throw TossUncertain()
    }

    @Suppress("ReturnCount") // Unsupported and unchanged transitions are notification no-ops.
    internal fun subscriptionEventsForTransition(
        subscription: Subscription,
        newStatus: String,
    ): List<OperatorNotificationEvent.Payment> {
        if (subscription.status == newStatus) return emptyList()
        val kind =
            when (newStatus) {
                "canceling" -> OperatorPaymentKind.SUBSCRIPTION_CANCELING
                "expired" -> OperatorPaymentKind.SUBSCRIPTION_EXPIRED
                "past_due" -> OperatorPaymentKind.SUBSCRIPTION_PAST_DUE
                "suspended" -> OperatorPaymentKind.SUBSCRIPTION_SUSPENDED
                else -> return emptyList()
            }
        val latest = store.latestOrder(subscription.workspaceId)
        if (latest == null) {
            log.warn(
                "구독 운영 알림의 기준 주문이 없어 알림을 생략한다: eventType={} userId={}",
                kind.wireValue,
                subscription.ownerId,
            )
            return emptyList()
        }
        val event =
            paymentEvent(subscription.ownerId, latest, kind).copy(
                planId = subscription.planId,
                amountKrw = subscription.monthlyPrice,
                environment = subscription.provider,
            )
        return listOf(event)
    }

    private fun expire(
        subscription: Subscription,
        status: String,
    ): List<OperatorNotificationEvent.Payment> {
        val events = subscriptionEventsForTransition(subscription, status)
        subscriptions.save(subscription.copy(status = status))
        credits.setAllowance(
            subscription.workspaceId,
            subscription.ownerId,
            0,
            subscription.cycleEndsAt,
            false,
            CreditReason.CYCLE_END,
            "Toss subscription ended",
        )
        return events
    }

    private fun <T> owned(
        owner: UUID,
        workspace: UUID,
        block: () -> T,
    ): T =
        transaction.inTransaction {
            subscriptions.lockOwned(owner, workspace)
            block()
        }

    private fun requireEnabled() {
        if (!enabled) conflict("토스 결제가 활성화되어 있지 않습니다")
    }

    private fun plan(id: String): SubscriptionPlan = SubscriptionPlanCatalog.require(id)

    private fun retryWindowElapsed(start: Instant): Boolean =
        Duration.between(start, clock.instant()) >= timing.retryWindow

    private companion object {
        const val SUSPENSION_DAYS = 14L
        const val SECOND_RETRY_DAYS = 3L
        const val THIRD_RETRY_DAYS = 7L
        val UNSETTLED_ORDER_STATUSES = setOf("pending", "processing", "scheduled", "manual_review")
        val FAILURE_SOURCE_STATUSES = setOf("pending", "processing", "scheduled")
        val SUSPENSION_DELAY: Duration = Duration.ofDays(SUSPENSION_DAYS)
        val RETRY_DELAYS: List<Duration> =
            listOf(Duration.ofHours(1), Duration.ofDays(SECOND_RETRY_DAYS), Duration.ofDays(THIRD_RETRY_DAYS))
    }

    private fun conflict(message: String): Nothing = throw ConflictException(message)
}
