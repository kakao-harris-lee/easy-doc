package kr.easydoc.application.admin

import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import java.math.BigDecimal
import java.time.Instant
import java.util.UUID

class AdminRefundPolicyTest {
    private val paymentId = UUID.randomUUID()
    private val approval = Instant.parse("2026-12-01T00:00:00Z")
    private val cycle =
        RefundCycle(
            balance = BigDecimal("50.0"),
            reserved = BigDecimal.ZERO,
            revision = 4,
            grantedCredits = BigDecimal("50.0"),
            usedCredits = BigDecimal.ZERO,
            attributionCertain = true,
        )

    @Test
    fun `unused credits yield a full refund and are all recovered`() {
        val result = calculateRefundPreview(paymentId, 99_000, approval, approval.plusSeconds(86_400), cycle)
        assertThat(result.allowed).isTrue()
        assertThat(result.amount).isEqualTo(99_000)
        assertThat(result.recoveryCredits).isEqualByComparingTo("50.0")
        assertThat(result.stopRenewal).isTrue()
        assertThat(result.expectedRevision).isEqualTo(4L)
    }

    @Test
    fun `partial use applies unused ratio and rounds down to ten won`() {
        val used = cycle.copy(balance = BigDecimal("39.9"), usedCredits = BigDecimal("10.1"))
        val result = calculateRefundPreview(paymentId, 99_000, approval, approval.plusSeconds(86_400), used)
        assertThat(result.amount).isEqualTo(79_000)
        assertThat(result.recoveryCredits).isEqualByComparingTo("39.9")
    }

    @Test
    fun `in flight jobs uncertified usage and conflicting balances require review`() {
        val states =
            listOf(
                cycle.copy(reserved = BigDecimal("1.0")),
                cycle.copy(attributionCertain = false),
                cycle.copy(balance = BigDecimal("49.0")),
                cycle.copy(balance = BigDecimal.ZERO, usedCredits = BigDecimal("50.0")),
            )
        states.forEach { state ->
            val result = calculateRefundPreview(paymentId, 99_000, approval, approval.plusSeconds(86_400), state)
            assertThat(result.allowed).isFalse()
            assertThat(result.amount).isZero()
            assertThat(result.recoveryCredits).isEqualByComparingTo(BigDecimal.ZERO)
            assertThat(result.blockedReason).isNotBlank()
        }
    }
}
