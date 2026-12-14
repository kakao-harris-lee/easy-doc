package kr.easydoc.infrastructure.llm

import kr.easydoc.core.llm.LlmOptions
import kr.easydoc.core.llm.LlmPrompt
import java.math.BigDecimal
import java.nio.CharBuffer
import java.nio.charset.CharacterCodingException
import java.nio.charset.StandardCharsets

/** Above this input size, Luna and Terra apply long-context rates to the entire request. */
internal const val OPENAI_LONG_CONTEXT_INPUT_THRESHOLD: Int = 272_000

/** One invocation may use the repair model if its maximum estimated cost fits the configured cap. */
internal class OpenAiCriticalRepairPolicy(
    private val maxUsd: BigDecimal = BigDecimal.ZERO,
    pricing: TokenPricing? = null,
) {
    private val repairPricing = pricing?.takeIf { maxUsd.signum() > 0 && it.isStrictlyPositive() }

    fun selectModel(
        baseModel: String,
        prompt: LlmPrompt,
        options: LlmOptions,
    ): String {
        val rates =
            repairPricing?.takeIf {
                baseModel == DEFAULT_OPENAI_MODEL &&
                    options.criticalRepair &&
                    options.maxTokens <= OPENAI_TERRA_MAX_OUTPUT_TOKENS
            } ?: return baseModel
        val maximumCost =
            maxInputTokens(prompt)
                // A conservative estimate above the standard-price threshold cannot authorize Terra.
                ?.takeIf { it <= OPENAI_LONG_CONTEXT_INPUT_THRESHOLD }
                ?.let { inputTokens ->
                    rates.inputUsdPerMillionTokens
                        .multiply(inputTokens.toBigDecimal())
                        .add(rates.outputUsdPerMillionTokens.multiply(options.maxTokens.toBigDecimal()))
                        .movePointLeft(MILLION_SCALE)
                }
        return if (maximumCost != null && maximumCost <= maxUsd) OPENAI_TERRA_MODEL else baseModel
    }

    /** UTF-8 bytes bound the payload tokens. The extra allowance covers message framing. */
    private fun maxInputTokens(prompt: LlmPrompt): Long? =
        try {
            val encoder = StandardCharsets.UTF_8.newEncoder()
            encoder.encode(CharBuffer.wrap(prompt.system)).remaining().toLong() +
                encoder.encode(CharBuffer.wrap(prompt.user)).remaining() +
                INPUT_TOKEN_ALLOWANCE
        } catch (_: CharacterCodingException) {
            null
        }

    private companion object {
        const val MILLION_SCALE = 6
        const val INPUT_TOKEN_ALLOWANCE = 4_096
    }
}

/** Reserve against the highest configured rates the requested Terra alias can resolve to. */
internal fun terraRepairPricing(
    modelPricing: Map<String, TokenPricing>,
    defaultModelPricing: Map<String, TokenPricing>,
): TokenPricing? {
    val pricing = defaultModelPricing + modelPricing
    if (pricing[OPENAI_TERRA_MODEL]?.isStrictlyPositive() != true) return null
    val rates = pricing.filterKeys { modelPricingAlias(OPENAI_PROVIDER_NAME, it) == OPENAI_TERRA_MODEL }.values
    return TokenPricing(rates.maxOf { it.inputUsdPerMillionTokens }, rates.maxOf { it.outputUsdPerMillionTokens })
}

private fun TokenPricing.isStrictlyPositive(): Boolean =
    inputUsdPerMillionTokens.signum() > 0 && outputUsdPerMillionTokens.signum() > 0
