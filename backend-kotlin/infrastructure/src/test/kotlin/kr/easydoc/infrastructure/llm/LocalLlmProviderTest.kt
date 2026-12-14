package kr.easydoc.infrastructure.llm

import kr.easydoc.application.conversion.ConversionResult
import kr.easydoc.application.conversion.ConvertDocumentUseCase
import kr.easydoc.core.llm.LlmCallPurpose
import kr.easydoc.core.llm.LlmOptions
import kr.easydoc.core.llm.LlmPrompt
import kr.easydoc.core.privacy.ModelDraft
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.junit.jupiter.params.ParameterizedTest
import org.junit.jupiter.params.provider.ValueSource
import tools.jackson.databind.json.JsonMapper

class LocalLlmProviderTest {
    private val provider = LocalLlmProvider()

    @ParameterizedTest
    @ValueSource(
        strings = [
            "국민건강보험료를 납부하려면 48시간 안에 가까운 지사를 방문하세요.",
            "신청 기간은 3월 1일부터 3월 31일까지입니다.",
        ],
    )
    fun `변환의 핵심 보정에서 원문의 수치와 기한을 그대로 유지한다`(source: String) {
        val result = ConvertDocumentUseCase(provider).convert(source)

        assertThat(result).isInstanceOf(ConversionResult.Converted::class.java)
        val completed = result as ConversionResult.Converted
        assertThat(completed.repaired).isTrue()
        assertThat(completed.easyText.value).isEqualTo(source)
        assertThat(completed.usage.calls.map { it.purpose })
            .containsExactly(LlmCallPurpose.CONVERT, LlmCallPurpose.REPAIR)
    }

    @Test
    fun `일반 변환과 일반 보정에서는 계속 고정 결과를 반환한다`() {
        val source = "신청 기간은 3월 1일부터 3월 31일까지입니다."
        val conversion = LlmPrompt.forConversion(source)
        val repair = LlmPrompt.forRepair(stubDraft(), emptyList(), sourceText = source)

        assertThat(provider.complete(conversion).text).isEqualTo("오늘 서류를 내세요.")
        assertThat(provider.complete(repair).text).isEqualTo("오늘 서류를 내세요.")
        assertThat(provider.complete(conversion, LlmOptions(criticalRepair = true)).text)
            .isEqualTo("오늘 서류를 내세요.")
    }

    @Test
    fun `핵심 보정의 대역 응답은 구조나 앞선 문맥 없이 원문만 사용한다`() {
        val source = "48시간 이내에 서류를 제출하세요."
        val earlier = "앞 문단의 내용입니다."
        val draft = stubDraft()
        val prompt =
            LlmPrompt.forRepair(
                draft,
                emptyList(),
                structureSection = "[가상 구조]",
                sourceText = source,
                priorBodyContext = earlier,
            )

        assertThat(provider.complete(prompt, LlmOptions(criticalRepair = true)).text).isEqualTo(source)
        assertThat(prompt.toString()).doesNotContain(source, earlier, draft.value, "[가상 구조]")
        val mapper = JsonMapper.builder().build()
        val wire = mapper.readTree(mapper.writeValueAsString(prompt))
        assertThat(wire.size()).isEqualTo(2)
        assertThat(wire.path("system").asString()).isEqualTo(prompt.system)
        assertThat(wire.path("user").asString()).isEqualTo(prompt.user)
    }

    private fun stubDraft(): ModelDraft =
        (ConvertDocumentUseCase(provider).convert("서류를 제출하세요.") as ConversionResult.Converted).easyText
}
