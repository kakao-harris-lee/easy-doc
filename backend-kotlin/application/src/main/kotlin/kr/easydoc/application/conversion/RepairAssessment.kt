package kr.easydoc.application.conversion

import kr.easydoc.core.easyread.CriticalMeaningRisk
import kr.easydoc.core.easyread.FactIssue
import kr.easydoc.core.easyread.FactKind
import kr.easydoc.core.easyread.SentenceIssue
import kr.easydoc.core.easyread.StyleRuleKind
import kr.easydoc.core.easyread.checkRepairStyle
import kr.easydoc.core.easyread.criticalMeaningRisks
import kr.easydoc.core.easyread.findMissingFacts
import kr.easydoc.core.easyread.hasMarkerChanges
import kr.easydoc.core.easyread.isPresentationOnlyMarkerExpansion

internal class RepairAssessment(
    val styleIssues: List<SentenceIssue>,
    val missingFacts: List<FactIssue>,
    val meaningRisks: Set<CriticalMeaningRisk>,
    val markerChanges: Boolean,
) {
    val blocksPublication: Boolean
        get() = meaningRisks.isNotEmpty() || missingFacts.any { it.kind in IMPORTANT_FACT_KINDS }

    // Double-passive wording still informs adoption, but only a gloss collision triggers a style repair.
    fun needsRepair(): Boolean =
        markerChanges || missingFacts.isNotEmpty() || meaningRisks.isNotEmpty() ||
            styleIssues.any { it.kind == StyleRuleKind.GLOSS_COLLISION }
}

internal fun assessRepair(
    source: String,
    body: String,
): RepairAssessment =
    RepairAssessment(
        styleIssues = checkRepairStyle(source, body).issues,
        missingFacts = findMissingFacts(source, body),
        meaningRisks = criticalMeaningRisks(source, body),
        markerChanges = hasMarkerChanges(source, body) && !isPresentationOnlyMarkerExpansion(source, body),
    )

private val IMPORTANT_FACT_KINDS =
    setOf(FactKind.NUMBER, FactKind.PHONE, FactKind.TIME, FactKind.DATE, FactKind.AMOUNT, FactKind.PERCENT)
