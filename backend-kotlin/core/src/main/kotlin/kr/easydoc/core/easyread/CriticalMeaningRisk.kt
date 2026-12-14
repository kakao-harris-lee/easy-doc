package kr.easydoc.core.easyread

import java.text.Normalizer

/** A policy difference detected without including any text or personal data in the result. */
enum class CriticalMeaningRisk {
    NUMERIC_BOUNDARY,
    ELIGIBILITY,
    EXCEPTION,
    DEADLINE,
    INTRODUCED_NUMERIC_CONDITION,
}

/**
 * Compares explicit policy wording in Korean. The caller separately checks changed or missing factual values.
 *
 * Recognizes numeric limits, eligibility statements, exceptions and deadlines attached to explicit actions.
 * Coverage is limited to the explicit wording recognized by the rules below.
 */
fun criticalMeaningRisks(
    source: String,
    draft: String,
): Set<CriticalMeaningRisk> {
    if (source == draft) return emptySet()
    val original = PolicyEvidence(source)
    val rewritten = PolicyEvidence(draft)
    return buildSet {
        if (original.hasChangedLimits(rewritten)) add(CriticalMeaningRisk.NUMERIC_BOUNDARY)
        if (!rewritten.eligibility.containsAll(original.eligibility) ||
            !original.explicitEligibility.containsAll(rewritten.explicitEligibility)
        ) {
            add(CriticalMeaningRisk.ELIGIBILITY)
        }
        if (!rewritten.exceptionCandidates.containsAll(original.exceptions) ||
            !original.exceptionCandidates.containsAll(rewritten.explicitExceptions)
        ) {
            add(CriticalMeaningRisk.EXCEPTION)
        }
        if (original.deadlines.any { !rewritten.keepsDeadline(it) }) add(CriticalMeaningRisk.DEADLINE)
        if (rewritten.thresholds.any { it.first !in original.thresholdIdentities } ||
            rewritten.deadlines.any(original::introducesDeadline)
        ) {
            add(CriticalMeaningRisk.INTRODUCED_NUMERIC_CONDITION)
        }
    }
}

private const val MAX_POLICY_CLAUSE = 512
private const val ACTION_CONTEXT = 76
private const val POLICY_WINDOW_STEP = MAX_POLICY_CLAUSE - 2 * ACTION_CONTEXT
private const val UNSPECIFIED_DEADLINE = "deadline"
private const val UNRESTRICTED_APPLICANTS = "unrestricted-applicants"
private const val ARABIC = """\d{1,14}(?:,\d{3}){0,4}(?:\.\d{1,6})?"""
private const val NATIVE = "한|하나|두|둘|세|셋|네|넷|다섯|여섯|일곱|여덟|아홉|열"
private const val MONEY = """(?:(?:\d{1,14}(?:,\d{3}){0,4})?\h*[억만천백십]\h*){1,6}원"""
private const val UNIT = "퍼센트|프로(?!젝트|그램|세스)|%|개월|달|시간|원|살|세|명|개|회|번|건|부|일|주"
private const val RELATION =
    "이상|이하|미만|미달|초과|이내|부터|까지|안에|되기\\h*전(?:까지)?|" +
        "넘지\\h*않|넘지\\h*못|미치지\\h*않|되지\\h*않|작거나\\h*같|적거나\\h*같|크거나\\h*같|많거나\\h*같|" +
        "보다\\h*(?:많|크|높|적|작|낮)|넘(?!지)|적은|작은|낮은"
private const val LEADING_LIMIT = "최대한|최소한|최대|최소|적어도|기껏해야"
private const val LIMIT_SUBJECT = """(?:지원\h*금액|지원액|지원금|금액|기간)(?:은|는|이|가|:)?"""
private val NUMERIC_LIMIT =
    Regex(
        """(?<![\d,])(?:(?<minimum>$LEADING_LIMIT)(?:\h+$LIMIT_SUBJECT)?\h*)?""" +
            """(?<fact>$MONEY|(?:$ARABIC|(?<![가-힣])$NATIVE)\h*(?:$UNIT))""" +
            """\h*(?:[이가을를]\h+)?(?<relation>$RELATION)?""",
    )
private val LIMIT_UNIT = Regex("""($UNIT)$""")
private val NOW_OR_ELIGIBLE =
    Regex(
        """신청\h*(?:자격|대상|(?:이\h*)?가능|할\h*수)|(?:지원|참여|이용|모집)\h*(?:대상(?:자)?|자격)(?![가-힣])""" +
            """|대상(?:은|이에요|입니다|에\h*해당)""",
    )
private val ACTION = Regex("""방문\h*신청|신청|접수|제출|도착|작성|지원|지급|선정|참여|이용|서류를\h*내|서류를\h*보내""")
private val ACTION_OUTCOME = Regex("""가능(?!성)|불가|(?:할|받을)\h*수\h*(?:있|없)|제외|금지""")
private val DEADLINE_ACTION = Regex("""방문\h*신청|신청|접수|제출|도착|작성|문의|서류를\h*내|서류를\h*보내|기한|마감""")
private val DEADLINE_CUE = Regex("""기한|마감|최종일|종료일|마지막\h*날""")
private val DATE =
    Regex(
        """(?<!\d)(?:(?:\d{4}\h*년\h*)?\d{1,2}\h*월\h*\d{1,2}\h*일""" +
            """|\d{4}[./-]\h*\d{1,2}[./-]\h*\d{1,2})(?!\d)""",
    )
private val DURATION = Regex("""(?<!\d)($ARABIC)\h*(일|주|개월|달|시간)(?=\h*(?:이내|안에|전까지))""")
private val DATE_UNIT_SPACE = Regex("""\h+([년월일])""")
private val DEADLINE_TAIL = Regex("""^\h*(?:[.])?\h*(전\h*까지|전|까지|이내|안에|부터|이후|뒤|후)""")
private val CLAUSE_END =
    Regex(
        """\R|[!?;。！？※▸]|\.(?=\h*(?:[가-힣A-Za-z]|\R|$))|(?<!\d)\.(?=\h+\d)""" +
            """|(?<=\S)-(?=\h+[가-힣])|(?<=\h)(?:\*|\d{1,2}\))(?=\h+[가-힣])""",
    )
private val HEADING = Regex("""^[\h#*]*(?:신청|지원|모집|참여|이용)?\h*(?:대상(?:자)?|자격|조건)\h*[:：]?\h*$""")
private val EXCLUSION_HEADING = Regex("""^[\h#*(]*제외\h*대상(?:자)?[\h):：]*$""")
private val OTHER_HEADING =
    Regex(
        """^[\h#*]*(?:제출\h*서류|신청\h*방법|문의(?:처)?|기한|기간|참고|신청\h*기간|선정\h*기준""" +
            """|서비스\h*(?:내용|요약)|지원\h*내용|근거\h*법령|구비\h*서류)\h*[:：]?\h*$""",
    )
private val EXCEPTION_MARKER = Regex("""(?:^|[\s,(])(?:다만|단\h*[,，]|예외로|예외는|예외적으로)|제외|불가|금지""")
private val DENIAL =
    Regex(
        """불가|금지|제외|수\h*(?:는\h*)?없|(?:못|안)\h*(?:하|해|합|받)|허용하지\h*않""" +
            """|(?:지원|신청|접수|이용|선정|지급)하지\h*않(?!도록|기|는|은|으면|더라도)""",
    )
private val NEGATED_DENIAL = Regex("""(?:제외|금지)(?:하지\h*않|되지\h*않)|불가하지\h*않""")
private val CONDITION = Regex("""(?:않|없)(?:(?:는|은)\h*(?:경우|때|사람)|을\h*(?:경우|때)|으면)|(?:하는|한|인)\h*경우""")
private val NEGATIVE_CASE = Regex("""(?:하지|지)\h*않|(?:없)(?:는|으면|을)|미등록|미제출|미납|불성실""")
private val RESTRICTED =
    Regex(
        """해당자만|해당하는\h*(?:분|사람)만|한(?:해서|하여|해)|한정""" +
            """|[가-힣](?:에게)?만(?=입니다|이에요|\h+(?:신청|지원|접수|참여|이용))""",
    )
private val AND = Regex("""그리고|동시에|둘\h*다|모두\h*(?:에|충족|해당|맞)|(?:충족|해당)\h*해야""")
private val OR = Regex("""또는|혹은|중\h*(?:하나|한\h*가지)|중(?:에서)?\h*어느\h*하나""")
private val REQUIRED = Regex("""(?:이어야|여야|해야|되어야|돼야|필요해|필요합|필수)""")
private val UNIVERSAL_ELIGIBILITY = Regex("""누구나|모든\h*(?:사람|신청자|지원자)""")
private val CONDITIONAL_PERMISSION =
    Regex("""(?:해당|충족|만족|맞|되|있|없|하|했|이|라|으)면|(?:경우|조건|때)(?:에(?:는|만)?|만|라면)""")
private val EXCLUDED_BENEFIT = Regex("""보관료|입원료|검사비|배터리|부품|장비|보증\h*기간|난방비|급여""")
private val PROHIBITED_APPLICANT =
    Regex(
        """^(?:[-*•]\h*)?([가-힣]{2,14})(?:은|는)\h+(?:방문\h*)?신청""" +
            """(?:이|을)?\h*(?:할\h*수\h*(?:는\h*)?없|불가|(?:못|안)\h*(?:하|해|합))""",
    )
private val LIST_ITEM = Regex("""^(?:[-*•]|\d{1,2}[.)])\h+""")
private const val AGE_UNIT_SUFFIX = ":세"
private val LIST_CONDITION = Regex("""조건|요건|기준|다음\h*중""")
private val PERIOD_LIMIT = Regex("""지원\h*기간|이용\h*기간|연장|늘리|재이용""")
private val AMOUNT_LIMIT = Regex("""지원|지급|보조|한도""")
private val CONDITION_ANCHOR = Regex("""주소|등록|신고|서류|제출|작성|성실|전화|방문|동의|납부|계약|인증|소득""")
private val POPULATIONS =
    mapOf(
        "disability" to Regex("""장애인|장애가\h*있(?:는|으신)|장애를\h*가진"""),
        "resident" to Regex("""거주자|거주하는|주민(?!등록|센터|번호)|(?:에|에서)\h*사(?:는|시(?:는|고))\h*(?:사람|분)"""),
        "basic-income" to Regex("""기초\h*(?:생활\h*)?(?:보장\h*)?(?:수급자|급여를\h*받는)|기초생활\h*보장을\h*받는"""),
        "former-participant" to Regex("""(?:기존|이전|지난)\h*참여자|(?:전에|이미|이전에)\h*참여한\h*(?:사람|분)"""),
        "minor" to Regex("""미성년자|성년이\h*아닌\h*(?:사람|분)|성인이\h*아닌\h*(?:사람|분)"""),
        "foreign-national" to Regex("""외국인|외국\h*국적(?:자|인)"""),
        "unemployed" to Regex("""실업자|미취업자|일자리가\h*없는\h*(?:사람|분)|취업하지\h*않은\h*(?:사람|분)"""),
        "pregnant" to Regex("""임산부|임신(?:한|\h*중인)\h*(?:사람|분)"""),
    )

private enum class Boundary {
    AT_LEAST,
    AT_MOST,
    MORE_THAN,
    LESS_THAN,
}

private class PolicyEvidence(text: String) {
    val thresholds = mutableSetOf<Pair<String, Boundary>>()
    val eligibility = mutableSetOf<String>()
    val explicitEligibility = mutableSetOf<String>()
    val exceptions = mutableSetOf<String>()
    val explicitExceptions = mutableSetOf<String>()
    val exceptionCandidates = mutableSetOf<String>()
    val deadlines = mutableSetOf<Pair<String, String>>()
    private val populationLimits = mutableSetOf<Triple<String, String, Boundary>>()
    private val mentionedDates = mutableSetOf<String>()
    private val deadlineSignatures: Set<String> by lazy { deadlines.mapTo(hashSetOf()) { it.second } }
    val thresholdIdentities: Set<String> by lazy { thresholds.mapTo(hashSetOf()) { it.first } }
    private val sectionTargets = mutableSetOf<String>()
    private var sectionConnector: String? = null
    private var inEligibilitySection = false
    private var inExclusionSection = false
    private var priorDeadlineAction: String? = null
    private var priorPopulation: String? = null

    init {
        val normalized = HORIZONTAL_SPACE.replace(Normalizer.normalize(text, Normalizer.Form.NFKC), " ")
        normalized.lineSequence().forEach { line ->
            if (line.isBlank()) {
                readClause("")
            } else {
                CLAUSE_END.splitToSequence(line).filter(String::isNotBlank).forEach(::readClause)
            }
        }
        finishEligibilitySection()
    }

    fun keepsDeadline(deadline: Pair<String, String>): Boolean =
        deadline in deadlines ||
            (deadline.first == UNSPECIFIED_DEADLINE && deadline.second in deadlineSignatures)

    fun introducesDeadline(deadline: Pair<String, String>): Boolean {
        val genericLabel = deadline.first == UNSPECIFIED_DEADLINE && deadline.second.endsWith("/by")
        val describesKnownDate = genericLabel && deadline.second.substringBefore('/') in mentionedDates
        return !keepsDeadline(deadline) && !describesKnownDate
    }

    fun hasChangedLimits(draft: PolicyEvidence): Boolean {
        val retainsLimits =
            draft.thresholds.containsAll(thresholds) && draft.populationLimits.containsAll(populationLimits)
        if (!retainsLimits) return true
        val scopedIdentities = populationLimits.mapTo(hashSetOf()) { it.second }
        return draft.thresholds.any { it.first in thresholdIdentities && it !in thresholds } ||
            draft.populationLimits.any { it.second in scopedIdentities && it !in populationLimits }
    }

    private fun readClause(raw: String) {
        val clause = raw.trim()
        val eligibilityHeading = HEADING.matches(clause)
        val exclusionHeading = EXCLUSION_HEADING.matches(clause)
        val policyHeading = eligibilityHeading || exclusionHeading
        if (clause.isEmpty() || OTHER_HEADING.matches(clause) || policyHeading) {
            finishEligibilitySection()
            inEligibilitySection = eligibilityHeading
            inExclusionSection = exclusionHeading
            priorDeadlineAction = null
            priorPopulation = null
        }
        if (clause.isEmpty()) return
        val precedingAction = priorDeadlineAction
        val precedingPopulation = priorPopulation
        priorPopulation = null
        priorDeadlineAction =
            DEADLINE_ACTION
                .findAll(clause)
                .map { canonicalAction(it.value) }
                .filterNot { it == UNSPECIFIED_DEADLINE }
                .distinct()
                .take(2)
                .singleOrNull()
        // Overlap keeps local action and date context together even in a very long unpunctuated OCR line.
        clause.windowedSequence(MAX_POLICY_CLAUSE, POLICY_WINDOW_STEP, partialWindows = true).forEach { window ->
            recordDeadlines(window, precedingAction)
            readPolicy(window, precedingPopulation)
        }
    }

    @Suppress("CyclomaticComplexMethod") // Checks direct wording and adjacent conditions separately.
    private fun readPolicy(
        clause: String,
        precedingPopulation: String?,
    ) {
        val targets = POPULATIONS.filterValues { it.containsMatchIn(clause) }.keys
        val deniesAction = DENIAL.containsMatchIn(clause) && !NEGATED_DENIAL.containsMatchIn(clause)
        val denied = inExclusionSection || deniesAction
        val condition = CONDITION.find(clause)
        val action = eligibilityAction(clause, condition)
        val explicitPolicy = NOW_OR_ELIGIBLE.containsMatchIn(clause)
        val insidePolicySection = inEligibilitySection || inExclusionSection
        val policy = explicitPolicy || insidePolicySection
        val limits = numericalLimits(clause).toList()
        val eligibleRestriction = explicitPolicy || limits.isEmpty()
        val restrictedWording = RESTRICTED.containsMatchIn(clause) && eligibleRestriction
        val reservedTo = (policy || action != null) && restrictedWording
        limits.mapTo(thresholds) { it.second }
        val deniedAction = denied && action != null
        val continuedRequirement =
            precedingPopulation != null && limits.isNotEmpty() && REQUIRED.containsMatchIn(clause)
        val eligibilityContext = policy || continuedRequirement
        if (eligibilityContext || reservedTo || deniedAction) {
            val scope =
                targets.ifEmpty {
                    setOfNotNull(precedingPopulation?.takeUnless { UNIVERSAL_ELIGIBILITY.containsMatchIn(clause) })
                }
            val eligibilityLimits = if (explicitPolicy || continuedRequirement) limits else emptyList()
            val identities = eligibilityLimits.mapTo(hashSetOf()) { it.second.first }
            recordEligibility(clause, scope, identities, reservedTo, denied)
            val populationCriteria = inEligibilitySection && targets.isNotEmpty()
            val scopedLimits =
                when {
                    !populationCriteria -> eligibilityLimits
                    LIST_ITEM.containsMatchIn(clause) -> limits
                    else -> (eligibilityLimits + limits.filter { it.second.first.endsWith(AGE_UNIT_SUFFIX) }).distinct()
                }
            recordPopulationLimits(clause, scope, scopedLimits)
            priorPopulation = targets.singleOrNull()
        }
        if (action != null || denied) recordException(clause, targets, action ?: "support", denied, condition)
    }

    private fun recordException(
        clause: String,
        targets: Set<String>,
        action: String,
        denied: Boolean,
        condition: MatchResult?,
    ) {
        val keys = exceptionKeys(clause, targets, action, denied, condition)
        exceptionCandidates += keys
        val marked = EXCEPTION_MARKER.containsMatchIn(clause)
        if (marked || denied) exceptions += keys
        if (denied || (marked && targets.isNotEmpty())) explicitExceptions += keys
    }

    private fun recordDeadlines(
        clause: String,
        precedingAction: String?,
    ) {
        DATE.findAll(clause).forEach { match ->
            val writtenDate = DATE_UNIT_SPACE.replace(match.value.replace('/', '-'), "$1")
            val value = dateCompareKey(writtenDate) ?: return@forEach
            mentionedDates += value
            deadline(clause, match.range, value, precedingAction)?.let(deadlines::add)
        }
        DURATION.findAll(clause).forEach { match ->
            val duration =
                match.groupValues[1]
                    .replace(",", "")
                    .toBigDecimal()
                    .stripTrailingZeros()
                    .toPlainString()
            val value = duration + canonicalUnit(match.groupValues[2])
            deadline(clause, match.range, value, precedingAction)?.let(deadlines::add)
        }
    }

    @Suppress("CyclomaticComplexMethod") // Scope, restrictions, and connectors are independent.
    private fun recordEligibility(
        clause: String,
        targets: Set<String>,
        limits: Set<String>,
        reservedTo: Boolean,
        denied: Boolean,
    ) {
        val criteria = targets + limits
        val direction = if (denied) "ineligible:" else "eligible:"
        eligibility += criteria.map { direction + it }
        explicitEligibility += targets.map { direction + it }
        val opensEligibility = !denied && UNIVERSAL_ELIGIBILITY.containsMatchIn(clause)
        val conditional = reservedTo || limits.isNotEmpty() || CONDITIONAL_PERMISSION.containsMatchIn(clause)
        if (opensEligibility && !conditional && NOW_OR_ELIGIBLE.containsMatchIn(clause)) {
            eligibility += UNRESTRICTED_APPLICANTS
            explicitEligibility += UNRESTRICTED_APPLICANTS
        }
        val connector = connector(clause, criteria)
        if (reservedTo) {
            val restrictions = targets.ifEmpty { setOf("applicable") }.map { "only:" + it }
            eligibility += restrictions
            explicitEligibility += restrictions
        }
        if (inEligibilitySection) {
            sectionTargets += criteria
            if (connector != null && (criteria.size > 1 || LIST_CONDITION.containsMatchIn(clause))) {
                sectionConnector = connector
            }
        } else if (criteria.size > 1 && connector != null) {
            eligibility += connector + ":" + criteria.sorted().joinToString(",")
        }
    }

    private fun recordPopulationLimits(
        clause: String,
        populations: Set<String>,
        limits: List<Pair<Int, Pair<String, Boundary>>>,
    ) {
        if (populations.isEmpty() || limits.isEmpty()) return
        val anchors =
            populations
                .asSequence()
                .flatMap { name -> POPULATIONS.getValue(name).findAll(clause).map { it.range.first to name } }
                .sortedBy { it.first }
                .toList()
        val interleaved =
            anchors.any { it.first in limits.first().first..limits.last().first } &&
                populations.size > 1 &&
                limits.size > 1
        for ((offset, limit) in limits) {
            val subjects = if (interleaved) applicablePopulation(anchors, offset, limits.first().first) else populations
            subjects.mapTo(populationLimits) { Triple(it, limit.first, limit.second) }
        }
    }

    private fun finishEligibilitySection() {
        if (sectionTargets.size > 1) {
            sectionConnector?.let { eligibility += it + ":" + sectionTargets.sorted().joinToString(",") }
        }
        sectionTargets.clear()
        sectionConnector = null
    }
}

private fun applicablePopulation(
    anchors: List<Pair<Int, String>>,
    offset: Int,
    firstLimitOffset: Int,
): Set<String> {
    val nearest =
        if (anchors.first().first < firstLimitOffset) {
            anchors.lastOrNull { it.first < offset }
        } else {
            anchors.firstOrNull { it.first > offset }
        }
    return setOfNotNull(nearest?.second)
}

private fun eligibilityAction(
    clause: String,
    condition: MatchResult?,
): String? {
    val start = condition?.let { it.range.last + 1 } ?: 0
    val actions =
        ACTION
            .findAll(clause, start)
            .filter {
                val suffix = clause.getOrNull(it.range.last + 1)
                suffix != '자' && suffix != '한'
            }.toList()
    val outcome =
        ACTION_OUTCOME
            .findAll(clause, start)
            .lastOrNull()
            ?.range
            ?.first
    val nearest = outcome?.let { position -> actions.lastOrNull { it.range.first <= position } }
    return (nearest ?: actions.firstOrNull())?.value?.let(::canonicalAction)
}

private fun connector(
    clause: String,
    targets: Set<String>,
): String? =
    when {
        OR.containsMatchIn(clause) -> "or"
        AND.containsMatchIn(clause) -> "and"
        targets.size > 1 && Regex("""(?:와|과|및)\h+""").containsMatchIn(clause) -> "and"
        else -> null
    }

private fun exceptionKeys(
    clause: String,
    targets: Set<String>,
    action: String,
    denied: Boolean,
    condition: MatchResult?,
): List<String> {
    val conditionText = condition?.let { clause.substring(0, it.range.last + 1) }.orEmpty()
    val conditionAnchors =
        CONDITION_ANCHOR
            .findAll(conditionText)
            .map { it.value }
            .toSortedSet()
    if ("성실" in conditionAnchors) conditionAnchors.remove("작성")
    val benefits = EXCLUDED_BENEFIT.findAll(clause).map { HORIZONTAL_SPACE.replace(it.value, "") }.toSet()
    val applicant =
        if (denied && action in setOf("apply", "apply-in-person")) {
            PROHIBITED_APPLICANT
                .find(clause)
                ?.groupValues
                ?.get(1)
        } else {
            null
        }
    val subjects =
        if (action == "support" && benefits.isNotEmpty()) benefits else targets.ifEmpty { setOfNotNull(applicant) }
    if (subjects.isEmpty() && conditionAnchors.isEmpty()) return emptyList()
    val conditionKey =
        if (conditionAnchors.isEmpty()) {
            ""
        } else if (NEGATIVE_CASE.containsMatchIn(conditionText)) {
            "-:" + conditionAnchors.joinToString(",")
        } else {
            "+:" + conditionAnchors.joinToString(",")
        }
    val route = if (denied) "deny" else "allow"
    return subjects.ifEmpty { setOf("") }.map { "$route/$action/$it/$conditionKey" }
}

private fun canonicalAction(action: String): String =
    when (action.replace(HORIZONTAL_SPACE, "")) {
        "서류를내", "서류를보내", "제출" -> "submit"
        "방문신청" -> "apply-in-person"
        "신청" -> "apply"
        "접수" -> "receipt"
        "도착" -> "arrival"
        "작성" -> "write"
        "문의" -> "inquire"
        "기한", "마감" -> UNSPECIFIED_DEADLINE
        "지원", "지급", "선정" -> "support"
        else -> action
    }

private val HORIZONTAL_SPACE = Regex("""\h++""")

private fun numericalLimits(clause: String): Sequence<Pair<Int, Pair<String, Boundary>>> =
    NUMERIC_LIMIT.findAll(clause).mapNotNull { match ->
        val minMax = match.groups["minimum"]?.value.orEmpty()
        val relation = HORIZONTAL_SPACE.replace(match.groups["relation"]?.value.orEmpty(), "")
        val relationValue = boundary(minMax.ifEmpty { relation }) ?: return@mapNotNull null
        val value = match.groupValues[2]
        val fact = extractFacts(value).singleOrNull() ?: return@mapNotNull null
        val unit =
            LIMIT_UNIT
                .find(value)
                ?.value
                ?.let(::canonicalUnit)
                .orEmpty()
        val amountCap = fact.kind == FactKind.AMOUNT && AMOUNT_LIMIT.containsMatchIn(clause)
        val contextualEnd = relation == "까지" && (PERIOD_LIMIT.containsMatchIn(clause) || amountCap)
        val standaloneEndpoint = relation in setOf("부터", "까지") && minMax.isEmpty()
        if (standaloneEndpoint && unit != "세" && !contextualEnd) return@mapNotNull null
        val duration = DURATION.matchesAt(clause, match.range.first)
        if (duration && relation in setOf("이내", "안에") && DEADLINE_ACTION.containsMatchIn(clause)) return@mapNotNull null
        val identity =
            if (fact.kind == FactKind.NUMBER) {
                "${fact.compareKey.substringBefore(':')}:$unit"
            } else {
                fact.compareKey
            }
        match.range.first to ("${fact.kind.name}:$identity" to relationValue)
    }

private fun boundary(relation: String): Boundary? =
    when {
        relation in setOf("이상", "부터", "최소", "최소한", "적어도") || relation.startsWith("크거나같") ||
            relation.startsWith("많거나같") -> {
            Boundary.AT_LEAST
        }

        relation in setOf("이하", "이내", "안에", "까지", "최대", "최대한", "기껏해야", "넘지않", "넘지못") ||
            relation.startsWith("작거나같") || relation.startsWith("적거나같") -> {
            Boundary.AT_MOST
        }

        relation in setOf("초과", "넘", "보다많", "보다크", "보다높") -> {
            Boundary.MORE_THAN
        }

        relation.startsWith("되기전") ||
            relation in setOf("미만", "미달", "미치지않", "되지않", "적은", "작은", "낮은", "보다적", "보다작", "보다낮") -> {
            Boundary.LESS_THAN
        }

        else -> {
            null
        }
    }

private fun deadline(
    clause: String,
    span: IntRange,
    value: String,
    precedingAction: String?,
): Pair<String, String>? {
    val before = clause.substring((span.first - ACTION_CONTEXT).coerceAtLeast(0), span.first)
    val after = clause.substring(span.last + 1, (span.last + 1 + ACTION_CONTEXT).coerceAtMost(clause.length))
    val tail =
        DEADLINE_TAIL
            .find(after)
            ?.groupValues
            ?.get(1)
            ?.replace(HORIZONTAL_SPACE, "")
    val opensPeriod = tail in setOf("부터", "이후", "뒤", "후")
    val explicitDeadline = DEADLINE_CUE.containsMatchIn(before) || DEADLINE_CUE.containsMatchIn(after)
    if (opensPeriod || (tail == null && !explicitDeadline)) return null
    val leftOptions = DEADLINE_ACTION.findAll(before).toList()
    val left = leftOptions.lastOrNull { !DEADLINE_CUE.matches(it.value) } ?: leftOptions.lastOrNull()
    val rightOptions = DEADLINE_ACTION.findAll(after).toList()
    val right = rightOptions.firstOrNull { !DEADLINE_CUE.matches(it.value) } ?: rightOptions.firstOrNull()
    val boundary = if (tail == "전까지" || tail == "전") "before" else "by"
    val action = chooseDeadlineAction(left, right, before.length)
    val boundAction = if (action == UNSPECIFIED_DEADLINE) precedingAction ?: action else action
    return boundAction?.let { it to "$value/$boundary" }
}

private fun chooseDeadlineAction(
    left: MatchResult?,
    right: MatchResult?,
    prefixLength: Int,
): String? {
    val leftAction = left?.value?.let(::canonicalAction)
    val rightAction = right?.value?.let(::canonicalAction)
    return when {
        leftAction == UNSPECIFIED_DEADLINE -> rightAction ?: leftAction
        rightAction == UNSPECIFIED_DEADLINE -> leftAction ?: rightAction
        left == null -> rightAction
        right == null -> leftAction
        prefixLength - left.range.last <= right.range.first -> leftAction
        else -> rightAction
    }
}
