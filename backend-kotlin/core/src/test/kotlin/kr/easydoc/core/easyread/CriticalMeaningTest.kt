package kr.easydoc.core.easyread

import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test

class CriticalMeaningTest {
    @Test
    fun `the same numbers can carry changed boundaries`() {
        val source = "만 18세 이상이고 소득은 기준 중위소득의 50% 이하여야 합니다."
        val reversed = "만 18세 미만이고 소득은 기준 중위소득의 50% 이상이어야 해요."
        val exclusive = "만 18세 초과이고 소득은 기준 중위소득의 50% 미만이어야 해요."

        assertThat(criticalMeaningRisks(source, reversed)).contains(CriticalMeaningRisk.NUMERIC_BOUNDARY)
        assertThat(criticalMeaningRisks(source, exclusive)).contains(CriticalMeaningRisk.NUMERIC_BOUNDARY)
    }

    @Test
    fun `equivalent ages percentages and relative expressions keep their boundaries`() {
        val source = "만 １８세 이상이며 소득은 중위소득 ５０％ 이하인 사람만 신청할 수 있습니다."
        val draft = "만 18살부터 신청할 수 있어요. 단, 소득이 중위소득 50퍼센트를 넘지 않는 사람만 신청할 수 있어요."

        assertThat(criticalMeaningRisks(source, draft)).isEmpty()
        assertThat(criticalMeaningRisks("지원 대상은 65세 이상입니다.", "지원 대상은 65살이 넘는 사람이에요."))
            .contains(CriticalMeaningRisk.NUMERIC_BOUNDARY)
    }

    @Test
    fun `a number carried into a neutral statement does not preserve a boundary`() {
        assertThat(criticalMeaningRisks("만 18세 이상이 신청할 수 있습니다.", "만 18세입니다. 누구나 신청할 수 있어요."))
            .contains(CriticalMeaningRisk.NUMERIC_BOUNDARY)
    }

    @Test
    fun `eligibility targets restriction and connectors are preserved`() {
        val source = "장애인 그리고 기초생활수급자에 해당하는 사람만 신청할 수 있습니다."

        assertThat(criticalMeaningRisks(source, "장애인만 신청할 수 있어요."))
            .contains(CriticalMeaningRisk.ELIGIBILITY)
        assertThat(criticalMeaningRisks(source, "장애인 또는 기초생활수급자에 해당하는 사람만 신청할 수 있어요."))
            .contains(CriticalMeaningRisk.ELIGIBILITY)
        assertThat(criticalMeaningRisks(source, "장애인과 기초생활수급자에 둘 다 해당하면 누구나 신청할 수 있어요."))
            .contains(CriticalMeaningRisk.ELIGIBILITY)
    }

    @Test
    fun `eligibility rules allow paraphrases and explicit lists`() {
        val source = "지원 대상은 장애인과 기초생활수급자 모두에 해당하는 사람입니다."
        val draft = "신청 자격\n두 조건에 모두 맞아야 해요.\n- 장애가 있는 사람\n- 기초생활 급여를 받는 사람"

        assertThat(criticalMeaningRisks(source, draft)).isEmpty()
        assertThat(criticalMeaningRisks("지원 대상은 해당자만입니다.", "해당하는 사람만 신청할 수 있어요.")).isEmpty()
    }

    @Test
    fun `an eligibility restriction does not survive a changed permission`() {
        assertThat(criticalMeaningRisks("거주자는 신청할 수 있습니다.", "이곳에 사는 사람은 신청할 수 없어요."))
            .contains(CriticalMeaningRisk.ELIGIBILITY)
        assertThat(criticalMeaningRisks("장애인은 지원 대상에 해당합니다.", "장애인 안내서입니다. 누구나 신청할 수 있어요."))
            .contains(CriticalMeaningRisk.ELIGIBILITY)
    }

    @Test
    fun `numeric limits keep both permission and their explicit connector`() {
        val source = "18세 이상 또는 소득 50% 이하인 사람은 신청할 수 있습니다."
        val denied = "18세 이상 또는 소득 50% 이하인 사람은 신청할 수 없어요."
        val conjunction = "18세 이상 그리고 소득 50% 이하인 사람은 신청할 수 있어요."

        assertThat(criticalMeaningRisks(source, denied)).contains(CriticalMeaningRisk.ELIGIBILITY)
        assertThat(criticalMeaningRisks(source, conjunction)).contains(CriticalMeaningRisk.ELIGIBILITY)
    }

    @Test
    fun `age limits belong to each stated applicant group`() {
        val source = "장애인은 18세 이상이면 신청할 수 있습니다. 외국인은 65세 이상이면 신청할 수 있습니다."
        val swapped = "장애인은 65세 이상이면 신청할 수 있어요. 외국인은 18세 이상이면 신청할 수 있어요."
        val inOneClause = swapped.replace("신청할 수 있어요. 외국인은", "신청할 수 있고 외국인은")
        val split =
            "장애가 있는 사람도 신청할 수 있어요. 18살부터 신청할 수 있어요. " +
                "외국 국적인 분도 신청할 수 있어요. 65살부터 신청할 수 있어요."

        assertThat(criticalMeaningRisks(source, swapped)).contains(CriticalMeaningRisk.NUMERIC_BOUNDARY)
        assertThat(criticalMeaningRisks(source, inOneClause)).contains(CriticalMeaningRisk.NUMERIC_BOUNDARY)
        assertThat(criticalMeaningRisks(source, split)).isEmpty()
    }

    @Test
    fun `eligibility list items keep their applicant group and age limit together`() {
        val source = "지원 대상\n- 장애인 18세 이상\n- 외국인 65세 이상"
        val swapped = "지원 대상\n- 장애인 65세 이상\n- 외국인 18세 이상"
        val rewritten = "지원 대상\n- 장애가 있는 사람은 18살 이상\n- 외국 국적인 분은 65살 이상"

        assertThat(criticalMeaningRisks(source, swapped)).contains(CriticalMeaningRisk.NUMERIC_BOUNDARY)
        assertThat(criticalMeaningRisks(source, rewritten)).isEmpty()
        assertThat(criticalMeaningRisks(source.replace("- ", ""), swapped.replace("- ", "")))
            .contains(CriticalMeaningRisk.NUMERIC_BOUNDARY)
        assertThat(criticalMeaningRisks(source.replace("- ", ""), rewritten.replace("- ", ""))).isEmpty()
    }

    @Test
    fun `new eligibility and exceptions are detected`() {
        val source = "지원 대상은 장애인입니다."
        val addedPopulation = "지원 대상은 장애인 또는 외국인입니다."
        val addedException = "지원 대상은 장애인입니다. 다만 기존 참여자는 지원 대상에서 제외합니다."

        assertThat(criticalMeaningRisks(source, addedPopulation)).contains(CriticalMeaningRisk.ELIGIBILITY)
        assertThat(criticalMeaningRisks(source, addedException)).contains(CriticalMeaningRisk.EXCEPTION)
    }

    @Test
    fun `unconditional permission does not replace a limited population`() {
        val source = "지원 대상은 장애인과 기초생활수급자 모두에 해당하는 사람입니다."
        val broadened = "$source 누구나 신청할 수 있어요."
        val conditional = "$source 둘 다 해당하면 누구나 신청할 수 있어요."

        assertThat(criticalMeaningRisks(source, broadened)).contains(CriticalMeaningRisk.ELIGIBILITY)
        assertThat(criticalMeaningRisks(source, conditional)).isEmpty()
        assertThat(criticalMeaningRisks("누구나 신청할 수 있습니다.", "모든 사람이 신청할 수 있어요.")).isEmpty()
        assertThat(criticalMeaningRisks("누구나 신청할 수 있습니다. 접수는 온라인으로 합니다.", "접수는 온라인으로 합니다."))
            .contains(CriticalMeaningRisk.ELIGIBILITY)
    }

    @Test
    fun `an added contradictory boundary is detected even when the original boundary remains`() {
        val source = "소득은 50% 이하입니다."
        val addedBoundary = "$source 소득은 50% 이상이어야 합니다."

        assertThat(criticalMeaningRisks(source, addedBoundary)).contains(CriticalMeaningRisk.NUMERIC_BOUNDARY)
    }

    @Test
    fun `exception deletion reversal and reassignment are detected`() {
        val source = "다만 기존 참여자는 신청 대상에서 제외됩니다. 미성년자는 방문 신청이 불가합니다."

        assertThat(criticalMeaningRisks(source, "신청할 수 있어요. 미성년자는 방문 신청이 불가해요."))
            .contains(CriticalMeaningRisk.EXCEPTION)
        assertThat(criticalMeaningRisks(source, "기존 참여자도 신청할 수 있어요. 미성년자는 방문 신청이 불가해요."))
            .contains(CriticalMeaningRisk.EXCEPTION)
        assertThat(criticalMeaningRisks(source, "미성년자는 신청 대상에서 제외됩니다. 기존 참여자는 방문 신청이 불가해요."))
            .contains(CriticalMeaningRisk.EXCEPTION)
    }

    @Test
    fun `an explicit prohibition preserves its directly named applicant`() {
        val source = "대학생은 신청할 수 없습니다. 접수는 온라인으로 합니다."
        val equivalent = "대학생은 신청이 불가합니다. 온라인으로 접수해요."

        assertThat(criticalMeaningRisks(source, "접수는 온라인으로 합니다.")).contains(CriticalMeaningRisk.EXCEPTION)
        assertThat(criticalMeaningRisks(source, equivalent)).isEmpty()
    }

    @Test
    fun `negative inflections and exception synonyms preserve the rule`() {
        val source = "다만 주소를 등록하지 않는 경우에는 신청할 수 없습니다. 이전 참여자는 지원 대상에서 제외합니다."
        val draft = "주소를 등록하지 않으면 신청을 못 해요.\n전에 참여한 사람은 지원을 받을 수 없어요."

        assertThat(criticalMeaningRisks(source, draft)).isEmpty()
    }

    @Test
    fun `a clear exception may be rephrased without an exception label`() {
        val source = "다만 장애인은 방문 신청도 가능합니다."
        val draft = "장애가 있는 사람은 방문 신청도 할 수 있어요."

        assertThat(criticalMeaningRisks(source, draft)).isEmpty()
    }

    @Test
    fun `a deadline is bound to its action and direction`() {
        val source = "신청 기한은 4월 5일입니다. 서류는 4월 8일까지 도착해야 합니다. 작성 기한은 4월 3일입니다."
        val swapped = "신청 기한은 4월 8일입니다. 서류는 4월 5일까지 도착해야 해요. 작성 기한은 4월 3일이에요."
        val unbound = "4월 5일에 안내해요. 4월 8일 소식이에요. 4월 3일에 달력을 보세요."

        assertThat(criticalMeaningRisks(source, swapped)).contains(CriticalMeaningRisk.DEADLINE)
        assertThat(criticalMeaningRisks(source, unbound)).contains(CriticalMeaningRisk.DEADLINE)
        assertThat(criticalMeaningRisks(source, source.replace("8일까지", "8일 전까지")))
            .contains(CriticalMeaningRisk.DEADLINE)
    }

    @Test
    fun `deadline formats and direct instructions are equivalent`() {
        val source = "제출 마감은 2027. 04. 05.이며 신청은 통지 후 14일 이내에 해야 합니다."
        val draft = "2027년 4월 5일까지 서류를 내세요. 통지를 받은 뒤 14일 안에 신청하세요."

        assertThat(criticalMeaningRisks(source, draft)).isEmpty()
    }

    @Test
    fun `a separate deadline label keeps the preceding inquiry action`() {
        val source = "02-1234-5678로 9월 4일까지 문의하세요."
        val draft = "문의는 02-1234-5678입니다. 마감은 9월 4일입니다."

        assertThat(criticalMeaningRisks(source, draft)).isEmpty()
    }

    @Test
    fun `a deadline label with no action gains no new numeric value`() {
        val source = "안내문에는 4월 5일이라고 적혀 있습니다."
        val draft = "마감은 4월 5일입니다."

        assertThat(criticalMeaningRisks(source, draft)).doesNotContain(CriticalMeaningRisk.INTRODUCED_NUMERIC_CONDITION)
        assertThat(criticalMeaningRisks("4월 5일까지 제출하세요.", draft)).contains(CriticalMeaningRisk.DEADLINE)
    }

    @Test
    fun `the same date cannot introduce another action or boundary`() {
        val source = "4월 5일까지 신청하세요."
        val anotherAction = "$source 4월 5일까지 제출하세요."
        val earlierBoundary = "$source 4월 5일 전까지 신청하세요."
        val bothChanged = "$source 4월 5일 전까지 제출하세요."

        listOf(anotherAction, earlierBoundary, bothChanged).forEach {
            assertThat(criticalMeaningRisks(source, it)).contains(CriticalMeaningRisk.INTRODUCED_NUMERIC_CONDITION)
        }
        assertThat(criticalMeaningRisks(source, "$source 마감은 4월 5일입니다.")).isEmpty()
    }

    @Test
    fun `new important numeric conditions are detected without flagging explanations`() {
        val source = "신청할 수 있습니다. 올해 참석자는 20명입니다."

        assertThat(criticalMeaningRisks(source, "18세 이상만 신청할 수 있어요. 올해 참석자는 20명입니다."))
            .contains(CriticalMeaningRisk.INTRODUCED_NUMERIC_CONDITION)
        assertThat(criticalMeaningRisks(source, "4월 5일까지 신청하세요. 올해 참석자는 20명입니다."))
            .contains(CriticalMeaningRisk.INTRODUCED_NUMERIC_CONDITION)
        assertThat(criticalMeaningRisks(source, "신청할 수 있어요. 참석자는 20명이에요. 예를 들어 3명이 올 수 있어요."))
            .isEmpty()
    }

    @Test
    fun `unrelated negative wording and labels are not eligibility or exceptions`() {
        val source = "수험생에게 장애인 관련 법을 설명합니다. 팁을 모르면 책을 보세요. 기타 자세한 내용은 안내서를 보세요."
        val draft = "시험을 보는 사람에게 관련 법을 쉽게 알려 줍니다. 자세한 내용은 안내서에 있어요."

        assertThat(criticalMeaningRisks(source, draft)).isEmpty()
    }

    @Test
    fun `long numeric garbage and policy row repetition are safe`() {
        val prefix = "9".repeat(40_000)
        val rows = "18세 이상만 신청할 수 있습니다.\n".repeat(500)

        assertThat(criticalMeaningRisks(prefix + rows, prefix + rows.replace("이상", "미만")))
            .contains(CriticalMeaningRisk.NUMERIC_BOUNDARY)
    }

    @Test
    fun `policy conditions inside long unpunctuated lines are checked`() {
        val prefix = "장소 안내를 읽어 주세요 ".repeat(90)
        val suffix = "자세한 정보는 안내문을 참고하세요 ".repeat(100)
        val source = prefix + "4월 5일까지 신청하세요 18세 이상만 지원 대상입니다 " + suffix
        val paraphrase = "4월 5일까지 신청하세요. 18살부터 지원 대상에 해당해요."
        val changed = prefix + "4월 5일까지 작성하세요 18세 미만만 지원 대상입니다 " + suffix

        assertThat(criticalMeaningRisks(source, paraphrase)).doesNotContain(
            CriticalMeaningRisk.DEADLINE,
            CriticalMeaningRisk.NUMERIC_BOUNDARY,
            CriticalMeaningRisk.INTRODUCED_NUMERIC_CONDITION,
        )
        assertThat(criticalMeaningRisks(source, changed))
            .contains(CriticalMeaningRisk.DEADLINE, CriticalMeaningRisk.NUMERIC_BOUNDARY)
    }

    @Test
    fun `a compact minimum and an itemized cost exclusion survive paraphrase`() {
        val source = "부부 중 최소한 한명은 주소지를 두어야 합니다. 첫 시술비 지원 * 보관료, 입원료, 검사비는 제외"
        val draft = "부부 중 한 명 이상 주소를 두어야 합니다. 보관료와 입원료 및 검사비는 지원하지 않습니다."

        assertThat(criticalMeaningRisks(source, draft)).isEmpty()
        assertThat(criticalMeaningRisks(source, draft.replace("지원하지 않습니다", "지원합니다")))
            .contains(CriticalMeaningRisk.EXCEPTION)
    }

    @Test
    fun `inline benefit exclusions do not deny the surrounding applicant category`() {
        val source =
            "지원 대상\n- 지원대상: 이동용 보조기기를 사용하는 등록 장애인- 연간 20만원 이내 지원\n" +
                "서비스 내용\n- 장애인 보조기기 고장 수리 ※ 전동휠체어 배터리 지원 제외 ※ 보증기간 내 지원 제외"
        val draft =
            "지원 대상\n- 지원대상: 이동용 보조기기를 쓰는 등록 장애인\n- 1년에 20만원까지 지원합니다.\n" +
                "서비스 내용\n- 보조기기를 수리해요. 배터리와 보증 기간 안에 있는 수리는 지원하지 않습니다."

        assertThat(criticalMeaningRisks(source, draft)).isEmpty()
    }

    @Test
    fun `inline payment exclusion and an income ceiling keep separate scopes`() {
        val source =
            "지원 대상\n▸지원대상: 기준 중위소득 65% 이하인 가족 ※ 타 급여 난방비 수급자 지급 제외 ▸지원내용: 월 50천원"
        val draft =
            "지원 대상\n▸지원대상: 기준 중위소득 65% 이하인 가족입니다.\n" +
                "※ 다른 급여로 난방비를 받는 경우에는 지원하지 않습니다.\n▸지원내용: 한 달에 50천원을 지급합니다."

        assertThat(criticalMeaningRisks(source, draft)).isEmpty()
        assertThat(criticalMeaningRisks(source, draft.replace("65% 이하", "65% 이상")))
            .contains(CriticalMeaningRisk.NUMERIC_BOUNDARY)
    }

    @Test
    fun `the limit on an extension remains the same with or without the upper end suffix`() {
        val source =
            "지원 대상\n(제외대상)\n장애등록한 외국인\n\n서비스 내용\n" +
                "서비스 연장이 필요하다고 판단되는 경우 최대 12개월에 한하여 이용 가능합니다. 2개월 이상 연속 사용하지 않으면 중지 가능합니다."
        val draft =
            "지원 대상\n(제외대상)\n장애등록한 외국인\n\n서비스 내용\n" +
                "필요하면 이용 기간을 최대 12개월까지 늘릴 수 있어요. 2개월 이상 연속 사용하지 않으면 지원이 중지될 수 있어요."

        assertThat(criticalMeaningRisks(source, draft)).isEmpty()
        assertThat(criticalMeaningRisks(source, draft.replace("2개월 이상", "2개월 넘게")))
            .contains(CriticalMeaningRisk.NUMERIC_BOUNDARY)
    }

    @Test
    fun `age and residence conditions can be expressed with natural conditional endings`() {
        val source = "지원대상은 2세 미만 자녀입니다. 30일 이상 거주하는 경우 20만원 추가 지원됩니다."
        val draft = "지원대상은 2세가 되기 전까지의 자녀입니다. 30일 이상 계속 거주하면 20만원을 더 지원합니다."

        assertThat(criticalMeaningRisks(source, draft)).isEmpty()
        assertThat(criticalMeaningRisks(source, draft.replace("되기 전까지", "된 때부터")))
            .contains(CriticalMeaningRisk.NUMERIC_BOUNDARY)
    }

    @Test
    fun `an exclusion for insincere preparation survives a plain description`() {
        val source = "사업계획서에 거짓 사실을 기재하거나 불성실한 경우에는 심사 대상에서 제외할 수 있습니다."
        val draft = "사업계획서에 거짓 내용을 적거나 내용을 성실하게 작성하지 않으면 심사 대상에서 제외할 수 있어요."

        assertThat(criticalMeaningRisks(source, draft)).isEmpty()
    }
}
