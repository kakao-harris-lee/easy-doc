package kr.easydoc.application.subscription

import kr.easydoc.application.auth.TransactionRunner
import kr.easydoc.application.auth.UserRepository
import kr.easydoc.application.credit.CreditAccountService
import kr.easydoc.application.credit.NoopCreditAccountRepository
import kr.easydoc.core.credit.CreditReason
import kr.easydoc.core.exceptions.ConflictException
import kr.easydoc.core.exceptions.EmailNotVerifiedException
import kr.easydoc.core.exceptions.InvalidInputException
import kr.easydoc.core.exceptions.PhoneNotVerifiedException
import kr.easydoc.core.user.PasswordHash
import kr.easydoc.core.user.StoredUser
import kr.easydoc.core.user.User
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.Test
import java.math.BigDecimal
import java.time.Clock
import java.time.Instant
import java.time.ZoneId
import java.time.ZoneOffset
import java.util.UUID

class SubscriptionServiceTest {
    private val workspace = UUID.randomUUID()
    private val owner = UUID.randomUUID()
    private val now = Instant.parse("2026-01-31T03:00:00Z")
    private val store = MemoryStore()
    private var grants = 0

    /** 마지막으로 지급된 유료 제공량. 플랜별 제공량이 실제로 지급되는지 재려면 횟수만으로는 부족하다. */
    private var paidAllowance: BigDecimal? = null

    /** 게이트웨이에 실제로 청구된 금액. 플랜별 가격으로 청구하는지 재려면 금액을 봐야 한다. */
    private val charged = mutableListOf<Int>()
    private val credits =
        CreditAccountService(
            object : kr.easydoc.application.credit.CreditAccountRepository by NoopCreditAccountRepository {
                override fun setPaidAllowance(
                    workspaceId: UUID,
                    ownerUserId: UUID,
                    allowance: BigDecimal,
                    cycleEndsAt: Instant,
                    reason: CreditReason,
                    note: String?,
                    paymentId: UUID,
                ): BigDecimal {
                    grants++
                    paidAllowance = allowance
                    return allowance
                }

                override fun setAllowance(
                    workspaceId: UUID,
                    ownerUserId: UUID,
                    allowance: BigDecimal,
                    cycleEndsAt: Instant,
                    renews: Boolean,
                    reason: CreditReason,
                    note: String?,
                    actorUserId: UUID?,
                ): BigDecimal {
                    grants++
                    assertThat(renews).isFalse()
                    return allowance
                }
            },
            false,
        )
    private val transaction =
        object : TransactionRunner {
            override fun <T> inTransaction(block: () -> T): T = block()
        }

    private fun service(
        at: Instant = now,
        decline: Boolean = false,
        enabled: Boolean = true,
        emailVerified: Boolean = true,
        phoneVerified: Boolean = true,
    ) = SubscriptionService(
        store,
        credits,
        transaction,
        object : PaymentGateway {
            override fun charge(
                orderId: UUID,
                amount: Int,
                fail: Boolean,
            ): Boolean {
                charged += amount
                return !fail && !decline
            }
        },
        enabled,
        Clock.fixed(at, ZoneOffset.UTC),
        ZoneId.of("Asia/Seoul"),
        EligibleUserRepository(owner, emailVerified, phoneVerified),
    )

    @Test
    fun `결제는 이메일과 휴대폰 인증을 모두 요구한다`() {
        assertThatThrownBy {
            service(emailVerified = false).checkout(owner, workspace, "start", UUID.randomUUID(), false)
        }.isInstanceOf(EmailNotVerifiedException::class.java)
        assertThatThrownBy {
            service(phoneVerified = false).checkout(owner, workspace, "start", UUID.randomUUID(), false)
        }.isInstanceOf(PhoneNotVerifiedException::class.java)
        assertThat(store.payments).isEmpty()
    }

    @Test
    fun `successful checkout applies one allowance and retry does not replenish it`() {
        val id = UUID.randomUUID()
        val result = service().checkout(owner, workspace, "start", id, false)
        assertThat(result.plans).contains(SubscriptionPlan("start", "Start", 50, 99_000))
        assertThat(result.subscription?.cycleEndsAt).isEqualTo(Instant.parse("2026-02-28T03:00:00Z"))
        service().checkout(owner, workspace, "start", id, false)
        assertThat(grants).isEqualTo(1)
        assertThat(store.payments).hasSize(1)
        assertThatThrownBy {
            service().checkout(owner, workspace, "start", id, true)
        }.isInstanceOf(ConflictException::class.java)
    }

    @Test
    fun `decline records failure without subscription or allowance`() {
        val result = service().checkout(owner, workspace, "start", UUID.randomUUID(), true)
        assertThat(result.subscription).isNull()
        assertThat(result.payments.single().status).isEqualTo("failed")
        assertThat(grants).isZero()
    }

    @Test
    fun `the three sold plans are available for test checkout and unknown ids are rejected`() {
        assertThat(service().read(owner, workspace).plans)
            .containsExactly(
                SubscriptionPlan("start", "Start", 50, 99_000),
                SubscriptionPlan("basic", "Basic", 200, 190_000),
                SubscriptionPlan("pro", "Pro", 1_000, 599_000),
            )
        assertThatThrownBy {
            service().checkout(owner, workspace, "enterprise", UUID.randomUUID(), false)
        }.isInstanceOf(InvalidInputException::class.java)
    }

    /** 첫 결제 금액과 지급 크레딧은 고른 플랜의 값이다 — Start 가 아닌 플랜도 그 플랜의 값으로 청구한다. */
    @Test
    fun `checkout charges the selected plan price and grants its allowance`() {
        val basic = service().checkout(owner, workspace, "basic", UUID.randomUUID(), false)

        assertThat(charged).containsExactly(190_000)
        assertThat(basic.payments.single().amount).isEqualTo(190_000)
        assertThat(basic.payments.single().planId).isEqualTo("basic")
        assertThat(store.current?.planId).isEqualTo("basic")
        assertThat(store.current?.allowance).isEqualTo(200)
        assertThat(store.current?.monthlyPrice).isEqualTo(190_000)
        assertThat(paidAllowance).isEqualByComparingTo("200")
    }

    /** 만료된 Start 구독의 작업 공간이 Basic 을 사면 구독 행이 Basic 값으로 바뀐다. */
    @Test
    fun `an expired Start workspace buying Basic rewrites the subscription row with Basic values`() {
        service().checkout(owner, workspace, "start", UUID.randomUUID(), false)
        store.current = store.current?.copy(status = "expired")

        service().checkout(owner, workspace, "basic", UUID.randomUUID(), false)

        assertThat(store.current?.planId).isEqualTo("basic")
        assertThat(store.current?.allowance).isEqualTo(200)
        assertThat(store.current?.monthlyPrice).isEqualTo(190_000)
        assertThat(store.current?.status).isEqualTo("active")
        assertThat(paidAllowance).isEqualByComparingTo("200")
    }

    /** 갱신은 그 구독 행의 금액으로 청구하고 그 플랜의 제공량을 다시 지급한다. */
    @Test
    fun `renewal charges the subscription plan price and regrants its allowance`() {
        service().checkout(owner, workspace, "basic", UUID.randomUUID(), false)
        charged.clear()

        service(now.plusSeconds(40L * 86400)).renewDue()

        assertThat(charged).containsExactly(190_000)
        assertThat(store.payments.last().amount).isEqualTo(190_000)
        assertThat(store.payments.last().planId).isEqualTo("basic")
        assertThat(store.current?.status).isEqualTo("active")
        assertThat(paidAllowance).isEqualByComparingTo("200")
    }

    @Test
    fun `active subscription cannot be bought again with a new order`() {
        service().checkout(owner, workspace, "start", UUID.randomUUID(), false)
        assertThatThrownBy {
            service().checkout(owner, workspace, "start", UUID.randomUUID(), false)
        }.isInstanceOf(ConflictException::class.java)
        assertThat(grants).isEqualTo(1)
    }

    @Test
    fun `cancellation preserves paid period and ends without renewal charge`() {
        service().checkout(owner, workspace, "start", UUID.randomUUID(), false)
        service().cancel(owner, workspace)
        assertThat(store.current?.status).isEqualTo("canceling")
        assertThat(grants).isEqualTo(1)
        service(now.plusSeconds(40L * 86400)).renewDue()
        assertThat(store.current?.status).isEqualTo("expired")
        assertThat(store.payments).hasSize(1)
        assertThat(grants).isEqualTo(2)
    }

    @Test
    fun `renewal charges once and replaces allowance even after missed months`() {
        service().checkout(owner, workspace, "start", UUID.randomUUID(), false)
        val later = service(Instant.parse("2026-05-02T03:00:00Z"))
        later.renewDue()
        later.renewDue()
        assertThat(grants).isEqualTo(2)
        assertThat(store.payments).hasSize(2)
        assertThat(store.current?.cycleEndsAt).isAfter(Instant.parse("2026-05-02T03:00:00Z"))
    }

    @Test
    fun `failed renewal closes allowance and is not repeatedly charged`() {
        service().checkout(owner, workspace, "start", UUID.randomUUID(), false)
        val later = service(now.plusSeconds(40L * 86400), decline = true)
        later.renewDue()
        later.renewDue()
        assertThat(store.current?.status).isEqualTo("past_due")
        assertThat(store.payments).hasSize(2)
        assertThat(store.payments.last().status).isEqualTo("failed")
        assertThat(grants).isEqualTo(2)
    }

    @Test
    fun `disabling mock ends existing cycles without charging or freezing allowance`() {
        service().checkout(owner, workspace, "start", UUID.randomUUID(), false)
        service(now.plusSeconds(40L * 86400), enabled = false).renewDue()
        assertThat(store.current?.status).isEqualTo("expired")
        assertThat(store.payments).hasSize(1)
        assertThat(grants).isEqualTo(2)
    }

    private inner class MemoryStore : SubscriptionStore {
        var current: Subscription? = null
        val payments = mutableListOf<SubscriptionPayment>()

        override fun lockOwned(
            ownerId: UUID,
            workspaceId: UUID,
        ) = Unit

        override fun find(workspaceId: UUID) = current

        override fun save(subscription: Subscription) {
            current = subscription
        }

        override fun payments(workspaceId: UUID) = payments.toList().reversed()

        override fun payment(
            workspaceId: UUID,
            id: UUID,
        ) = payments.find { it.id == id }

        override fun record(payment: SubscriptionPayment) {
            payments.add(payment)
        }

        override fun due(now: Instant) =
            current?.takeIf { it.status in listOf("active", "canceling") && it.cycleEndsAt <= now }?.let { listOf(it) }
                ?: emptyList()
    }
}

private class EligibleUserRepository(
    private val owner: UUID,
    emailVerified: Boolean,
    phoneVerified: Boolean,
) : UserRepository {
    private val user =
        User(
            id = owner,
            email = "owner@example.test",
            createdAt = Instant.EPOCH,
            emailVerifiedAt = Instant.EPOCH.takeIf { emailVerified },
            hasPassword = true,
            phoneVerifiedAt = Instant.EPOCH.takeIf { phoneVerified },
        )

    override fun findById(id: UUID): User? = user.takeIf { id == owner }

    override fun findByEmail(email: String): StoredUser? = error("not used")

    override fun exists(id: UUID): Boolean = error("not used")

    override fun lockForUpdate(id: UUID): User? = error("not used")

    override fun create(
        email: String,
        passwordHash: PasswordHash,
    ): User = error("not used")

    override fun createWithoutPassword(
        email: String,
        emailVerified: Boolean,
    ): User = error("not used")

    override fun updatePasswordHash(
        userId: UUID,
        passwordHash: PasswordHash,
    ) = error("not used")

    override fun markEmailVerified(userId: UUID): Boolean = error("not used")
}
