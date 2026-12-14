package kr.easydoc.application.conversion

import kr.easydoc.core.exceptions.LlmProviderException
import kr.easydoc.core.llm.FakeLlmProvider
import kr.easydoc.core.llm.FakeLlmTurn
import kr.easydoc.core.llm.LlmCallOutcome
import kr.easydoc.core.llm.LlmCallPurpose
import kr.easydoc.core.llm.LlmOptions
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test

class MeaningPreservationTest {
    private val condition = "만 18세 이상이 신청할 수 있습니다."
    private val reversed = "만 18세 미만이 신청할 수 있습니다."

    @Test
    fun `same number with reversed threshold gets a critical repair and cannot be published`() {
        val provider =
            FakeLlmProvider(
                listOf(
                    FakeLlmTurn.Reply(reversed, model = "first", inputTokens = 10, outputTokens = 4),
                    FakeLlmTurn.Reply(reversed, model = "repair", inputTokens = 12, outputTokens = 6),
                ),
            )
        val result = ConvertDocumentUseCase(provider).convert(condition, options = LlmOptions(criticalRepair = true))

        val failure = result as ConversionResult.Failed
        assertThat(failure.kind).isEqualTo(ConversionFailureKind.MEANING_NOT_PRESERVED)
        assertThat(failure.kind.retryable).isFalse()
        assertThat(provider.calls.map { it.options.criticalRepair }).containsExactly(false, true)
        assertThat(failure.usage.llmCalls).isEqualTo(2)
        assertThat(failure.usage.inputTokens).isEqualTo(22)
        assertThat(failure.usage.outputTokens).isEqualTo(10)
        assertThat(failure.usage.calls.map { it.purpose })
            .containsExactly(LlmCallPurpose.CONVERT, LlmCallPurpose.REPAIR)
        assertThat(failure.usage.calls.map { it.model }).containsExactly("first", "repair")
        assertThat(failure.toString()).doesNotContain(reversed, condition)
    }

    @Test
    fun `restored threshold wins despite new style issue`() {
        val repaired = "$condition 결과가 보여지고 있습니다."
        val provider =
            FakeLlmProvider(
                listOf(FakeLlmTurn.Reply(reversed, model = "first"), FakeLlmTurn.Reply(repaired, model = "repair")),
            )
        val result = ConvertDocumentUseCase(provider).convert(condition) as ConversionResult.Converted

        assertThat(result.repaired).isTrue()
        assertThat(result.easyText.value).isEqualTo(repaired)
        assertThat(result.attribution.model).isEqualTo("repair")
        assertThat(provider.calls.map { it.options.criticalRepair }).containsExactly(false, true)
    }

    @Test
    fun `a candidate that adds a restriction leaves a safe draft and its attribution intact`() {
        val source = "신청할 수 있습니다. 올해 참석자는 20명입니다."
        val draft = "신청할 수 있습니다. 올해 참석자는 20명입니다. 뽑음 결과를 알려 드립니다."
        val candidate = "18세 이상만 신청할 수 있습니다. 올해 참석자는 20명입니다."
        val provider =
            FakeLlmProvider(
                listOf(FakeLlmTurn.Reply(draft, model = "first"), FakeLlmTurn.Reply(candidate, model = "repair")),
            )
        val result = ConvertDocumentUseCase(provider).convert(source) as ConversionResult.Converted

        assertThat(result.repaired).isFalse()
        assertThat(result.easyText.value).isEqualTo(draft)
        assertThat(result.attribution.model).isEqualTo("first")
        assertThat(result.usage.calls.map { it.model }).containsExactly("first", "repair")
        assertThat(provider.calls.map { it.options.criticalRepair }).containsExactly(false, false)
    }

    @Test
    fun `provider error during important repair blocks the unsafe draft and preserves the failed call`() {
        val provider =
            FakeLlmProvider(
                listOf(FakeLlmTurn.Reply("문의하세요."), FakeLlmTurn.Fail(LlmProviderException("provider error"))),
            )
        val result = ConvertDocumentUseCase(provider).convert("02-1234-5678로 문의하세요.") as ConversionResult.Failed

        assertThat(result.kind).isEqualTo(ConversionFailureKind.MEANING_NOT_PRESERVED)
        assertThat(result.usage.llmCalls).isEqualTo(2)
        assertThat(result.usage.calls.map { it.outcome })
            .containsExactly(LlmCallOutcome.COMPLETED, LlmCallOutcome.PROVIDER_ERROR)
        assertThat(provider.calls.map { it.options.criticalRepair }).containsExactly(false, true)
    }

    @Test
    fun `equivalent bullet cleanup alone uses one call without marking a paid repair`() {
        val source = "- 결과를 확인하세요.\n- 서류를 내세요."
        val provider = FakeLlmProvider.replying(source.replace("- ", "* "))

        val result = ConvertDocumentUseCase(provider).convert(source) as ConversionResult.Converted

        assertThat(result.easyText.value).isEqualTo(source)
        assertThat(result.repaired).isFalse()
        assertThat(provider.calls.map { it.options.criticalRepair }).containsExactly(false)
    }

    @Test
    fun `repair candidate can restore meaning and have equivalent bullets normalized locally`() {
        val source = "- 결과를 확인하세요.\n- 02-1234-5678로 문의하세요."
        val draft = "- 결과를 확인하세요.\n- 문의하세요."
        val provider = FakeLlmProvider.replying(draft, source.replace("- ", "* "))

        val result = ConvertDocumentUseCase(provider).convert(source) as ConversionResult.Converted

        assertThat(result.easyText.value).isEqualTo(source)
        assertThat(result.repaired).isTrue()
        assertThat(provider.calls.map { it.options.criticalRepair }).containsExactly(false, true)
    }

    @Test
    fun `splitting one bullet into two without changing content needs no paid repair`() {
        val source = "- 서류를 준비하세요. 결과를 확인하세요."
        val draft = "- 서류를 준비하세요.\n- 결과를 확인하세요."
        val provider = FakeLlmProvider.replying(draft)

        val result = ConvertDocumentUseCase(provider).convert(source) as ConversionResult.Converted

        assertThat(result.easyText.value).isEqualTo(draft)
        assertThat(result.repaired).isFalse()
        assertThat(provider.calls.map { it.options.criticalRepair }).containsExactly(false)
    }

    @Test
    fun `splitting a bullet still needs critical repair if a number changes`() {
        val source = "- 서류를 준비하세요. 참석자는 3명입니다."
        val repaired = "- 서류를 준비하세요.\n- 참석자는 3명입니다."
        val provider = FakeLlmProvider.replying(repaired.replace("3명", "2명"), repaired)

        val result = ConvertDocumentUseCase(provider).convert(source) as ConversionResult.Converted

        assertThat(result.easyText.value).isEqualTo(repaired)
        assertThat(result.repaired).isTrue()
        assertThat(provider.calls.map { it.options.criticalRepair }).containsExactly(false, true)
    }

    @Test
    fun `double passive alone uses one call in short and long documents`() {
        val passive = "안내문이 보여지고 있습니다."
        for (prefix in listOf("", "결과를 확인하세요. ".repeat(100))) {
            for (suffix in listOf(passive, "$passive 안내가 쓰여지고 있습니다.")) {
                val source = prefix + "결과를 안내합니다."
                val draft = prefix + suffix
                val provider = FakeLlmProvider.replying(draft)

                val result = ConvertDocumentUseCase(provider).convert(source) as ConversionResult.Converted

                assertThat(result.easyText.value).isEqualTo(draft)
                assertThat(result.usage.llmCalls).isEqualTo(1)
                assertThat(result.repaired).isFalse()
            }
        }
    }

    @Test
    fun `long text with one double passive still repairs an important omission`() {
        val source = "내용을 읽어 주세요. ".repeat(100) + "02-1234-5678로 문의하세요."
        val draft = source.replace("02-1234-5678로 문의하세요.", "결과가 보여지고 있습니다.")
        val provider = FakeLlmProvider.replying(draft, source)

        val result = ConvertDocumentUseCase(provider).convert(source) as ConversionResult.Converted

        assertThat(result.repaired).isTrue()
        assertThat(result.easyText.value).isEqualTo(source)
        assertThat(provider.calls.map { it.options.criticalRepair }).containsExactly(false, true)
    }
}
