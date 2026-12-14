package kr.easydoc.infrastructure.llm

import kr.easydoc.core.exceptions.LlmProviderException
import kr.easydoc.core.llm.LlmCompletion
import kr.easydoc.core.llm.LlmOptions
import kr.easydoc.core.llm.LlmPrompt
import kr.easydoc.core.llm.LlmProvider
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.DisplayName
import org.junit.jupiter.api.Test
import java.math.BigDecimal

class MetricsLlmProviderDecoratorTest {
    @Test
    @DisplayName("delegate 응답에 지연과 설정 기반 예상 비용을 더하고 관측값을 전달한다")
    fun `성공 호출을 측정한다`() {
        val observations = mutableListOf<LlmCallObservation>()
        val times = ArrayDeque(listOf(1_000_000L, 26_000_000L))
        val decorator =
            MetricsLlmProviderDecorator(
                delegate = successfulProvider(inputTokens = 1_000_000, outputTokens = 500_000),
                pricing =
                    LlmPriceCatalog(
                        configuredPricing = TokenPricing(BigDecimal("2.00"), BigDecimal("8.00")),
                        defaultPricedModel = "gpt-test",
                    ),
                observer = LlmCallObserver(observations::add),
                nanoTime = times::removeFirst,
            )

        val completion = decorator.complete(prompt())

        assertThat(completion.latencyMs).isEqualTo(25)
        assertThat(completion.estimatedCostUsd).isEqualByComparingTo("6.00")
        assertThat(observations.single())
            .usingRecursiveComparison()
            .isEqualTo(
                LlmCallObservation(
                    provider = "openai",
                    model = "gpt-test",
                    latencyMs = 25,
                    inputTokens = 1_000_000,
                    outputTokens = 500_000,
                    estimatedCostUsd = BigDecimal("6.00"),
                    outcome = LlmCallOutcome.SUCCESS,
                ),
            )
    }

    @Test
    @DisplayName("가격이 미설정이어도 지연은 측정하고 비용은 추정하지 않는다")
    fun `가격 미설정을 구분한다`() {
        val times = ArrayDeque(listOf(0L, 5_000_000L))
        val decorator =
            MetricsLlmProviderDecorator(
                delegate = successfulProvider(inputTokens = 10, outputTokens = 20),
                nanoTime = times::removeFirst,
            )

        val completion = decorator.complete(prompt())

        assertThat(completion.latencyMs).isEqualTo(5)
        assertThat(completion.estimatedCostUsd).isNull()
        assertThat(completion.pricingInputUsdPerMtok).isNull()
        assertThat(completion.pricingOutputUsdPerMtok).isNull()
    }

    @Test
    @DisplayName("모델별 단가가 있으면 응답 model 로 찾아 그 단가로 계산하고 스냅샷을 채운다")
    fun `모델별 단가를 우선한다`() {
        val times = ArrayDeque(listOf(0L, 1_000_000L))
        val decorator =
            MetricsLlmProviderDecorator(
                delegate = successfulProvider(inputTokens = 1_000_000, outputTokens = 1_000_000, model = "gpt-test"),
                pricing =
                    LlmPriceCatalog(
                        modelPricing = mapOf("gpt-test" to TokenPricing(BigDecimal("2.00"), BigDecimal("10.00"))),
                        configuredPricing = TokenPricing(BigDecimal("999.00"), BigDecimal("999.00")),
                        defaultPricedModel = "gpt-test",
                        defaultModelPricing = mapOf("gpt-test" to TokenPricing(BigDecimal.ONE, BigDecimal.ONE)),
                    ),
                nanoTime = times::removeFirst,
            )

        val completion = decorator.complete(prompt())

        assertThat(completion.estimatedCostUsd).isEqualByComparingTo("12.00")
        assertThat(completion.pricingInputUsdPerMtok).isEqualByComparingTo("2.00")
        assertThat(completion.pricingOutputUsdPerMtok).isEqualByComparingTo("10.00")
    }

    @Test
    fun `다른 모델에는 기본 모델 단가를 적용하지 않는다`() {
        val model = "gpt-6.1-terra-2026-12-01"
        val decorator =
            MetricsLlmProviderDecorator(
                delegate = successfulProvider(inputTokens = 1_000_000, outputTokens = 0, model = model),
                pricing =
                    LlmPriceCatalog(
                        configuredPricing = TokenPricing(BigDecimal("3.00"), BigDecimal("15.00")),
                        defaultPricedModel = "gpt-6-luna",
                    ),
            )

        val completion = decorator.complete(prompt())

        assertThat(completion.estimatedCostUsd).isNull()
        assertThat(completion.pricingInputUsdPerMtok).isNull()
        assertThat(completion.pricingOutputUsdPerMtok).isNull()
    }

    @Test
    fun `Terra 스냅샷 모델명과 해당 단가를 기록한다`() {
        val model = "gpt-6.1-terra-2026-12-01"
        val terraRate = TokenPricing(BigDecimal("7.00"), BigDecimal("21.00"))
        val decorator =
            MetricsLlmProviderDecorator(
                delegate = successfulProvider(inputTokens = 1_000_000, outputTokens = 1_000_000, model = model),
                pricing =
                    LlmPriceCatalog(
                        configuredPricing = TokenPricing(BigDecimal("3.00"), BigDecimal("15.00")),
                        defaultPricedModel = "gpt-6-luna",
                        defaultModelPricing = mapOf("gpt-6.1-terra" to terraRate),
                    ),
            )

        val completion = decorator.complete(prompt())

        assertThat(completion.model).isEqualTo(model)
        assertThat(completion.estimatedCostUsd).isEqualByComparingTo("45.50")
        assertThat(completion.pricingInputUsdPerMtok).isEqualByComparingTo("14.00")
        assertThat(completion.pricingOutputUsdPerMtok).isEqualByComparingTo("31.50")
    }

    @Test
    fun `설정한 기본 모델의 스냅샷은 운영자 단가를 우선한다`() {
        val model = "gpt-6-luna-2026-12-01"
        val decorator =
            MetricsLlmProviderDecorator(
                delegate = successfulProvider(inputTokens = 1_000_000, outputTokens = 1_000_000, model = model),
                pricing =
                    LlmPriceCatalog(
                        configuredPricing = TokenPricing(BigDecimal("3.00"), BigDecimal("15.00")),
                        defaultPricedModel = "gpt-6-luna",
                        defaultModelPricing = mapOf("gpt-6-luna" to TokenPricing(BigDecimal.ONE, BigDecimal.ONE)),
                    ),
            )

        val completion = decorator.complete(prompt())

        assertThat(completion.model).isEqualTo(model)
        assertThat(completion.estimatedCostUsd).isEqualByComparingTo("18.00")
    }

    @Test
    fun `공식 장문 단가는 Luna와 Terra의 272000 토큰 초과에만 적용한다`() {
        val baseRate = TokenPricing(BigDecimal("2"), BigDecimal("4"))
        val defaults = mapOf("gpt-6-luna" to baseRate, "gpt-6.1-terra" to baseRate, "gpt-4.1" to baseRate)
        val catalog = LlmPriceCatalog(defaultModelPricing = defaults)
        val explicitCatalog = LlmPriceCatalog(modelPricing = defaults, defaultModelPricing = defaults)
        val models = listOf("gpt-6-luna", "gpt-6-luna-2026-12-01", "gpt-6.1-terra", "gpt-6.1-terra-2026-12-01")

        models.forEach { model ->
            val atLimit = LlmCompletion("결과", "openai", model, inputTokens = 272_000, outputTokens = 1)
            val aboveLimit = atLimit.copy(inputTokens = 272_001)
            assertThat(catalog.resolve(atLimit)).isEqualTo(baseRate)
            val longRate = requireNotNull(catalog.resolve(aboveLimit))
            assertThat(longRate.inputUsdPerMillionTokens).isEqualByComparingTo("4")
            assertThat(longRate.outputUsdPerMillionTokens).isEqualByComparingTo("6")
            assertThat(explicitCatalog.resolve(aboveLimit)).isEqualTo(baseRate)
        }

        val otherModel = LlmCompletion("결과", "openai", "gpt-4.1", inputTokens = 272_001, outputTokens = 1)
        assertThat(catalog.resolve(otherModel)).isEqualTo(baseRate)
    }

    @Test
    @DisplayName("실패도 지연과 outcome만 기록하고 원래 예외를 다시 던진다")
    fun `실패 호출을 측정한다`() {
        val failure = LlmProviderException("openai 호출 실패")
        val observations = mutableListOf<LlmCallObservation>()
        val times = ArrayDeque(listOf(10_000_000L, 13_000_000L))
        val decorator =
            MetricsLlmProviderDecorator(
                delegate =
                    object : LlmProvider {
                        override val name = "openai"

                        override fun complete(
                            prompt: LlmPrompt,
                            options: LlmOptions,
                        ): LlmCompletion = throw failure
                    },
                observer = LlmCallObserver(observations::add),
                nanoTime = times::removeFirst,
            )

        assertThatThrownBy { decorator.complete(prompt()) }.isSameAs(failure)
        assertThat(observations.single().outcome).isEqualTo(LlmCallOutcome.FAILURE)
        assertThat(observations.single().latencyMs).isEqualTo(3)
        assertThat(observations.single().model).isNull()
    }

    private fun successfulProvider(
        inputTokens: Int,
        outputTokens: Int,
        model: String = "gpt-test",
    ): LlmProvider =
        object : LlmProvider {
            override val name = "openai"

            override fun complete(
                prompt: LlmPrompt,
                options: LlmOptions,
            ) = LlmCompletion(
                text = "결과",
                provider = name,
                model = model,
                inputTokens = inputTokens,
                outputTokens = outputTokens,
            )
        }

    private fun prompt() = AnthropicTestSupport.conversionPrompt("본문")
}
