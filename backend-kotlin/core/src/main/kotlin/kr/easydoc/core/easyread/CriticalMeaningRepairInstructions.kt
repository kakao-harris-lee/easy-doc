package kr.easydoc.core.easyread

/** 검사 결과의 종류만 지시를 선택한다. 원문과 초안의 문자열은 이 구간에 포함하지 않는다. */
internal fun renderCriticalMeaningInstructions(risks: Set<CriticalMeaningRisk>): String? {
    if (risks.isEmpty()) return null
    return CriticalMeaningRisk.entries
        .filter(risks::contains)
        .joinToString(separator = "\n", prefix = "[핵심 조건 보정]\n") { risk ->
            when (risk) {
                CriticalMeaningRisk.NUMERIC_BOUNDARY -> {
                    "상한·하한의 적용 항목을 확인하세요. 경계값을 포함하는지 구분해 원문과 같게 고치세요."
                }

                CriticalMeaningRisk.ELIGIBILITY -> {
                    "대상·신청 자격을 원문대로 복원하세요. 조건을 모두 충족해야 하는지 하나만 충족하면 되는지 확인하세요."
                }

                CriticalMeaningRisk.EXCEPTION -> {
                    "예외·부정이 적용되는 대상, 조건과 행동을 원문과 같게 고치세요."
                }

                CriticalMeaningRisk.DEADLINE -> {
                    "날짜·기한을 해당 행동과 함께 원문대로 복원하세요. 시작과 마감, 전후를 구분하세요."
                }

                CriticalMeaningRisk.INTRODUCED_NUMERIC_CONDITION -> {
                    "원문에 없는 새 수치 조건을 삭제하세요."
                }
            }
        }
}
