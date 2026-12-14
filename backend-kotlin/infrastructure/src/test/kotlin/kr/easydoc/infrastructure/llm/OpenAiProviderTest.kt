package kr.easydoc.infrastructure.llm

import kr.easydoc.core.easyread.DocumentIdGenerator
import kr.easydoc.core.exceptions.ConfigurationException
import kr.easydoc.core.exceptions.LlmProviderException
import kr.easydoc.core.llm.LlmFinishReason
import kr.easydoc.core.llm.LlmOptions
import kr.easydoc.core.llm.LlmPrompt
import kr.easydoc.core.security.Secret
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.AfterEach
import org.junit.jupiter.api.BeforeEach
import org.junit.jupiter.api.DisplayName
import org.junit.jupiter.api.Test
import tools.jackson.databind.json.JsonMapper
import java.math.BigDecimal

class OpenAiProviderTest {
    private lateinit var server: StubLlmServer
    private val json = JsonMapper.builder().build()

    @BeforeEach
    fun start() {
        server = StubLlmServer()
    }

    @AfterEach
    fun stop() {
        server.close()
    }

    @Test
    @DisplayName("Responses API에 저장 비활성화와 문서 본문을 전송한다")
    fun `요청 계약을 지킨다`() {
        server.replyWith(body = successBody())

        provider().complete(conversionPrompt(), LlmOptions(maxTokens = 4_096))

        val request = server.singleRequest()
        assertThat(request.method).isEqualTo("POST")
        assertThat(request.path).isEqualTo("/v1/responses")
        assertThat(request.header("authorization")).isEqualTo("Bearer $TEST_API_KEY")
        assertThat(request.header("content-type")).contains("application/json")

        val body = json.readTree(request.body)
        assertThat(body.path("model").stringValue("")).isEqualTo("gpt-6-luna")
        assertThat(body.path("instructions").stringValue("")).contains("[변환 규칙]")
        assertThat(body.path("input").stringValue("")).contains("신청자")
        assertThat(body.path("max_output_tokens").asInt()).isEqualTo(4_096)
        assertThat(body.path("store").asBoolean()).isFalse()
        assertThat(body.path("reasoning").path("effort").stringValue("")).isEqualTo("medium")
        assertThat(body.path("prompt_cache_options").path("mode").stringValue("")).isEqualTo("explicit")
    }

    @Test
    fun `4-1 keeps its nonreasoning request without cache options`() {
        server.replyWith(body = successBody())
        OpenAiProvider(settings().copy(model = "gpt-4.1")).complete(conversionPrompt())

        val body = json.readTree(server.singleRequest().body)
        assertThat(body.path("model").stringValue("")).isEqualTo("gpt-4.1")
        assertThat(body.has("reasoning")).isFalse()
        assertThat(body.has("prompt_cache_options")).isFalse()
    }

    @Test
    fun `only an authorized repair within the exact worst case budget selects Terra`() {
        server.replyWith(body = successBody())
        val prompt = conversionPrompt()
        val maxInputTokens = prompt.system.toByteArray().size + prompt.user.toByteArray().size + 4_096
        val policy =
            OpenAiCriticalRepairPolicy(
                maxUsd = BigDecimal(maxInputTokens + 2).movePointLeft(6),
                pricing = TokenPricing(BigDecimal.ONE, BigDecimal("2")),
            )
        val provider = OpenAiProvider(settings(), policy)

        provider.complete(prompt, LlmOptions(maxTokens = 1))
        provider.complete(prompt, LlmOptions(maxTokens = 1, criticalRepair = true))
        provider.complete(prompt, LlmOptions(maxTokens = 2, criticalRepair = true))

        val bodies = server.received.map { json.readTree(it.body) }
        assertThat(bodies.map { it.path("model").stringValue("") })
            .containsExactly("gpt-6-luna", "gpt-6.1-terra", "gpt-6-luna")
        assertThat(bodies[1].path("max_output_tokens").asInt()).isEqualTo(1)
        assertThat(bodies[1].path("prompt_cache_options").path("mode").stringValue("")).isEqualTo("explicit")
    }

    @Test
    fun `repair stays on Luna when the conservative input exceeds the standard price threshold`() {
        val standardLimit = 272_000
        val framing = LlmPrompt.forJudge("", "", emptyList())
        val sourceSize = standardLimit - framing.system.toByteArray().size - framing.user.toByteArray().size - 4_096
        val atLimit = LlmPrompt.forJudge("a".repeat(sourceSize), "", emptyList())
        val aboveLimit = LlmPrompt.forJudge("a".repeat(sourceSize + 1), "", emptyList())
        val policy = OpenAiCriticalRepairPolicy(BigDecimal.ONE, TokenPricing(BigDecimal.ONE, BigDecimal.ONE))
        val repair = LlmOptions(maxTokens = 1, criticalRepair = true)

        assertThat(policy.selectModel("gpt-6-luna", atLimit, repair)).isEqualTo("gpt-6.1-terra")
        assertThat(policy.selectModel("gpt-6-luna", aboveLimit, repair)).isEqualTo("gpt-6-luna")
    }

    @Test
    fun `repair falls back to the selected model when the cap or a positive Terra price is missing`() {
        server.replyWith(body = successBody())
        val prompt = conversionPrompt()
        val repair = LlmOptions(maxTokens = 1, criticalRepair = true)
        val positivePricing = TokenPricing(BigDecimal.ONE, BigDecimal.ONE)
        OpenAiProvider(settings(), OpenAiCriticalRepairPolicy(BigDecimal.ZERO, positivePricing))
            .complete(prompt, repair)
        OpenAiProvider(settings(), OpenAiCriticalRepairPolicy(BigDecimal.ONE, null)).complete(prompt, repair)
        val zeroInputPricing = TokenPricing(BigDecimal.ZERO, BigDecimal.ONE)
        OpenAiProvider(settings(), OpenAiCriticalRepairPolicy(BigDecimal.ONE, zeroInputPricing))
            .complete(prompt, repair)
        val custom = settings().copy(model = "gpt-4.1")
        OpenAiProvider(custom, OpenAiCriticalRepairPolicy(BigDecimal.ONE, positivePricing)).complete(prompt, repair)

        assertThat(server.received.map { json.readTree(it.body).path("model").stringValue("") })
            .containsExactly("gpt-6-luna", "gpt-6-luna", "gpt-6-luna", "gpt-4.1")
    }

    @Test
    fun `provider does not retry a failed Terra request`() {
        server.replyWith(status = 429, body = """{"error":{"message":"busy"}}""")
        val pricing = TokenPricing(BigDecimal.ONE, BigDecimal.ONE)
        val provider = OpenAiProvider(settings(), OpenAiCriticalRepairPolicy(BigDecimal.ONE, pricing))

        assertThatThrownBy { provider.complete(conversionPrompt(), LlmOptions(maxTokens = 1, criticalRepair = true)) }
            .isInstanceOf(LlmProviderException::class.java)

        val body = json.readTree(server.singleRequest().body)
        assertThat(body.path("model").stringValue("")).isEqualTo("gpt-6.1-terra")
    }

    @Test
    fun `추론 강도를 Responses API로 전달한다`() {
        server.replyWith(body = successBody())
        OpenAiProvider(settings().copy(model = "gpt-5.6-sol", effort = OpenAiEffort.HIGH))
            .complete(conversionPrompt())

        val body = json.readTree(server.singleRequest().body)
        assertThat(body.path("reasoning").path("effort").stringValue("")).isEqualTo("high")
        assertThat(body.path("store").asBoolean()).isFalse()
        assertThat(body.path("prompt_cache_options").path("mode").stringValue("")).isEqualTo("explicit")
    }

    @Test
    @DisplayName("Responses API 응답을 공통 완료 타입으로 변환한다")
    fun `응답을 매핑한다`() {
        server.replyWith(body = successBody())

        val completion = provider().complete(conversionPrompt())

        assertThat(completion.text).isEqualTo("쉬운 글 결과입니다.")
        assertThat(completion.provider).isEqualTo(OPENAI_PROVIDER_NAME)
        assertThat(completion.model).isEqualTo("gpt-4.1-2026-01-01")
        assertThat(completion.inputTokens).isEqualTo(123)
        assertThat(completion.outputTokens).isEqualTo(45)
        assertThat(completion.finishReason).isEqualTo(LlmFinishReason.END_TURN)
    }

    @Test
    @DisplayName("max_output_tokens로 미완료된 응답은 잘림으로 매핑한다")
    fun `출력 상한을 매핑한다`() {
        server.replyWith(
            body =
                successBody(
                    status = "incomplete",
                    incompleteReason = "max_output_tokens",
                ),
        )

        assertThat(provider().complete(conversionPrompt()).finishReason)
            .isEqualTo(LlmFinishReason.MAX_TOKENS)
    }

    @Test
    @DisplayName("API 키가 없으면 외부 요청 전에 실패한다")
    fun `키 미설정을 거절한다`() {
        val provider = OpenAiProvider(settings().copy(apiKey = Secret.EMPTY))

        assertThatThrownBy { provider.complete(conversionPrompt()) }
            .isInstanceOf(ConfigurationException::class.java)
        assertThat(server.received).isEmpty()
    }

    @Test
    @DisplayName("벤더 오류 본문과 API 키를 예외에 노출하지 않는다")
    fun `오류를 안전하게 매핑한다`() {
        server.replyWith(status = 429, body = """{"error":{"message":"$TEST_API_KEY 오류가 발생했습니다"}}""")

        assertThatThrownBy { provider().complete(conversionPrompt()) }
            .isInstanceOf(LlmProviderException::class.java)
            .hasMessageContaining("openai 호출 실패")
            .hasMessageNotContaining(TEST_API_KEY)
    }

    private fun provider(): OpenAiProvider = OpenAiProvider(settings())

    private fun settings(): OpenAiSettings =
        OpenAiSettings(
            apiKey = Secret(TEST_API_KEY),
            baseUrl = server.baseUrl,
        )

    private fun conversionPrompt(): LlmPrompt =
        LlmPrompt.forConversion(
            "신청자 님께 안내드립니다.",
            DocumentIdGenerator { "0123456789ab" },
        )

    private fun successBody(
        status: String = "completed",
        incompleteReason: String? = null,
    ): String {
        val incomplete = incompleteReason?.let { """, "incomplete_details":{"reason":"$it"}""" }.orEmpty()
        return """
            {
              "id": "resp_stub",
              "status": "$status",
              "model": "gpt-4.1-2026-01-01",
              "output": [{
                "type": "message",
                "content": [{"type": "output_text", "text": "쉬운 글 결과입니다."}]
              }],
              "usage": {"input_tokens": 123, "output_tokens": 45}
              $incomplete
            }
            """.trimIndent()
    }

    private companion object {
        const val TEST_API_KEY = "sk-openai-test-DO-NOT-LEAK-0123456789"
    }
}
