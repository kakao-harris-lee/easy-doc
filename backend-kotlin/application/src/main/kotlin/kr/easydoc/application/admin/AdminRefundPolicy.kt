package kr.easydoc.application.admin

import java.math.BigDecimal
import java.math.RoundingMode
import java.time.Duration
import java.time.Instant
import java.util.UUID

data class RefundCycle(
    val balance: BigDecimal,
    val reserved: BigDecimal,
    val revision: Long,
    val grantedCredits: BigDecimal,
    val usedCredits: BigDecimal,
    val attributionCertain: Boolean,
)

@Suppress("LongParameterList") // A refund preview reports the terms confirmed by the operator.
data class AdminRefundPreview(
    val paymentId: UUID,
    val originalAmount: Int,
    val grantedCredits: BigDecimal,
    val usedCredits: BigDecimal,
    val recoveryCredits: BigDecimal,
    val amount: Int,
    val stopRenewal: Boolean,
    val expectedRevision: Long,
    val blockedReason: String?,
) {
    val allowed: Boolean get() = blockedReason == null

    fun blocked(reason: String): AdminRefundPreview =
        copy(amount = 0, recoveryCredits = BigDecimal.ZERO, blockedReason = reason)
}

internal fun calculateRefundPreview(
    paymentId: UUID,
    originalAmount: Int,
    approvedAt: Instant?,
    now: Instant,
    cycle: RefundCycle,
): AdminRefundPreview {
    val preview =
        AdminRefundPreview(
            paymentId = paymentId,
            originalAmount = originalAmount,
            grantedCredits = cycle.grantedCredits,
            usedCredits = cycle.usedCredits,
            recoveryCredits = BigDecimal.ZERO,
            amount = 0,
            stopRenewal = true,
            expectedRevision = cycle.revision,
            blockedReason = null,
        )
    val remaining = cycle.grantedCredits - cycle.usedCredits
    val blocked =
        when {
            approvedAt == null || approvedAt > now -> {
                "결제 승인 시각을 확인한 뒤 수동으로 검토하세요"
            }

            cycle.reserved.signum() != 0 -> {
                "이용 중인 작업이 끝난 뒤 환불을 다시 확인하세요"
            }

            !cycle.attributionCertain -> {
                "이 결제가 지급한 현재 이용량을 확인할 수 없어 수동 검토가 필요합니다"
            }

            cycle.usedCredits.signum() < 0 || remaining.compareTo(cycle.balance) != 0 -> {
                "결제 이용량과 크레딧 원장이 일치하지 않아 수동 검토가 필요합니다"
            }

            remaining.signum() <= 0 -> {
                "미사용 크레딧이 없어 자동 환불 금액이 없습니다"
            }

            else -> {
                null
            }
        }
    if (blocked != null) return preview.blocked(blocked)

    val unusedDuringWithdrawalWindow =
        cycle.usedCredits.signum() == 0 && now <= checkNotNull(approvedAt).plus(WITHDRAWAL_WINDOW)
    val refund =
        if (unusedDuringWithdrawalWindow) {
            originalAmount
        } else {
            BigDecimal
                .valueOf(originalAmount.toLong())
                .multiply(remaining)
                .divide(cycle.grantedCredits, -REFUND_ROUNDING_DIGITS, RoundingMode.DOWN)
                .intValueExact()
        }
    return if (refund > 0) {
        preview.copy(amount = refund, recoveryCredits = remaining)
    } else {
        preview.blocked("미사용 크레딧의 환불액이 10원 미만입니다")
    }
}

private val WITHDRAWAL_WINDOW: Duration = Duration.ofDays(7)
private const val REFUND_ROUNDING_DIGITS = 1
