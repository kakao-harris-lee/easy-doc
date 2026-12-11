package kr.easydoc.application.subscription

import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test

/**
 * 제공자 코드 → 화면 분류의 표를 고정한다.
 *
 * 요점은 표에 **없는** 코드의 행동이다. 2026-12-10 실결제에서 `REJECT_CARD_COMPANY` 가 허용
 * 목록 밖이라는 이유로 422 JSON 이 사람에게 그대로 보였다. 모르는 코드는 거절이 아니라
 * [TossBillingCallbackFailure.FAILED] 로 떨어져야 한다.
 */
class TossBillingCallbackFailureTest {
    @Test
    fun `the reported provider codes map to their user-facing category`() {
        assertThat(TossBillingCallbackFailure.ofProviderCode("PAY_PROCESS_CANCELED"))
            .isEqualTo(TossBillingCallbackFailure.CANCELED)
        assertThat(TossBillingCallbackFailure.ofProviderCode("NOT_SUPPORTED_CARD_TYPE"))
            .isEqualTo(TossBillingCallbackFailure.CARD_UNSUPPORTED)

        listOf(
            "REJECT_CARD_COMPANY",
            "INVALID_CARD_EXPIRATION",
            "INVALID_CARD_NUMBER",
            "INVALID_CARD_IDENTITY",
            "INVALID_BIRTH_DAY_FORMAT",
            "INVALID_STOPPED_CARD",
            "INVALID_CARD_LOST_OR_STOLEN",
            "EXCEED_MAX_AUTH_COUNT",
        ).forEach { code ->
            assertThat(TossBillingCallbackFailure.ofProviderCode(code))
                .describedAs(code)
                .isEqualTo(TossBillingCallbackFailure.CARD_REJECTED)
        }
    }

    /** 받는 쪽은 열려 있다 — 어떤 코드도 예외가 되지 않는다. */
    @Test
    fun `an unknown or oddly shaped provider code is classified rather than refused`() {
        listOf(
            "PAY_PROCESS_ABORTED",
            "SOMETHING_TOSS_ADDED_LAST_WEEK",
            "reject_card_company",
            "A2:유효기간오류",
            "!@#\$%^&*()",
            "X".repeat(300),
        ).forEach { code ->
            assertThat(TossBillingCallbackFailure.ofProviderCode(code))
                .describedAs(code)
                .isEqualTo(TossBillingCallbackFailure.FAILED)
        }
    }

    /** 내보내는 쪽은 닫혀 있다 — 프런트가 다뤄야 하는 값은 이 넷뿐이다. */
    @Test
    fun `the wire values are the four the screen knows`() {
        assertThat(TossBillingCallbackFailure.entries.map { it.wireName })
            .containsExactlyInAnyOrder("canceled", "card_unsupported", "card_rejected", "failed")
    }
}
