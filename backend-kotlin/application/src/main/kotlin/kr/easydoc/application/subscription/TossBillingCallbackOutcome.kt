package kr.easydoc.application.subscription

/**
 * 제공자가 알린 카드 등록 실패의 분류 — 공개 콜백이 화면에 넘기는 **닫힌 값**이다.
 *
 * 토스의 실패 코드 목록은 닫혀 있지 않고 문서에 없는 값도 온다. 그래서 받는 쪽을 열어 두고
 * (어떤 코드도 거절하지 않는다) **내보내는 쪽을 닫는다** — 사람이 보는 화면에 제공자 코드를
 * 그대로 흘리지 않고, 프런트가 다뤄야 하는 경우의 수를 네 가지로 고정한다.
 *
 * 분류의 기준은 「사용자가 다음에 무엇을 해야 하는가」다. [CANCELED] 는 본인이 중단한 것이고,
 * [CARD_UNSUPPORTED] 는 다른 카드가 필요하고, [CARD_REJECTED] 는 카드사가 거절해 입력값이나
 * 카드 상태를 확인해야 하며, [FAILED] 는 원인을 특정하지 못해 재시도만 안내할 수 있는 자리다.
 */
enum class TossBillingCallbackFailure(val wireName: String) {
    CANCELED("canceled"),
    CARD_UNSUPPORTED("card_unsupported"),
    CARD_REJECTED("card_rejected"),
    FAILED("failed"),
    ;

    companion object {
        /**
         * 지금까지 확인한 제공자 코드의 분류. 목록에 **없는** 코드가 오류가 아니라는 것이 요점이다 —
         * 2026-12-10 실결제에서 `REJECT_CARD_COMPANY` 가 이 표에 없다는 이유로 422 JSON 이
         * 사람에게 그대로 보였다. 그래서 모르는 코드는 거절이 아니라 [FAILED] 로 떨어진다.
         */
        private val BY_PROVIDER_CODE: Map<String, TossBillingCallbackFailure> =
            mapOf(
                "PAY_PROCESS_CANCELED" to CANCELED,
                "NOT_SUPPORTED_CARD_TYPE" to CARD_UNSUPPORTED,
                "REJECT_CARD_COMPANY" to CARD_REJECTED,
                "INVALID_CARD_EXPIRATION" to CARD_REJECTED,
                "INVALID_CARD_NUMBER" to CARD_REJECTED,
                "INVALID_CARD_IDENTITY" to CARD_REJECTED,
                "INVALID_BIRTH_DAY_FORMAT" to CARD_REJECTED,
                "INVALID_STOPPED_CARD" to CARD_REJECTED,
                "INVALID_CARD_LOST_OR_STOLEN" to CARD_REJECTED,
                "EXCEED_MAX_AUTH_COUNT" to CARD_REJECTED,
            )

        /** [code] 의 분류. 표에 없는 코드·형식이 이상한 코드·지나치게 긴 코드는 모두 [FAILED] 다. */
        fun ofProviderCode(code: String): TossBillingCallbackFailure = BY_PROVIDER_CODE[code] ?: FAILED
    }
}

/**
 * 공개 콜백이 제공자 결과를 받아들인 결과.
 *
 * 성공과 실패를 같은 `String` 으로 돌려주면 호출부가 그 문자열의 뜻을 다시 추측해야 한다.
 * 두 갈래를 타입으로 갈라 두면 HTTP 경계가 어느 쪽인지 묻지 않고 그대로 분기한다.
 */
sealed interface TossBillingCaptureOutcome {
    /** 성공 결과를 보관했다. [resumeToken] 은 로그인 뒤 이어받는 불투명 토큰이다. */
    data class Staged(val resumeToken: String) : TossBillingCaptureOutcome {
        override fun toString(): String = "Staged(resumeToken=[REDACTED])"
    }

    /** 제공자가 등록 실패를 알렸다. 이 갈래는 **아무것도 저장하지 않는다**. */
    data class Failed(val failure: TossBillingCallbackFailure) : TossBillingCaptureOutcome
}
