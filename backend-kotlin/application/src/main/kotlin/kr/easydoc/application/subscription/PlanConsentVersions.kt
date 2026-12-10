package kr.easydoc.application.subscription

/**
 * 결제 화면 동의 판 — 체크박스 문구와 그 위 고지 항목의 판.
 *
 * 고지 항목(상품명, 제공 내용, 결제 금액)이 플랜마다 다르므로 판도 플랜마다 둔다. 체크박스 문구
 * 자체는 세 플랜이 같지만, 동의는 **지금 보이는 플랜의 고지**에 대한 것이어야 하므로 Basic 을
 * 사면서 Start 판을 보내는 요청은 동의가 아니다.
 *
 * [definedBy] 는 그 판을 **처음 정한** 약관 버전([LegalSnapshot.TERMS_VERSIONS] 의 한 항목)이다.
 * 보존 증빙은 동의 시각에 시행 중이던 약관이 그 판보다 앞서면 완전한 증거로 보지 않는다 — 그
 * 시점의 약관에는 아직 그 플랜의 조건이 없었으므로 「무엇에 동의받았는가」를 그 본문으로
 * 입증할 수 없다. 표를 여기 한 곳에만 두는 이유는 두 벌이 갈라지면 어느 쪽이 근거인지 알 수
 * 없게 되기 때문이다.
 *
 * 코드와 함께 바뀌어야 하는 불변식이라 구성값이 아니라 상수로 둔다 — 새 판은 약관 본문과 함께
 * 저장소에 올리지 않고는 쓸 수 없다.
 */
object PlanConsentVersions {
    private val definedByTerms =
        mapOf(
            "start-monthly-v1" to "2026-11-01",
            "basic-monthly-v1" to "2026-12-11",
            "pro-monthly-v1" to "2026-12-11",
        )

    /** [planId] 의 동의 판. 카탈로그에 없는 id 의 판은 약관이 정한 적이 없어 [definedBy] 가 `null` 이다. */
    fun of(planId: String): String = "$planId-monthly-v1"

    /** [consentVersion] 을 처음 정한 약관 버전. 게시한 약관이 정한 적 없는 판이면 `null`. */
    fun definedBy(consentVersion: String): String? = definedByTerms[consentVersion]
}
