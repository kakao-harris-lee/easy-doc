package kr.easydoc.application.conversion

/** 보정 채택 판정의 결과. */
data class RepairDecision(
    val accepted: Boolean,
    val originalIssueCount: Int,
    val candidateIssueCount: Int,
    val factsMissingBefore: Int,
    val factsMissingAfter: Int,
)

/**
 * 보정 결과는 사실·원문 표식·핵심 의미를 지켜야 한다. 사실이나 핵심 의미를 복원하면
 * 문체 지적이 늘어나도 채택할 수 있다. [source]는 실제 LLM 요청에 들어간 원문이다.
 */
fun decideRepairAdoption(
    original: String,
    candidate: String,
    source: String,
): RepairDecision = decideRepairAdoption(assessRepair(source, original), assessRepair(source, candidate))

internal fun decideRepairAdoption(
    before: RepairAssessment,
    after: RepairAssessment,
): RepairDecision {
    // A candidate must not restore one fact or risk category by breaking another.
    val noNewFactMissing = before.missingFacts.toSet().containsAll(after.missingFacts)
    val noNewMeaningRisk = before.meaningRisks.containsAll(after.meaningRisks)
    val restored =
        after.missingFacts.size < before.missingFacts.size || after.meaningRisks.size < before.meaningRisks.size
    val stylePreserved = after.styleIssues.size <= before.styleIssues.size
    return RepairDecision(
        accepted = noNewFactMissing && noNewMeaningRisk && !after.markerChanges && (restored || stylePreserved),
        originalIssueCount = before.styleIssues.size,
        candidateIssueCount = after.styleIssues.size,
        factsMissingBefore = before.missingFacts.size,
        factsMissingAfter = after.missingFacts.size,
    )
}
