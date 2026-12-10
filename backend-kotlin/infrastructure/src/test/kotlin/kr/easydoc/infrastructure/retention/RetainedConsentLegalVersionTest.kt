package kr.easydoc.infrastructure.retention

import kr.easydoc.application.subscription.LegalSnapshot
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import tools.jackson.databind.ObjectMapper
import java.time.Instant
import java.util.UUID

/**
 * 보존 증빙에 **동의 시각에 시행 중이던** 약관·방침 판의 본문이 담기는지 보는 묶음.
 *
 * 판을 고르는 계산 자체는 `LegalSnapshotTest` 가 재고, 여기서는 고른 판의 **본문이 실제로 보존
 * 증빙에 들어가는지**를 본다. 준비 코드는 `RetainedTransactionFixtures.kt` 의 최상위 픽스처를
 * [JdbcRetainedTransactionRepositoryTest] 와 함께 쓴다.
 *
 * 역사 판은 리터럴로 고정하고, 현재 판을 보는 두 건만 [LegalSnapshot.TERMS_VERSION]·
 * [LegalSnapshot.PRIVACY_VERSION] 을 읽는다.
 */
class RetainedConsentLegalVersionTest {
    /**
     * 약관도 방침처럼 여러 판이 된 뒤부터는 **동의 시점에 시행 중이던 판**을 담아야 한다.
     * 지금 판을 박으면 개정 전에 동의한 사람이 보지도 못한 환불 기준에 동의한 것으로 기록된다.
     */
    @Test
    fun `consent one instant before the terms revision archives the previous terms`() {
        val db = database("retained_consent_before_terms_revision")
        val (user, workspace, session) = owner(db)
        val repository = repository(db, 1)
        val fixture = paymentIds(db, workspace, "start", 1000, 0)
        val beforeRevision = Instant.parse("2026-11-16T23:59:59+09:00")
        val consent = sessionModel(workspace, session, user).copy(consentAt = beforeRevision)

        repository.archivePayment(fixture.order, fixture.payment, 0, null, consent)

        val archivedConsent = repository.find(UUID.nameUUIDFromBytes("consent:$session".toByteArray()))!!
        assertThat(archivedConsent.summary.manualReview).isFalse()
        val payload = ObjectMapper().readTree(archivedConsent.payloadJson)
        assertThat(payload["terms_version"].asString()).isEqualTo("terms-2026-11-01")
        assertThat(payload["terms_snapshot"].asString()).isEqualTo(legalResource("legal/terms-2026-11-01.md"))
        assertThat(payload["terms_snapshot"].asString()).doesNotContain("청약철회(전액 환불)")
    }

    @Test
    fun `consent after the November seventeenth revision archives that revision`() {
        val db = database("retained_consent_after_terms_revision")
        val (user, workspace, session) = owner(db)
        val repository = repository(db, 1)
        val fixture = paymentIds(db, workspace, "start", 1000, 0)
        val afterRevision = Instant.parse("2026-11-17T00:00:00+09:00")
        val consent = sessionModel(workspace, session, user).copy(consentAt = afterRevision)

        repository.archivePayment(fixture.order, fixture.payment, 0, null, consent)

        val archivedConsent = repository.find(UUID.nameUUIDFromBytes("consent:$session".toByteArray()))!!
        assertThat(archivedConsent.summary.manualReview).isFalse()
        val payload = ObjectMapper().readTree(archivedConsent.payloadJson)
        assertThat(payload["terms_version"].asString()).isEqualTo("terms-2026-11-17")
        assertThat(payload["terms_snapshot"].asString()).isEqualTo(legalResource("legal/terms-2026-11-17.md"))
        assertThat(payload["terms_snapshot"].asString()).contains("청약철회(전액 환불)", "10원 미만은 버립니다")
        // 그 판에는 아직 Basic·Pro 조건이 없다 — 이 단정이 두 판을 실제로 가른다.
        assertThat(payload["terms_snapshot"].asString()).doesNotContain("월 190,000원에 200크레딧")
    }

    /**
     * 위 11-17 테스트가 역사 판을 리터럴로 고정하므로, **현재 약관 판**이 실제로 증빙에 담기는지는
     * 이 건이 본다.
     *
     * 약관을 개정하면 여기서 **경계 시각과, 두 판을 구별하는 문구 단정을 함께** 옮겨야 한다 —
     * 지금 구별자는 제9조 1항의 Basic 가격 문장이므로, 새 판에서는 그 판에만 있는 문구로 바꿔야
     * 단정이 판을 실제로 가른다.
     */
    @Test
    fun `consent after the December eleventh terms revision archives the revised terms`() {
        val db = database("retained_consent_after_three_plan_terms")
        val (user, workspace, session) = owner(db)
        val repository = repository(db, 1)
        val fixture = paymentIds(db, workspace, "basic", 1000, 0)
        val afterRevision = Instant.parse("2026-12-11T00:00:00+09:00")
        val consent =
            sessionModel(workspace, session, user).copy(
                planId = "basic",
                consentVersion = "basic-monthly-v1",
                consentAt = afterRevision,
            )

        repository.archivePayment(fixture.order, fixture.payment, 0, null, consent)

        val archivedConsent = repository.find(UUID.nameUUIDFromBytes("consent:$session".toByteArray()))!!
        assertThat(archivedConsent.summary.manualReview).isFalse()
        val payload = ObjectMapper().readTree(archivedConsent.payloadJson)
        assertThat(payload["consent_version"].asString()).isEqualTo("basic-monthly-v1")
        // 동의 판이 어느 플랜의 것인지 행 자체로 읽히게 플랜도 함께 남긴다.
        assertThat(payload["plan_id"].asString()).isEqualTo("basic")
        assertThat(payload["terms_version"].asString()).isEqualTo("terms-${LegalSnapshot.TERMS_VERSION}")
        assertThat(payload["terms_snapshot"].asString())
            .isEqualTo(legalResource("legal/terms-${LegalSnapshot.TERMS_VERSION}.md"))
        assertThat(payload["terms_snapshot"].asString()).contains("월 190,000원에 200크레딧", "basic-monthly-v1")
    }

    /**
     * Basic 동의를 그 판이 생기기 전 약관 아래에서 받았다면 완전한 증거가 아니다 — 그 시점의
     * 본문에는 Basic 조건이 없으므로 「무엇에 동의받았는가」를 그 행으로 입증할 수 없다.
     */
    @Test
    fun `a Basic consent taken under the older terms is quarantined without snapshots`() {
        val db = database("retained_consent_basic_before_terms")
        val (user, workspace, session) = owner(db)
        val repository = repository(db, 1)
        val fixture = paymentIds(db, workspace, "basic", 1000, 0)
        val beforeRevision = Instant.parse("2026-12-10T23:59:59+09:00")
        val consent =
            sessionModel(workspace, session, user).copy(
                planId = "basic",
                consentVersion = "basic-monthly-v1",
                consentAt = beforeRevision,
            )

        repository.archivePayment(fixture.order, fixture.payment, 0, null, consent)

        val archivedConsent = repository.find(UUID.nameUUIDFromBytes("consent:$session".toByteArray()))!!
        assertThat(archivedConsent.summary.manualReview).isTrue()
        assertThat(archivedConsent.payloadJson).contains(
            "\"consent_version\":\"basic-monthly-v1\"",
            "\"terms_version\":null",
            "\"terms_snapshot\":null",
        )
    }

    /**
     * 동의 판이 그 행의 플랜의 것이 아니면 격리한다 — Start 를 산 세션에 Basic 판이 붙어 있으면
     * 그 결제가 무엇에 동의받은 것인지 행으로 입증할 수 없다.
     */
    @Test
    fun `a consent version that is not the row's plan is quarantined`() {
        val db = database("retained_consent_plan_mismatch")
        val (user, workspace, session) = owner(db)
        val repository = repository(db, 1)
        val fixture = paymentIds(db, workspace, "start", 1000, 0)
        val afterRevision = Instant.parse("2026-12-11T00:00:00+09:00")
        val consent =
            sessionModel(workspace, session, user).copy(
                planId = "start",
                consentVersion = "basic-monthly-v1",
                consentAt = afterRevision,
            )

        repository.archivePayment(fixture.order, fixture.payment, 0, null, consent)

        val archivedConsent = repository.find(UUID.nameUUIDFromBytes("consent:$session".toByteArray()))!!
        assertThat(archivedConsent.summary.manualReview).isTrue()
        assertThat(archivedConsent.payloadJson).contains(
            "\"plan_id\":\"start\"",
            "\"consent_version\":\"basic-monthly-v1\"",
            "\"terms_version\":null",
            "\"terms_snapshot\":null",
        )
    }

    @Test
    fun `consent after the November tenth revision archives the revised policy`() {
        val db = database("retained_consent_after_revision")
        val (user, workspace, session) = owner(db)
        val repository = repository(db, 1)
        val fixture = paymentIds(db, workspace, "start", 1000, 0)
        val afterRevision = Instant.parse("2026-11-10T00:00:00+09:00")
        val consent = sessionModel(workspace, session, user).copy(consentAt = afterRevision)

        repository.archivePayment(fixture.order, fixture.payment, 0, null, consent)

        val archivedConsent = repository.find(UUID.nameUUIDFromBytes("consent:$session".toByteArray()))!!
        assertThat(archivedConsent.summary.manualReview).isFalse()
        val payload = ObjectMapper().readTree(archivedConsent.payloadJson)
        assertThat(payload["privacy_version"].asString()).isEqualTo("privacy-2026-11-10")
        assertThat(payload["privacy_snapshot"].asString())
            .isEqualTo(legalResource("legal/privacy-2026-11-10.md"))
    }

    /**
     * 위 11-10 테스트가 역사 판을 리터럴로 고정하므로, **현재 판**이 실제로 증빙에 담기는지는
     * 이 쌍이 본다.
     *
     * 방침을 개정하면 이 두 건에서 **경계 시각과, 두 판을 구별하는 문구 단정을 함께** 옮겨야 한다 —
     * 지금 구별자는 §4 의 호스팅 수탁자 문장(`스마일서브`)이므로, 새 판에서는 그 판에만 있는 문구로
     * 바꿔야 단정이 판을 실제로 가른다.
     */
    @Test
    fun `consent one instant before the policy revision archives the previous policy`() {
        val db = database("retained_consent_before_policy_revision")
        val (user, workspace, session) = owner(db)
        val repository = repository(db, 1)
        val fixture = paymentIds(db, workspace, "start", 1000, 0)
        val beforeRevision = Instant.parse("2026-12-10T23:59:59+09:00")
        val consent = sessionModel(workspace, session, user).copy(consentAt = beforeRevision)

        repository.archivePayment(fixture.order, fixture.payment, 0, null, consent)

        val archivedConsent = repository.find(UUID.nameUUIDFromBytes("consent:$session".toByteArray()))!!
        assertThat(archivedConsent.summary.manualReview).isFalse()
        val payload = ObjectMapper().readTree(archivedConsent.payloadJson)
        assertThat(payload["privacy_version"].asString()).isEqualTo("privacy-2026-11-10")
        assertThat(payload["privacy_snapshot"].asString())
            .isEqualTo(legalResource("legal/privacy-2026-11-10.md"))
        assertThat(payload["privacy_snapshot"].asString()).doesNotContain("스마일서브")
    }

    @Test
    fun `consent after the December eleventh revision archives the revised policy`() {
        val db = database("retained_consent_after_policy_revision")
        val (user, workspace, session) = owner(db)
        val repository = repository(db, 1)
        val fixture = paymentIds(db, workspace, "start", 1000, 0)
        val afterRevision = Instant.parse("2026-12-11T00:00:00+09:00")
        val consent = sessionModel(workspace, session, user).copy(consentAt = afterRevision)

        repository.archivePayment(fixture.order, fixture.payment, 0, null, consent)

        val archivedConsent = repository.find(UUID.nameUUIDFromBytes("consent:$session".toByteArray()))!!
        assertThat(archivedConsent.summary.manualReview).isFalse()
        val payload = ObjectMapper().readTree(archivedConsent.payloadJson)
        assertThat(payload["privacy_version"].asString()).isEqualTo("privacy-${LegalSnapshot.PRIVACY_VERSION}")
        assertThat(payload["privacy_snapshot"].asString())
            .isEqualTo(legalResource("legal/privacy-${LegalSnapshot.PRIVACY_VERSION}.md"))
        assertThat(payload["privacy_snapshot"].asString())
            .contains("주식회사 스마일서브가 운영하는 iwinv의 가상서버")
    }
}
