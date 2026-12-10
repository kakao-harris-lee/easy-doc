package kr.easydoc.infrastructure.retention

import kr.easydoc.application.retention.ComplaintDecisionCommand
import kr.easydoc.application.retention.RefundDecisionCommand
import kr.easydoc.application.subscription.BillingSession
import kr.easydoc.application.subscription.LegalSnapshot
import kr.easydoc.core.exceptions.ConflictException
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.Test
import tools.jackson.databind.ObjectMapper
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.Paths
import java.time.Instant
import java.util.UUID

class JdbcRetainedTransactionRepositoryTest {
    @Test
    fun `current legal resources contain the published conditions of all three plans`() {
        val terms = legalResource("legal/terms-${LegalSnapshot.TERMS_VERSION}.md")
        assertThat(terms).contains(
            "terms-${LegalSnapshot.TERMS_VERSION}",
            "검토일: ${LegalSnapshot.TERMS_VERSION}",
            "시행일: 2026년 12월 11일",
            "2026년 11월 1일",
        )
        // 세 플랜의 가격·제공량과 플랜별 동의 판이 모두 공개된 문안에 있어야 한다.
        assertThat(terms).contains(
            "월 99,000원에 50크레딧",
            "월 190,000원에 200크레딧",
            "월 599,000원에 1,000크레딧",
            "start-monthly-v1",
            "basic-monthly-v1",
            "pro-monthly-v1",
        )
        // 플랜을 바꾸는 길은 하나뿐이라는 것이 문안에 적혀 있어야 한다.
        assertThat(terms).contains(
            "이용 기간 중에는 다른 플랜으로 바꿀 수 없으며",
            "연간 계약, 일할 계산, 이용 기간 중 플랜 변경은 제공하지 않습니다",
        )
        // 개정의 알맹이 — 「고객 지원이 판단한다」가 아니라 기준이 문서에 적혀 있어야 한다.
        assertThat(terms).contains(
            "해지(갱신 중단)",
            "청약철회(전액 환불)",
            "결제 승인일로부터 7일 이내",
            "부분 환불",
            "10원 미만은 버립니다",
            "3영업일 이내",
            "환불 시점에 남아 있는 크레딧은 회수하고 구독은 해지됩니다",
            "이 약관(terms-2026-12-11)은 2026년 12월 11일부터 시행합니다",
        )
        // 부분 환불은 플랜마다 다른 「그 결제로 지급된 크레딧」으로 나눈다 — 50 을 박아 두지 않는다.
        assertThat(terms).contains("사용하지 않은 크레딧 ÷ 그 결제로 지급된 크레딧")
        assertThat(terms).doesNotContain("지급 크레딧 50")

        val privacy = legalResource("legal/privacy-${LegalSnapshot.PRIVACY_VERSION}.md")
        assertThat(privacy).contains(
            "privacy-${LegalSnapshot.PRIVACY_VERSION}",
            "검토일: ${LegalSnapshot.PRIVACY_VERSION}",
            "2026년 11월 1일",
        )
        assertThat(privacy).contains("Images API는 이 옵션을 제공하지 않으므로")

        listOf(terms, privacy).forEach {
            assertThat(it).doesNotContain("출시 전 공고로 확정", "확정 전에는 신규 실결제를 받지 않습니다")
        }
    }

    @Test
    fun `retained legal resources are the published front-end wording`() {
        val published = publishedLegalDirectory()
        mapOf(
            "legal/terms-${LegalSnapshot.TERMS_VERSION}.md" to "terms-of-service.md",
            "legal/privacy-${LegalSnapshot.PRIVACY_VERSION}.md" to "privacy-policy.md",
        ).forEach { (resource, fileName) ->
            assertThat(legalResource(resource))
                .describedAs("$resource 와 frontend/src/content/legal/$fileName 이 갈라졌다")
                .isEqualTo(Files.readString(published.resolve(fileName)))
        }
    }

    /**
     * 동의 증거는 동의 시점에 시행 중이던 판을 그대로 담으므로, 이력에 남은 옛 판의 본문도
     * 계속 classpath 에 있어야 한다 — 한 판이라도 빠지면 그 시점의 동의는 가리킬 본문을 잃는다.
     */
    @Test
    fun `every published legal version keeps its retained resource`() {
        LegalSnapshot.PRIVACY_VERSIONS.forEach { version ->
            assertThat(javaClass.classLoader.getResource("legal/privacy-$version.md"))
                .describedAs(version)
                .isNotNull()
        }
        LegalSnapshot.TERMS_VERSIONS.forEach { version ->
            assertThat(javaClass.classLoader.getResource("legal/terms-$version.md"))
                .describedAs(version)
                .isNotNull()
        }
    }

    /**
     * 버전은 골랐는데 그 판의 리소스가 빠진 경우(배포 사고)에도 `terms_snapshot: null` 을 완전한
     * 증거처럼 남기지 않고 격리한다. 선언한 판의 리소스가 실제로 빠지는 것은 위 보존 검사가 먼저
     * 막지만, 막지 못했을 때 떨어질 자리는 빈 증거가 아니라 수동 검토다.
     */
    @Test
    fun `consent evidence is incomplete unless both legal snapshots were loaded`() {
        assertThat(complete()).isTrue()
        assertThat(complete(terms = null)).isFalse()
        assertThat(complete(privacy = null)).isFalse()
        assertThat(complete(snapshotEligible = false)).isFalse()
        assertThat(complete(session = consentSession(consentVersion = "start-monthly-v0"))).isFalse()
        assertThat(complete(session = consentSession(consentVersion = null))).isFalse()
        assertThat(complete(session = consentSession(at = null))).isFalse()
        assertThat(complete(session = consentSession(at = LegalSnapshot.EFFECTIVE_AT.minusSeconds(1)))).isFalse()
        assertThat(complete(session = consentSession(at = LegalSnapshot.EFFECTIVE_AT))).isTrue()
    }

    /**
     * 동의 판은 **그 행의 플랜**의 것이어야 한다. `plan_id='start'` 인 세션에 Basic 판이 붙은 행을
     * 완전한 증거로 남기면 그 결제가 무엇에 동의받은 것인지 그 행으로 입증할 수 없다.
     *
     * 오늘 이 조합은 등록 검증·카드 변경·이전 세션 검사의 사슬 때문에 닿지 않지만, 그것은 검사가
     * 아니라 우연이다 — `TossBillingService.begin` 의 `consentVersion ?: previous?.consentVersion`
     * 물려받기가 세션의 판과 플랜을 갈라 놓을 수 있다.
     */
    @Test
    fun `consent evidence is incomplete when the version is not the row's plan`() {
        val afterBasic = Instant.parse("2026-12-11T00:00:00+09:00")

        assertThat(complete(session = consentSession("start", "basic-monthly-v1", afterBasic))).isFalse()
        assertThat(complete(session = consentSession("basic", "start-monthly-v1", afterBasic))).isFalse()
        assertThat(complete(session = consentSession("basic", "basic-monthly-v1", afterBasic))).isTrue()
        assertThat(complete(session = consentSession("start", "start-monthly-v1", afterBasic))).isTrue()
    }

    /**
     * 동의 판이 플랜마다 생긴 뒤의 규칙 — 그 판을 **처음 정한 약관보다 앞선** 동의는 완전한
     * 증거가 아니다. `basic-monthly-v1` 을 정한 것은 `terms-2026-12-11` 이므로 그 전의 Basic
     * 동의는 아직 Basic 조건이 적혀 있지 않은 본문을 가리킨다.
     *
     * Start 의 기존 판정은 하나도 바뀌지 않는다 — 첫 약관이 그 판을 정했으므로 유료 시행 시각
     * 이후의 모든 Start 동의가 그대로 완전한 증거다.
     */
    @Test
    fun `a plan consent version before the terms that defined it is quarantined`() {
        val basicEffective = Instant.parse("2026-12-11T00:00:00+09:00")

        fun completeAt(
            planId: String,
            at: Instant,
        ) = complete(session = consentSession(planId, "$planId-monthly-v1", at))

        listOf("basic", "pro").forEach { plan ->
            assertThat(completeAt(plan, basicEffective)).describedAs(plan).isTrue()
            assertThat(completeAt(plan, basicEffective.minusSeconds(1))).describedAs(plan).isFalse()
            assertThat(completeAt(plan, LegalSnapshot.EFFECTIVE_AT)).describedAs(plan).isFalse()
        }

        assertThat(completeAt("start", LegalSnapshot.EFFECTIVE_AT)).isTrue()
        assertThat(completeAt("start", basicEffective.minusSeconds(1))).isTrue()
        assertThat(completeAt("start", basicEffective)).isTrue()
        // 게시한 약관이 정한 적 없는 플랜의 판은 어느 시각에도 완전한 증거가 아니다.
        assertThat(completeAt("enterprise", basicEffective)).isFalse()
    }

    @Test
    fun `consent at the November cutoff archives the terms and policy in force at consent time`() {
        val db = database("retained_consent_at_cutoff")
        val (user, workspace, session) = owner(db)
        val repository = repository(db, 1)
        val fixture = paymentIds(db, workspace, "start", 1000, 0)
        val cutoff = Instant.parse("2026-10-31T15:00:00Z")
        val consent = sessionModel(workspace, session, user).copy(consentAt = cutoff)

        repository.archivePayment(fixture.order, fixture.payment, 0, null, consent)

        val archivedConsent = repository.find(UUID.nameUUIDFromBytes("consent:$session".toByteArray()))!!
        assertThat(archivedConsent.summary.occurredAt).isEqualTo(cutoff)
        assertThat(archivedConsent.summary.manualReview).isFalse()
        assertThat(archivedConsent.payloadJson).contains("terms-2026-11-01", "privacy-2026-11-01")
        val payload = ObjectMapper().readTree(archivedConsent.payloadJson)
        assertThat(payload["terms_version"].asString()).isEqualTo("terms-2026-11-01")
        assertThat(payload["terms_snapshot"].asString()).isEqualTo(legalResource("legal/terms-2026-11-01.md"))
        assertThat(payload["privacy_version"].asString()).isEqualTo("privacy-2026-11-01")
        assertThat(payload["privacy_snapshot"].asString()).isEqualTo(legalResource("legal/privacy-2026-11-01.md"))
    }

    @Test
    fun `consent one instant before the November cutoff is quarantined without snapshots`() {
        val db = database("retained_consent_before_cutoff")
        val (user, workspace, session) = owner(db)
        val repository = repository(db, 1)
        val fixture = paymentIds(db, workspace, "start", 1000, 0)
        val beforeCutoff = Instant.parse("2026-10-31T14:59:59Z")
        val consent = sessionModel(workspace, session, user).copy(consentAt = beforeCutoff)

        repository.archivePayment(fixture.order, fixture.payment, 0, null, consent)

        val archivedConsent = repository.find(UUID.nameUUIDFromBytes("consent:$session".toByteArray()))!!
        assertThat(archivedConsent.summary.occurredAt).isEqualTo(beforeCutoff)
        assertThat(archivedConsent.summary.manualReview).isTrue()
        assertThat(archivedConsent.payloadJson).contains(
            "\"terms_version\":null",
            "\"terms_snapshot\":null",
            "\"privacy_snapshot\":null",
            "\"privacy_version\":null",
        )
    }

    @Test
    fun `full and partial live payments are archived before account rows disappear`() {
        val db = database("retained_delete")
        val (user, workspace, session) = owner(db)
        val first = paymentIds(db, workspace, "full", 1000, 1000)
        val second = paymentIds(db, workspace, "partial", 2000, 500)
        val repository = repository(db, 1)
        val consent = sessionModel(workspace, session, user)

        repository.archivePayment(first.order, first.payment, 0, "buyer@example.test", consent)
        repository.archivePayment(second.order, second.payment, 0, "buyer@example.test", consent)
        db.execute("UPDATE toss_billing_orders SET approved_at=NULL WHERE id='${first.order.id}'")
        repository.archiveForUser(user)
        repository.archiveForUser(user)

        assertThat(db.queryInt("SELECT count(*) FROM retained_transaction_records")).isEqualTo(7)
        val laterRefund =
            second.payment.copy(
                remainingAmount = 1000,
                canceledAt = Instant.parse("2026-10-09T00:00:00Z"),
            )
        repository.archivePayment(second.order, laterRefund, 500, "buyer@example.test", consent)
        repository.archivePayment(second.order, laterRefund, 1000, "buyer@example.test", consent)
        val refundOrder = UUID.randomUUID()
        db.execute(
            """
            INSERT INTO toss_billing_orders(id,workspace_id,plan_id,amount,created_at,cycle_ends_at,kind,original_id,
              previous_remaining,status,payload_encrypted,encryption_scheme,key_version,environment,cycle_id,canceled_at)
            VALUES ('$refundOrder','$workspace','partial',500,'2026-10-09T00:00:00Z','2026-11-01T00:00:00Z','refund',
              '${second.order.id}',1500,'paid',decode('00','hex'),'aes256gcm-v1',1,'toss_live','$refundOrder','2026-10-09T00:00:00Z')
            """.trimIndent(),
        )
        db.execute("UPDATE subscription_payments SET refunded_amount=1000 WHERE id='${second.order.id}'")
        repository.archiveForUser(user)
        assertThat(
            db.queryInt("SELECT count(*) FROM retained_transaction_records WHERE record_type='refund'"),
        ).isEqualTo(3)
        db.execute("DELETE FROM users WHERE id='$user'")
        assertThat(db.queryInt("SELECT count(*) FROM users WHERE id='$user'")).isZero()
        assertThat(db.queryInt("SELECT count(*) FROM retained_transaction_records")).isEqualTo(8)
        assertThat(db.queryInt("SELECT count(*) FROM retained_transaction_decisions")).isZero()
    }

    @Test
    fun `renewal extends consent retention without rewriting the original consent evidence`() {
        val db = database("retained_consent_renewal")
        val (user, workspace, session) = owner(db)
        val repository = repository(db, 1)
        val consent = sessionModel(workspace, session, user)
        val first = paymentIds(db, workspace, "start", 1000, 0)
        repository.archivePayment(first.order, first.payment, 0, null, consent)
        val later = paymentIds(db, workspace, "renewal", 1000, 0, approvedAt = Instant.parse("2027-10-07T00:00:00Z"))
        repository.archivePayment(later.order, later.payment, 0, null, consent)
        repository.archiveForUser(user)
        val archivedConsent = repository.find(UUID.nameUUIDFromBytes("consent:$session".toByteArray()))!!
        assertThat(archivedConsent.summary.occurredAt).isEqualTo(consent.consentAt)
        assertThat(archivedConsent.summary.retainedUntil).isEqualTo(Instant.parse("2032-10-07T00:00:00Z"))
        // 갱신은 원래 동의 증거를 다시 쓰지 않는다 — 담긴 판은 최초 동의 시점의 것 그대로다.
        val renewalPayload = ObjectMapper().readTree(archivedConsent.payloadJson)
        assertThat(renewalPayload["terms_version"].asString()).isEqualTo("terms-2026-11-01")
        assertThat(renewalPayload["terms_snapshot"].asString()).isEqualTo(legalResource("legal/terms-2026-11-01.md"))
        assertThat(renewalPayload["privacy_version"].asString()).isEqualTo("privacy-2026-11-01")
        assertThat(archivedConsent.payloadJson).contains("2026년 11월 1일", "99,000원", "50크레딧")
        assertThat(archivedConsent.summary.manualReview).isFalse()
    }

    @Test
    fun `initial checkout archives consent when the order uses the session id`() {
        val db = database("retained_initial_checkout")
        val (user, workspace, session) = owner(db)
        val repository = repository(db, 1)
        val initial = paymentIds(db, workspace, "start", 1000, 0, orderId = session)
        repository.archivePayment(initial.order, initial.payment, 0, null, sessionModel(workspace, session, user))
        repository.archiveForUser(user)
        assertThat(
            db.queryInt("SELECT count(*) FROM retained_transaction_records WHERE record_type='consent'"),
        ).isEqualTo(1)
        assertThat(
            repository
                .find(session)
                ?.summary
                ?.type
                ?.wireName,
        ).isEqualTo("payment")
    }

    @Test
    fun `failed card registration without a paid order does not create consent backfill`() {
        val db = database("retained_failed_registration")
        val (user, _, _) = owner(db)
        val repository = repository(db, 1)

        repository.archiveForUser(user)

        assertThat(
            db.queryInt("SELECT count(*) FROM retained_transaction_records WHERE record_type='consent'"),
        ).isZero()
    }

    @Test
    fun `card replacement reuses verified consent from the original paid checkout`() {
        val db = database("retained_card_replacement")
        val (user, workspace, session) = owner(db)
        val repository = repository(db, 1)
        val originalConsent = sessionModel(workspace, session, user)
        val payment = paymentIds(db, workspace, "start", 1000, 0)
        repository.archivePayment(payment.order, payment.payment, 0, null, originalConsent)

        val replacement = UUID.randomUUID()
        db.execute(
            """
            UPDATE toss_billing_sessions SET id='$replacement', purpose='replace_card'
            WHERE workspace_id='$workspace'
            """.trimIndent(),
        )

        repository.archiveForUser(user)

        assertThat(
            db.queryInt("SELECT count(*) FROM retained_transaction_records WHERE record_type='consent'"),
        ).isEqualTo(1)
        assertThat(
            db.queryInt(
                "SELECT count(*) FROM retained_transaction_records WHERE record_type='consent' AND manual_review=true",
            ),
        ).isZero()
        assertThat(
            db.queryInt(
                "SELECT count(*) FROM retained_transaction_records WHERE record_type='consent' " +
                    "AND source_id='$replacement'",
            ),
        ).isZero()
    }

    @Test
    fun `paid order without verified consent remains quarantined`() {
        val db = database("retained_missing_consent")
        val (user, workspace, _) = owner(db)
        paymentIds(db, workspace, "start", 1000, 0)
        val repository = repository(db, 1)

        assertThatThrownBy { repository.archiveForUser(user) }
            .isInstanceOf(ConflictException::class.java)
        assertThat(
            db.queryInt(
                "SELECT count(*) FROM retained_transaction_records WHERE record_type='consent' AND manual_review=true",
            ),
        ).isEqualTo(1)
    }

    @Test
    @Suppress("LongMethod") // Exercise encrypted reason, replay and independent expiry on the same durable record.
    fun `decision reasons are encrypted and refund complaint retention periods are independent`() {
        val db = database("retained_decisions")
        val (user, workspace, session) = owner(db)
        val fixture = paymentIds(db, workspace, "decision", 1000, 0)
        val repository = repository(db, 1)
        repository.archivePayment(
            fixture.order,
            fixture.payment,
            0,
            "buyer@example.test",
            sessionModel(workspace, session, user),
        )
        val actor = UUID.randomUUID()
        db.execute("INSERT INTO users(id,email,password_hash) VALUES ('$actor','operator@example.test','test')")
        val refundReceived = Instant.parse("2020-01-01T00:00:00Z")
        val refund =
            repository.refundDecision(
                fixture.order.id,
                actor,
                RefundDecisionCommand(
                    UUID.randomUUID(),
                    "approved",
                    100,
                    java.math.BigDecimal("1.0"),
                    "refund reason",
                    true,
                    refundReceived,
                ),
            )
        val complaintOperation = UUID.randomUUID()
        val complaint =
            repository.complaintDecision(
                fixture.order.id,
                actor,
                ComplaintDecisionCommand(complaintOperation, "resolved", "complaint reason", refundReceived),
            )
        assertThat(refund.decisions).hasSize(1)
        assertThat(refund.decisions.single().reason).isEqualTo("refund reason")
        assertThat(complaint.decisions).hasSize(2)
        assertThat(
            db.queryInt(
                """
                SELECT count(*) FROM information_schema.columns WHERE
                table_name='retained_transaction_decisions' AND column_name='reason'
                """.trimIndent(),
            ),
        ).isZero()
        assertThat(
            db.queryInt(
                "SELECT count(*) FROM retained_transaction_decisions WHERE retained_until<'2026-10-11T00:00:00Z'",
            ),
        ).isEqualTo(1)
        assertThat(
            db.queryInt(
                "SELECT count(*) FROM retained_transaction_decisions WHERE operation_id='$complaintOperation' " +
                    "AND retained_until='2029-10-11T00:00:00Z'",
            ),
        ).isEqualTo(1)

        val same =
            repository.refundDecision(
                fixture.order.id,
                actor,
                RefundDecisionCommand(
                    refund.decisions.single().operationId,
                    "approved",
                    100,
                    java.math.BigDecimal("1"),
                    "refund reason",
                    true,
                    refundReceived,
                ),
            )
        assertThat(same.decisions).hasSize(2)
        assertThatThrownBy {
            repository.refundDecision(
                fixture.order.id,
                actor,
                RefundDecisionCommand(
                    refund.decisions.single().operationId,
                    "approved",
                    100,
                    java.math.BigDecimal("1"),
                    "different",
                    true,
                    refundReceived,
                ),
            )
        }.isInstanceOf(ConflictException::class.java)

        assertThat(repository.purge(now, 100, dryRun = true)).isEqualTo(1)
        assertThat(db.queryInt("SELECT count(*) FROM retained_transaction_records")).isEqualTo(3)
        assertThat(repository.purge(now, 100, dryRun = false)).isEqualTo(1)
        // The five-year payment record is retained even though its child decisions expired.
        assertThat(db.queryInt("SELECT count(*) FROM retained_transaction_records")).isEqualTo(3)
        assertThat(db.queryInt("SELECT count(*) FROM retained_transaction_decisions")).isEqualTo(1)
    }

    @Test
    fun `envelopes rotate with CAS and remain readable by the new key`() {
        val db = database("retained_rotation")
        val (user, workspace, session) = owner(db)
        val fixture = paymentIds(db, workspace, "rotate", 1000, 0)
        val old = repository(db, 1)
        old.archivePayment(
            fixture.order,
            fixture.payment,
            0,
            "buyer@example.test",
            sessionModel(workspace, session, user),
        )
        val actor = UUID.randomUUID()
        db.execute("INSERT INTO users(id,email,password_hash) VALUES ('$actor','operator-rotate@example.test','test')")
        old.refundDecision(
            fixture.order.id,
            actor,
            RefundDecisionCommand(
                UUID.randomUUID(),
                "approved",
                100,
                java.math.BigDecimal("1"),
                "rotate",
                false,
                now.minusSeconds(10),
            ),
        )

        val rotated = repository(db, 2)
        rotated.rotateSecrets()
        assertThat(db.queryInt("SELECT count(*) FROM retained_transaction_records WHERE key_version=2")).isEqualTo(3)
        assertThat(db.queryInt("SELECT count(*) FROM retained_transaction_decisions WHERE key_version=2")).isEqualTo(1)
        assertThat(rotated.find(fixture.order.id)?.payloadJson).contains("order_id")
    }

    @Test
    fun `unknown approval evidence is quarantined and blocks deletion`() {
        val db = database("retained_quarantine")
        val (user, workspace, session) = owner(db)
        val fixture = paymentIds(db, workspace, "unknown", 1000, 0, approvedAt = null)
        val repository = repository(db, 1)
        repository.archivePayment(
            fixture.order,
            fixture.payment,
            0,
            "buyer@example.test",
            sessionModel(workspace, session, user),
        )
        assertThatThrownBy { repository.archiveForUser(user) }
            .isInstanceOf(ConflictException::class.java)
        assertThat(db.queryInt("SELECT count(*) FROM users WHERE id='$user'")).isEqualTo(1)
        assertThat(
            db.queryInt("SELECT count(*) FROM retained_transaction_records WHERE manual_review=true"),
        ).isGreaterThan(0)
    }

    private fun complete(
        snapshotEligible: Boolean = true,
        session: BillingSession = consentSession(),
        terms: String? = "약관 본문",
        privacy: String? = "방침 본문",
    ) = consentEvidenceIsComplete(snapshotEligible, session, terms, privacy)

    private fun consentSession(
        planId: String = "start",
        consentVersion: String? = "start-monthly-v1",
        at: Instant? = Instant.parse("2026-11-17T00:00:00+09:00"),
    ) = BillingSession(
        UUID.randomUUID(),
        UUID.randomUUID(),
        UUID.randomUUID(),
        planId,
        Instant.parse("2030-01-01T00:00:00Z"),
        environment = "toss_live",
        purpose = "purchase",
        consentVersion = consentVersion,
        consentAt = at,
    )

    /**
     * 게시 문안이 있는 `frontend/src/content/legal` 디렉터리.
     *
     * Gradle 테스트의 작업 디렉터리는 모듈 디렉터리라 저장소 루트까지 거슬러 올라간다 —
     * 올라갈 단계 수를 적어 두면 모듈이 옮겨질 때 조용히 어긋난다.
     */
    private fun publishedLegalDirectory(): Path {
        var directory: Path? = Paths.get(System.getProperty("user.dir")).toAbsolutePath()
        while (directory != null) {
            val candidate = directory.resolve("frontend/src/content/legal")
            if (Files.isDirectory(candidate)) return candidate
            directory = directory.parent
        }
        error(
            "frontend/src/content/legal 을 찾지 못했다 — 저장소 전체를 체크아웃한 상태에서 돌려야 한다" +
                " (작업 디렉터리: ${System.getProperty("user.dir")})",
        )
    }
}
