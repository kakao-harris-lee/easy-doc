package kr.easydoc.application.conversion

import kr.easydoc.application.credit.CreditAccountRepository
import kr.easydoc.application.credit.CreditAccountService
import kr.easydoc.application.credit.NoopCreditAccountRepository
import kr.easydoc.application.credit.ReservationResult
import kr.easydoc.application.credit.noCredits
import kr.easydoc.application.document.ConversionCiphertexts
import kr.easydoc.application.document.ConversionEnvelope
import kr.easydoc.application.document.DefaultSegmentMapDerivation
import kr.easydoc.application.document.FakeContentCipher
import kr.easydoc.application.document.FakeConversionRepository
import kr.easydoc.application.document.FakeDocumentOriginalRepository
import kr.easydoc.application.document.FakeQueryDocumentRepository
import kr.easydoc.application.document.RecordingTransactionRunner
import kr.easydoc.application.document.StoredConversion
import kr.easydoc.core.credit.Credits
import kr.easydoc.core.crypto.EncryptedField
import kr.easydoc.core.crypto.PlainBody
import kr.easydoc.core.document.ConversionStatus
import kr.easydoc.core.document.SourceFormat
import kr.easydoc.core.easyread.ExplanationPromptVersion
import kr.easydoc.core.easyread.PRIOR_BODY_CONTEXT_TAG_NAME
import kr.easydoc.core.exceptions.ConflictException
import kr.easydoc.core.exceptions.ExternalServiceUnavailableException
import kr.easydoc.core.exceptions.InsufficientCreditsException
import kr.easydoc.core.exceptions.InvalidInputException
import kr.easydoc.core.exceptions.LlmProviderException
import kr.easydoc.core.exceptions.NotFoundException
import kr.easydoc.core.exceptions.ReconversionBudgetExhaustedException
import kr.easydoc.core.exceptions.ReconversionConcurrencyExhaustedException
import kr.easydoc.core.llm.FakeLlmProvider
import kr.easydoc.core.llm.FakeLlmTurn
import kr.easydoc.core.llm.LlmCallOutcome
import kr.easydoc.core.llm.LlmCallPurpose
import kr.easydoc.core.llm.LlmCompletion
import kr.easydoc.core.llm.LlmFinishReason
import kr.easydoc.core.llm.LlmOptions
import kr.easydoc.core.llm.LlmPrompt
import kr.easydoc.core.llm.LlmProvider
import kr.easydoc.core.segment.SourceStructure
import kr.easydoc.core.segment.UnitKind
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.DisplayName
import org.junit.jupiter.api.Test
import java.math.BigDecimal
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/** `ReconvertUnitService` — P0-4 S4 재변환. */
class ReconvertUnitServiceTest {
    private val transaction = RecordingTransactionRunner()
    private val cipher = FakeContentCipher(writeKeyVersion = 1, transaction = transaction)
    private val originals = FakeDocumentOriginalRepository(transaction)
    private val conversions = FakeConversionRepository(transaction, originals)
    private val documents = FakeQueryDocumentRepository(transaction)

    private val owner = UUID.randomUUID()
    private val workspaceId = UUID.randomUUID()

    /** 뜻풀이 충돌로 자동 보정을 요청하는 1차 변환 결과다. */
    private val draftWithIssue = "오늘 서류를 내세요. 뽑음 결과를 알려 드립니다."
    private val cleanText = "오늘 서류를 내세요."

    private fun reply(
        text: String,
        inputTokens: Int = 0,
        outputTokens: Int = 0,
    ) = FakeLlmTurn.Reply(
        text = text,
        inputTokens = inputTokens,
        outputTokens = outputTokens,
        finishReason = LlmFinishReason.END_TURN,
    )

    @Suppress("LongParameterList")
    private fun service(
        provider: LlmProvider,
        callBudget: Int = DEFAULT_BUDGET,
        concurrencyLimit: Int = DEFAULT_CONCURRENCY,
        ledger: LlmCallLedger = LlmCallLedger { },
        credits: CreditAccountService = noCredits(),
        explanationVersion: ExplanationPromptVersion = ExplanationPromptVersion.BASELINE,
    ) = ReconvertUnitService(
        conversions = conversions,
        documents = documents,
        cipher = cipher,
        convert = ConvertDocumentUseCase(provider, explanationPromptVersion = explanationVersion),
        transaction = transaction,
        callBudget = callBudget,
        concurrencyLimit = concurrencyLimit,
        ledger = ledger,
        credits = credits,
        segmentMapDerivation = DefaultSegmentMapDerivation(cipher),
    )

    /** 완료 상태 변환 한 건과 그 원문을 심는다 — 원본 단위 0 은 항상 [SOURCE_UNIT_0]. */
    private fun seedDone(
        status: ConversionStatus = ConversionStatus.DONE,
        structure: SourceStructure? = null,
        sourceText: String = "$SOURCE_UNIT_0\n$SOURCE_UNIT_1",
        easyText: String? = null,
        editedText: String? = null,
    ): UUID {
        val conversionId = UUID.randomUUID()
        val documentId = UUID.randomUUID()
        conversions.owned[owner to conversionId] =
            StoredConversion(
                id = conversionId,
                documentId = documentId,
                status = status,
                sourceFormat = SourceFormat.TEXT,
                hasStoredOriginal = false,
                ciphertexts =
                    ConversionCiphertexts(
                        easyText =
                            easyText?.let {
                                cipher.encrypt(PlainBody(it), conversionId, EncryptedField.CONVERSION_EASY_TEXT)
                            },
                        editedText =
                            editedText?.let {
                                cipher.encrypt(PlainBody(it), conversionId, EncryptedField.CONVERSION_EDITED_TEXT)
                            },
                    ),
                reviewedAt = null,
                feedbackSubmittedAt = null,
                model = null,
                providerName = null,
                inputTokens = null,
                outputTokens = null,
                failureCode = null,
            )
        documents.seed(
            owner,
            documentId,
            sourceText,
            workspaceId = workspaceId,
            structure = structure,
        )
        return conversionId
    }

    /** 원장에 실제로 쓴 항목을 기록하는 대역 — U1 검증용. */
    private class RecordingLedger : LlmCallLedger {
        val appended = mutableListOf<LlmCallEntry>()

        override fun append(entries: List<LlmCallEntry>) {
            appended += entries
        }
    }

    private class RecordingCreditRepository(
        balance: Int,
        private val onReserve: (() -> Unit)? = null,
    ) : CreditAccountRepository by NoopCreditAccountRepository {
        private var balance = BigDecimal.valueOf(balance.toLong())
        private var reserved = BigDecimal.ZERO
        val reserveCalls = mutableListOf<BigDecimal>()
        val consumeCalls = mutableListOf<BigDecimal>()
        val releaseCalls = mutableListOf<BigDecimal>()

        override fun reserve(
            ownerId: UUID,
            workspaceId: UUID,
            documentId: UUID,
            amount: Credits,
            enforced: Boolean,
        ): ReservationResult {
            val available = balance - reserved
            if (enforced && available < amount.amount) return ReservationResult.Insufficient(available)
            onReserve?.invoke()
            reserveCalls += amount.amount
            reserved += amount.amount
            return ReservationResult.Reserved(balance, reserved)
        }

        override fun consume(
            workspaceId: UUID,
            ownerId: UUID,
            documentId: UUID,
            conversionId: UUID,
            amount: Credits,
        ) {
            consumeCalls += amount.amount
            balance -= amount.amount
            reserved -= amount.amount
        }

        override fun release(
            workspaceId: UUID,
            ownerId: UUID,
            documentId: UUID,
            conversionId: UUID,
            amount: Credits,
        ) {
            releaseCalls += amount.amount
            reserved -= amount.amount
        }
    }

    @Test
    @DisplayName("행복 경로 — 보정 없이 통과하면 호출 1회, 예약 2에서 1이 환불된다")
    fun `행복 경로는 호출 1회다`() {
        val conversionId = seedDone()
        val provider = FakeLlmProvider(listOf(reply(cleanText)))
        val creditRepository = RecordingCreditRepository(balance = 10)

        val result =
            service(provider, credits = CreditAccountService(creditRepository, enforced = true)).reconvert(
                ownerId = owner,
                conversionId = conversionId,
                sourceUnitIndex = 0,
                easyUnitIndexes = listOf(0),
                easyTextFingerprint = FINGERPRINT,
            )

        assertThat(result.candidateText).isEqualTo(cleanText)
        assertThat(result.llmCallsUsed).isEqualTo(1)
        assertThat(result.sourceUnitIndex).isEqualTo(0)
        assertThat(result.easyUnitIndexes).isEqualTo(listOf(0))
        assertThat(result.easyTextFingerprint).isEqualTo(FINGERPRINT)
        assertThat(result.remainingCallBudget).isEqualTo(DEFAULT_BUDGET - 1)

        assertThat(conversions.reconversionBudgetOf(conversionId)).isEqualTo(0 to 1)
        assertThat(creditRepository.reserveCalls).containsExactly(BigDecimal("0.1"))
        assertThat(creditRepository.consumeCalls).containsExactly(BigDecimal("0.1"))
        assertThat(creditRepository.releaseCalls).isEmpty()
    }

    @Test
    @DisplayName("용량 예약은 크레딧 계정 전에 변환 예산 행을 잠근다")
    fun `용량 예약은 변환 예산을 먼저 예약한다`() {
        val conversionId = seedDone()
        val provider = FakeLlmProvider(listOf(reply(cleanText)))
        val creditRepository =
            RecordingCreditRepository(balance = 10) {
                assertThat(conversions.reconversionBudgetOf(conversionId))
                    .withFailMessage("크레딧 계정 예약 전에 변환 예산이 예약돼야 한다")
                    .isEqualTo(2 to 0)
            }

        service(provider, credits = CreditAccountService(creditRepository, enforced = true))
            .reconvert(owner, conversionId, 0, listOf(0), FINGERPRINT)
    }

    @Test
    @DisplayName("행복 경로는 원장에 RECONVERT 행 하나를 남기고 charCount는 단위 길이다 (U1)")
    fun `행복 경로는 원장에 reconvert 행 하나를 남긴다`() {
        val conversionId = seedDone()
        val provider = FakeLlmProvider(listOf(reply(cleanText)))
        val ledger = RecordingLedger()

        service(provider, ledger = ledger).reconvert(
            ownerId = owner,
            conversionId = conversionId,
            sourceUnitIndex = 0,
            easyUnitIndexes = listOf(0),
            easyTextFingerprint = FINGERPRINT,
        )

        assertThat(ledger.appended).hasSize(1)
        val entry = ledger.appended.single()
        assertThat(entry.conversionId).isEqualTo(conversionId)
        assertThat(entry.workspaceId).isEqualTo(workspaceId)
        assertThat(entry.userId).isEqualTo(owner)
        assertThat(entry.record.purpose).isEqualTo(LlmCallPurpose.RECONVERT)
        assertThat(entry.record.charCount).isEqualTo(SOURCE_UNIT_0.length)
    }

    @Test
    @DisplayName("보정까지 쓰면 원장에 RECONVERT 행 둘 다 남는다 — 보정도 reconvert 로 묶인다")
    fun `보정 경로는 원장에 reconvert 행 둘을 남긴다`() {
        val conversionId = seedDone()
        val provider = FakeLlmProvider(List(10) { reply(draftWithIssue) })
        val ledger = RecordingLedger()

        service(provider, ledger = ledger).reconvert(owner, conversionId, 0, listOf(0), FINGERPRINT)

        assertThat(ledger.appended).hasSize(2)
        assertThat(ledger.appended.map { it.record.purpose })
            .containsExactly(LlmCallPurpose.RECONVERT, LlmCallPurpose.RECONVERT)
    }

    @Test
    @DisplayName("provider 호출 실패도 원장에 RECONVERT·provider_error 행 하나를 남긴다 (V18, 백로그 「실패 호출 원장 추적」)")
    fun `provider 실패는 원장에 provider_error 행 하나다`() {
        val conversionId = seedDone()
        val provider = FakeLlmProvider(listOf(FakeLlmTurn.Fail(LlmProviderException("실패"))))
        val ledger = RecordingLedger()

        assertThatThrownBy {
            service(provider, ledger = ledger).reconvert(owner, conversionId, 0, listOf(0), FINGERPRINT)
        }.isInstanceOf(ExternalServiceUnavailableException::class.java)

        assertThat(ledger.appended).hasSize(1)
        val entry = ledger.appended.single()
        assertThat(entry.record.purpose).isEqualTo(LlmCallPurpose.RECONVERT)
        assertThat(entry.record.outcome).isEqualTo(LlmCallOutcome.PROVIDER_ERROR)
        assertThat(entry.record.failureClass).isEqualTo("LlmProviderException")
        assertThat(entry.record.inputTokens).isZero()
        assertThat(entry.record.outputTokens).isZero()
    }

    @Test
    @DisplayName("보정 경로 — 위반이 남아 있으면 보정을 불러 호출 2회를 쓴다")
    fun `보정 경로는 호출 2회를 쓴다`() {
        val conversionId = seedDone()
        val provider = FakeLlmProvider(List(10) { reply(draftWithIssue) })

        val result =
            service(provider).reconvert(owner, conversionId, 0, listOf(0), FINGERPRINT)

        assertThat(result.llmCallsUsed).isEqualTo(2)
        assertThat(result.remainingCallBudget).isEqualTo(DEFAULT_BUDGET - 2)
        assertThat(conversions.reconversionBudgetOf(conversionId)).isEqualTo(0 to 2)
    }

    @Test
    @DisplayName("낱말 지적만 있어 보정을 건너뛰면 예약 2에서 사용 1만 남는다")
    fun `건너뛴 보정은 환불된다`() {
        val conversionId = seedDone()
        val provider = FakeLlmProvider(listOf(reply("금일 서류를 내세요.")))

        service(provider).reconvert(owner, conversionId, 0, emptyList(), FINGERPRINT)

        val (reserved, used) = conversions.reconversionBudgetOf(conversionId)
        assertThat(reserved).withFailMessage("예약이 정산 뒤에도 남아 있다").isEqualTo(0)
        assertThat(used).isEqualTo(1)
    }

    @Test
    @DisplayName(
        "예산 소진 — 예약 자체가 실패하면 LLM 호출 0회이고 429 로 잔여 예산을 낸다",
    )
    fun `예산이 없으면 던지고 호출하지 않는다`() {
        val conversionId = seedDone()
        val provider = FakeLlmProvider(listOf(reply(cleanText)))
        val creditRepository = RecordingCreditRepository(balance = 10)
        val exhausted =
            service(
                provider,
                callBudget = 1,
                credits = CreditAccountService(creditRepository, enforced = true),
            )

        assertThatThrownBy { exhausted.reconvert(owner, conversionId, 0, listOf(0), FINGERPRINT) }
            .isInstanceOf(ReconversionBudgetExhaustedException::class.java)
            .extracting { (it as ReconversionBudgetExhaustedException).remainingCallBudget }
            .isEqualTo(1)

        assertThat(provider.calls).withFailMessage("예산 소진인데 LLM 을 호출했다").isEmpty()
        assertThat(creditRepository.reserveCalls).containsExactly(BigDecimal("0.1"))
        assertThat(creditRepository.releaseCalls).containsExactly(BigDecimal("0.1"))
        assertThat(creditRepository.consumeCalls).isEmpty()
    }

    @Test
    @DisplayName("호출 예산이 남아 있어도 크레딧이 부족하면 LLM을 호출하지 않는다")
    fun `호출 예산이 남아 있어도 크레딧 부족은 호출을 막는다`() {
        val conversionId = seedDone()
        val provider = FakeLlmProvider(listOf(reply(cleanText)))
        val creditRepository = RecordingCreditRepository(balance = 0)

        assertThatThrownBy {
            service(provider, credits = CreditAccountService(creditRepository, enforced = true))
                .reconvert(owner, conversionId, 0, listOf(0), FINGERPRINT)
        }.isInstanceOf(InsufficientCreditsException::class.java)

        assertThat(provider.calls).isEmpty()
        // The in-memory transaction runner does not roll back; JDBC tests cover budget rollback.
        assertThat(creditRepository.consumeCalls).isEmpty()
        assertThat(creditRepository.releaseCalls).isEmpty()
    }

    @Test
    @DisplayName("재변환 크레딧과 호출 예산이 모두 부족하면 크레딧 402 우선순위를 유지한다")
    fun `재변환 크레딧이 부족하면 호출하지 않는다`() {
        val conversionId = seedDone()
        val provider = FakeLlmProvider(listOf(reply(cleanText)))
        val creditRepository = RecordingCreditRepository(balance = 0)

        assertThatThrownBy {
            service(
                provider,
                callBudget = 0,
                credits = CreditAccountService(creditRepository, enforced = true),
            ).reconvert(owner, conversionId, 0, listOf(0), FINGERPRINT)
        }.isInstanceOf(InsufficientCreditsException::class.java)

        assertThat(provider.calls).isEmpty()
        assertThat(conversions.reconversionBudgetOf(conversionId)).isEqualTo(0 to 0)
        assertThat(creditRepository.consumeCalls).isEmpty()
        assertThat(creditRepository.releaseCalls).isEmpty()
    }

    @Test
    @DisplayName("provider 호출 실패 — 실제 사용량만 환불하고 502다(ExternalServiceUnavailableException)")
    fun `provider 실패는 실제 사용량만 환불하고 502다`() {
        val conversionId = seedDone()
        val provider = FakeLlmProvider(listOf(FakeLlmTurn.Fail(LlmProviderException("실패"))))
        val creditRepository = RecordingCreditRepository(balance = 10)

        assertThatThrownBy {
            service(provider, credits = CreditAccountService(creditRepository, enforced = true))
                .reconvert(owner, conversionId, 0, listOf(0), FINGERPRINT)
        }.isInstanceOf(ExternalServiceUnavailableException::class.java)

        // CompletionBudget.spend 는 호출 전에 spent 를 올린다 — 실패한 첫 호출도 시도
        // 자체가 실제 사용량 1회다(제공자가 과금했을 수도 있다). 예약 2에서 1만 환불된다.
        assertThat(conversions.reconversionBudgetOf(conversionId))
            .withFailMessage("provider 실패인데 실제 사용량(1회)만큼만 남기고 환불되지 않았다")
            .isEqualTo(0 to 1)
        assertThat(creditRepository.releaseCalls).containsExactly(BigDecimal("0.1"))
        assertThat(creditRepository.consumeCalls).isEmpty()
    }

    @Test
    fun `unresolved important meaning releases credit but records both reconversion calls`() {
        val source = "만 18세 이상이 신청할 수 있습니다."
        val invalid = "만 18세 미만이 신청할 수 있습니다."
        val conversionId = seedDone(sourceText = source, easyText = source)
        val provider = FakeLlmProvider.replying(invalid, invalid)
        val ledger = RecordingLedger()
        val creditRepository = RecordingCreditRepository(balance = 10)

        assertThatThrownBy {
            service(provider, ledger = ledger, credits = CreditAccountService(creditRepository, enforced = true))
                .reconvert(owner, conversionId, 0, listOf(0), FINGERPRINT)
        }.isInstanceOf(ExternalServiceUnavailableException::class.java)
            .hasMessageNotContaining(source)
            .hasMessageNotContaining(invalid)

        assertThat(conversions.reconversionBudgetOf(conversionId)).isEqualTo(0 to 2)
        assertThat(creditRepository.releaseCalls).containsExactly(BigDecimal("0.1"))
        assertThat(creditRepository.consumeCalls).isEmpty()
        assertThat(ledger.appended.map { it.record.purpose })
            .containsExactly(LlmCallPurpose.RECONVERT, LlmCallPurpose.RECONVERT)
        assertThat(provider.calls.map { it.options.criticalRepair }).containsExactly(false, true)
    }

    @Test
    @DisplayName("동시 실행 한도 0 — 예약 전액 환불하고 LLM 을 부르지 않는다")
    fun `동시성 한도가 0이면 호출하지 않고 전액 환불한다`() {
        val conversionId = seedDone()
        val provider = FakeLlmProvider(listOf(reply(cleanText)))
        val creditRepository = RecordingCreditRepository(balance = 10)

        assertThatThrownBy {
            service(
                provider,
                concurrencyLimit = 0,
                credits = CreditAccountService(creditRepository, enforced = true),
            ).reconvert(owner, conversionId, 0, listOf(0), FINGERPRINT)
        }.isInstanceOf(ReconversionConcurrencyExhaustedException::class.java)

        assertThat(provider.calls).withFailMessage("동시성 한도 소진인데 LLM 을 호출했다").isEmpty()
        assertThat(conversions.reconversionBudgetOf(conversionId))
            .withFailMessage("동시성 한도 소진인데 예약이 전액 환불되지 않았다")
            .isEqualTo(0 to 0)
        assertThat(creditRepository.releaseCalls).containsExactly(BigDecimal("0.1"))
    }

    @Test
    @DisplayName("동시성 한도 1 — 먼저 permit 을 쥔 호출이 끝나기 전 두 번째 호출은 즉시 거절된다")
    fun `동시성 한도 1에서 두 번째 호출은 즉시 거절된다`() {
        val conversionA = seedDone()
        val conversionB = seedDone()
        val provider = BlockingLlmProvider()
        val svc = service(provider, concurrencyLimit = 1)
        val executor = Executors.newSingleThreadExecutor()

        try {
            val future =
                executor.submit<ReconvertUnitResult> {
                    svc.reconvert(owner, conversionA, 0, listOf(0), FINGERPRINT)
                }
            // A 가 permit 을 쥐고 provider.complete 안에서 블록할 때까지 기다린다.
            assertThat(provider.started.await(5, TimeUnit.SECONDS))
                .withFailMessage("스레드 A 가 5초 안에 provider.complete 에 진입하지 못했다")
                .isTrue()

            assertThatThrownBy {
                svc.reconvert(owner, conversionB, 0, listOf(0), FINGERPRINT)
            }.isInstanceOf(ReconversionConcurrencyExhaustedException::class.java)
            assertThat(conversions.reconversionBudgetOf(conversionB))
                .withFailMessage("B 는 permit 을 얻지 못했으니 예약이 전액 환불돼야 한다")
                .isEqualTo(0 to 0)

            provider.release.countDown()
            val result = future.get(5, TimeUnit.SECONDS)
            assertThat(result.llmCallsUsed).isEqualTo(1)
            assertThat(conversions.reconversionBudgetOf(conversionA)).isEqualTo(0 to 1)
        } finally {
            executor.shutdownNow()
        }
    }

    @Test
    @DisplayName("색인 범위 밖 — 422(InvalidInputException), LLM 을 부르지 않는다")
    fun `범위 밖 색인은 422다`() {
        val conversionId = seedDone()
        val provider = FakeLlmProvider(listOf(reply(cleanText)))

        assertThatThrownBy { service(provider).reconvert(owner, conversionId, 2, listOf(0), FINGERPRINT) }
            .isInstanceOf(InvalidInputException::class.java)
        assertThat(provider.calls).isEmpty()
        assertThat(conversions.reconversionBudgetOf(conversionId))
            .withFailMessage("범위 밖 색인인데 예산을 건드렸다")
            .isEqualTo(0 to 0)
    }

    @Test
    @DisplayName("완료 전 변환 — 409(ConflictException)")
    fun `완료 전이면 409다`() {
        val conversionId = seedDone(status = ConversionStatus.PROCESSING)
        val provider = FakeLlmProvider(listOf(reply(cleanText)))

        assertThatThrownBy { service(provider).reconvert(owner, conversionId, 0, listOf(0), FINGERPRINT) }
            .isInstanceOf(ConflictException::class.java)
        assertThat(provider.calls).isEmpty()
    }

    @Test
    @DisplayName("남의 변환 — 404(NotFoundException)")
    fun `남의 변환은 404다`() {
        val conversionId = seedDone()
        val provider = FakeLlmProvider(listOf(reply(cleanText)))

        assertThatThrownBy {
            service(provider).reconvert(UUID.randomUUID(), conversionId, 0, listOf(0), FINGERPRINT)
        }.isInstanceOf(NotFoundException::class.java)
        assertThat(provider.calls).isEmpty()
    }

    @Test
    @DisplayName("지문 형식 위반 — 422(InvalidInputException), LLM 을 부르지 않고 예산도 건드리지 않는다")
    fun `잘못된 지문 형식은 422다`() {
        val conversionId = seedDone()
        val provider = FakeLlmProvider(listOf(reply(cleanText)))

        assertThatThrownBy {
            service(provider).reconvert(owner, conversionId, 0, listOf(0), "not-a-valid-fingerprint")
        }.isInstanceOf(InvalidInputException::class.java)

        assertThat(provider.calls).withFailMessage("지문 형식 위반인데 LLM 을 호출했다").isEmpty()
        assertThat(conversions.reconversionBudgetOf(conversionId))
            .withFailMessage("지문 형식 위반인데 예산을 건드렸다")
            .isEqualTo(0 to 0)
    }

    @Test
    @DisplayName("대상 단위가 표 칸이면 프롬프트에 단위 단위 문장이 실린다 — P0-4 S8-2 B4")
    fun `표 칸 재변환은 구조 문장을 싣는다`() {
        val structure = SourceStructure(listOf(UnitKind.TABLE_CELL, UnitKind.BODY))
        val conversionId = seedDone(structure = structure)
        val provider = FakeLlmProvider(listOf(reply(cleanText)))

        service(provider).reconvert(owner, conversionId, 0, listOf(0), FINGERPRINT)

        assertThat(provider.calls).hasSize(1)
        assertThat(provider.calls[0].prompt.user).contains("이 문단은 표의 칸입니다")
        // 재변환은 단위 하나만 넘기므로 줄 번호·인용 구분자는 쓰지 않는다.
        assertThat(provider.calls[0].prompt.user).doesNotContain("째 줄")
    }

    @Test
    @DisplayName("대상 단위가 목록 항목이면 프롬프트에 단위 단위 문장이 실린다 — P0-4 S8-2 B4")
    fun `목록 항목 재변환은 구조 문장을 싣는다`() {
        val structure = SourceStructure(listOf(UnitKind.LIST_ITEM, UnitKind.BODY))
        val conversionId = seedDone(structure = structure)
        val provider = FakeLlmProvider(listOf(reply(cleanText)))

        service(provider).reconvert(owner, conversionId, 0, listOf(0), FINGERPRINT)

        assertThat(provider.calls[0].prompt.user).contains("이 문단은 목록 항목입니다")
    }

    @Test
    @DisplayName("대상 단위가 BODY 면 구조 절이 없다")
    fun `BODY 재변환은 구조 절이 없다`() {
        val structure = SourceStructure(listOf(UnitKind.BODY, UnitKind.TABLE_CELL))
        val conversionId = seedDone(structure = structure)
        val provider = FakeLlmProvider(listOf(reply(cleanText)))

        service(provider).reconvert(owner, conversionId, 0, listOf(0), FINGERPRINT)

        assertThat(provider.calls[0].prompt.user).doesNotContain("[구조]")
    }

    @Test
    @DisplayName("구조 컬럼이 없는 옛 문서(null)는 전부 BODY 로 읽어 구조 절이 없다")
    fun `구조가 null 이면 절이 없다`() {
        val conversionId = seedDone(structure = null)
        val provider = FakeLlmProvider(listOf(reply(cleanText)))

        service(provider).reconvert(owner, conversionId, 0, listOf(0), FINGERPRINT)

        assertThat(provider.calls[0].prompt.user).doesNotContain("[구조]")
    }

    @Test
    @DisplayName("R3 재변환은 첫 단위도 검증된 문맥으로 보고 전체 R3 설명 규칙을 쓴다")
    fun `첫 단위의 검증된 빈 문맥은 R3를 쓴다`() {
        val source = "$CONTEXT_SOURCE_0\n$CONTEXT_SOURCE_1"
        val conversionId = seedDone(sourceText = source, easyText = source)
        val provider = FakeLlmProvider(listOf(reply(CONTEXT_SOURCE_0)))

        service(provider, explanationVersion = ExplanationPromptVersion.R3)
            .reconvert(owner, conversionId, 0, listOf(0), FINGERPRINT)

        val system =
            provider.calls
                .single()
                .prompt.system
        assertThat(system).contains("첫 등장에만", "검수된 사전 정의")
        assertThat(system).doesNotContain("문서 전체에서 첫 등장인지 알 수 없으므로")
        assertThat(
            provider.calls
                .single()
                .prompt.user,
        ).doesNotContain("<$PRIOR_BODY_CONTEXT_TAG_NAME id=")
    }

    @Test
    @DisplayName("R3 재변환은 edited 본문의 신뢰 가능한 앞선 매핑만 문맥으로 재사용한다")
    fun `R3 재변환은 현재 검수본의 앞선 문맥을 싣는다`() {
        val source = "$CONTEXT_SOURCE_0\n$CONTEXT_SOURCE_1"
        val draft = "신청일은 2024년 3월 1일로 안내합니다.\n전화번호는 02-1234-5678입니다."
        val edited = "검수본: 신청일은 2024년 3월 1일입니다.\n검수본: 전화번호는 02-1234-5678입니다."
        val conversionId = seedDone(sourceText = source, easyText = draft, editedText = edited)
        val provider = FakeLlmProvider(listOf(reply(CONTEXT_SOURCE_1)))

        service(provider, explanationVersion = ExplanationPromptVersion.R3)
            .reconvert(owner, conversionId, 1, listOf(1), FINGERPRINT)

        assertThat(provider.calls).hasSize(1)
        assertThat(
            provider.calls
                .single()
                .prompt.user,
        ).contains(edited.substringBefore("\n"))
        assertThat(
            provider.calls
                .single()
                .prompt.user,
        ).doesNotContain(draft.substringBefore("\n"))
        assertThat(
            provider.calls
                .single()
                .prompt.user,
        ).contains("<$PRIOR_BODY_CONTEXT_TAG_NAME id=")
        assertThat(
            provider.calls
                .single()
                .prompt.system,
        ).contains("앞서쉬운글 구간은", "첫 등장에만", "검수된 사전 정의")
            .doesNotContain("문서 전체에서 첫 등장인지 알 수 없으므로")
    }

    @Test
    @DisplayName("R3 재변환은 대응이 LOW이면 부분 문맥으로 첫 등장을 추측하지 않는다")
    fun `모호한 현재 본문은 문맥 없이 보수적으로 재변환한다`() {
        val source = "첫 번째 안내입니다.\n두 번째 안내입니다."
        val currentBody = "검수자가 문장을 크게 고쳤습니다.\n다른 문장입니다."
        val conversionId = seedDone(sourceText = source, easyText = currentBody)
        val provider = FakeLlmProvider(listOf(reply("두 번째 안내입니다.")))

        service(provider, explanationVersion = ExplanationPromptVersion.R3)
            .reconvert(owner, conversionId, 1, listOf(1), FINGERPRINT)

        assertThat(provider.calls).hasSize(1)
        assertThat(
            provider.calls
                .single()
                .prompt.user,
        ).doesNotContain("$PRIOR_BODY_CONTEXT_TAG_NAME")
        assertThat(
            provider.calls
                .single()
                .prompt.system,
        ).contains("문서 전체에서 첫 등장인지 알 수 없으므로")
    }

    /**
     * 첫 호출을 블록해 permit 을 쥔 채로 붙잡아 두는 테스트 대역 — `FakeLlmProvider` 는
     * 큐 소진 시 즉시 던지거나 반환할 뿐 블록할 수 없어 진짜 동시성 시나리오를 못 만든다.
     */
    private class BlockingLlmProvider : LlmProvider {
        override val name = "fake"
        val started = CountDownLatch(1)
        val release = CountDownLatch(1)

        override fun complete(
            prompt: LlmPrompt,
            options: LlmOptions,
        ): LlmCompletion {
            started.countDown()
            release.await(5, TimeUnit.SECONDS)
            return LlmCompletion(
                text = "결과",
                provider = "fake",
                model = "fake-model",
                finishReason = LlmFinishReason.END_TURN,
            )
        }
    }

    private companion object {
        const val DEFAULT_BUDGET = 20
        const val DEFAULT_CONCURRENCY = 4
        val FINGERPRINT = "a".repeat(64)
        const val SOURCE_UNIT_0 = "금일 서류를 제출하십시오."
        const val SOURCE_UNIT_1 = "두 번째 줄입니다."
        const val CONTEXT_SOURCE_0 = "신청일은 2024년 3월 1일입니다."
        const val CONTEXT_SOURCE_1 = "전화번호는 02-1234-5678입니다."
    }
}
