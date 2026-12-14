package kr.easydoc.core.easyread

import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test

class DocumentMarkersTest {
    @Test
    fun `제보 원문의 표식을 문장 안 안내까지 순서대로 추출한다`() {
        val source =
            """
            ○ 대상자 선정 및 선발과정
            - 1차 심사 발표: 2025. 3. 19.(수) ※1차 통과자에 한하여 개별 안내 예정
            - 2차 서류 제출: 2025. 3. 19.(수) ~ 2025. 3. 28.(금) 18:00
             * 접수 전화면접: 2025. 3. 20.(목) ~ 4. 4.(금)
            - 최종 결과 발표: 2024. 4. 11.(금) 예정
             ※지원 여부(선정/탈락) 개별 안내
            """.trimIndent()
        assertThat(documentMarkers(source)).containsExactly("○", "-", "※", "-", "*", "-", "※")
    }

    @Test
    fun `줄을 나눈 주의사항과 바뀐 제목 문장은 허용한다`() {
        assertThat(hasMarkerChanges("○ 선정 과정\n- 결과 발표 ※통과자 안내", "○ 뽑는 과정\n- 결과를 알립니다.\n※ 통과한 사람에게 알립니다."))
            .isFalse()
    }

    @Test
    fun `표식 누락 교체 재정렬 추가를 모두 검출한다`() {
        val source = "○ 안내\n- 결과 발표\n * 전화 면접\n※ 통과자 안내"
        val drafts =
            listOf(
                "안내\n- 결과 발표\n * 전화 면접\n※ 통과자 안내",
                source.replace("*", "-"),
                "○ 안내\n * 전화 면접\n- 결과 발표\n※ 통과자 안내",
                "$source\n- 설명",
            )
        for (draft in drafts) assertThat(hasMarkerChanges(source, draft)).isTrue()
    }

    @Test
    fun `같은 표식이 여러 번 나오면 개수도 검사한다`() {
        assertThat(hasMarkerChanges("- 접수\n- 발표", "- 접수와 발표")).isTrue()
    }

    @Test
    fun `날짜 음수 범위 곱셈 표의 빈 값과 본문 별표는 항목이 아니다`() {
        val text = "2025. 3. 19.\n3. 19.(수)\n-10도\n-\n * \n3 * 4\n전화 02-1234-5678\n9~24세\n**강조**\n끝. 다음입니다."
        assertThat(documentMarkers(text)).isEmpty()
    }

    @Test
    fun `번호와 한글 항목의 원문 표기를 구분한다`() {
        assertThat(documentMarkers("① 준비\n② 신청\n1) 치료\n2. 상담\n가. 대상\n나) 방법"))
            .containsExactly("①", "②", "1)", "2.", "가.", "나)")
        assertThat(hasMarkerChanges("① 준비\n1) 신청", "1. 준비\n2) 신청")).isTrue()
    }

    @Test
    fun `표식이 없는 원문은 새 목록을 작성할 수 있다`() {
        assertThat(hasMarkerChanges("사과와 배를 가져오세요.", "- 사과\n- 배")).isFalse()
    }

    @Test
    fun `대응하는 글머리 기호만 복원하고 초안의 다른 글자와 줄바꿈은 보존한다`() {
        val source = "○ 신청 방법\n- 서류를 내세요.\n  * 확인서\n\n※ 기간을 확인하세요."
        val draft = "○ 신청하는 방법\r\n• 서류를 내세요.  \r\n  ◦ 확인서\r\n\r\n※ 날짜를 살피세요.\r\n"
        val restored = restoreEquivalentBullets("$source\n", draft)
        assertThat(restored)
            .isEqualTo("○ 신청하는 방법\r\n- 서류를 내세요.  \r\n  * 확인서\r\n\r\n※ 날짜를 살피세요.\r\n")
        assertThat(hasMarkerChanges(source, restored)).isFalse()
    }

    @Test
    fun `항목 이동 추가 삭제와 위계 변경이 의심되면 복원하지 않는다`() {
        val source = "- 접수 안내\n- 결과 공지"
        val drafts =
            listOf(
                "• 결과 공지\n• 접수 안내",
                "• 접수 안내\n• 결과 공지\n• 문의",
                "• 접수 안내",
                "• 접수 안내\n  ◦ 결과 공지",
                "• 접수 안내\n\n• 결과 공지",
                "- 접수 안내\n• 결과 공지",
                "• 신청하세요.\n• 결과를 보세요.",
            )
        for (draft in drafts) assertThat(restoreEquivalentBullets(source, draft)).isEqualTo(draft)
    }

    @Test
    fun `제목 주의사항 번호 표와 새 목록은 글머리 기호 교체로 취급하지 않는다`() {
        val pairs =
            listOf(
                "○ 제목\n- 안내" to "• 제목\n• 안내",
                "※ 주의\n- 안내" to "• 주의\n• 안내",
                "1. 순서\n- 안내" to "• 순서\n• 안내",
                "- 안내\n| 항목 | 상태 |" to "• 안내\n| 항목 | 상태 |",
                "- 항목\t상태" to "• 항목\t상태",
                "안내\n접수" to "안내\n• 접수",
            )
        for ((source, draft) in pairs) assertThat(restoreEquivalentBullets(source, draft)).isEqualTo(draft)
    }

    @Test
    fun `같은 목록의 항목을 여러 줄로 나누는 표현은 허용한다`() {
        val source = "○ 준비\n- 신분증과 신청서를 내세요.\n- 결과를 확인하세요."
        val draft = "○ 준비하는 방법\n- 신분증을 내세요.\n- 신청서를 내세요.\n- 결과를 확인해요."
        assertThat(hasMarkerChanges(source, draft)).isTrue()
        assertThat(isPresentationOnlyMarkerExpansion(source, draft)).isTrue()
        assertThat(isPresentationOnlyMarkerExpansion(source, source)).isFalse()
    }

    @Test
    fun `원문의 인라인 번호를 같은 순서로 각 줄에 놓는 표현은 허용한다`() {
        val source = "○ 신청\n순서는 1) 준비 2) 방문 3) 접수입니다.\n※ 일정 확인"
        val draft = "○ 신청하는 방법\n1) 준비하세요.\n2) 방문하세요.\n3) 접수하세요.\n※ 일정을 확인하세요."
        assertThat(hasMarkerChanges(source, draft)).isTrue()
        assertThat(isPresentationOnlyMarkerExpansion(source, draft)).isTrue()
    }

    @Test
    fun `기존 별표 띄어쓰기와 원문 원번호의 줄 분리가 함께 있어도 허용한다`() {
        val source = "○ 신청\n*지원 조건\n① 항목\n② 예산 ③ 금액 안내\n④ 산출 근거"
        val draft = "○ 신청\n* 지원 조건\n① 항목\n② 예산\n③ 금액을 적어요.\n④ 산출 근거"
        assertThat(hasMarkerChanges(source, draft)).isTrue()
        assertThat(isPresentationOnlyMarkerExpansion(source, draft)).isTrue()
        assertThat(isPresentationOnlyMarkerExpansion(source, draft.replace("③ 금액을 적어요.\n", ""))).isFalse()
        assertThat(isPresentationOnlyMarkerExpansion(source, draft.replace("③", "⑤"))).isFalse()
    }

    @Test
    fun `기존 인라인 주의와 각주를 줄 앞에 두되 다른 제목에 붙이지 않는다`() {
        val source = "○ 항목\n- 준비 (신청서 제출) * 누락 주의 ※ 연락처 확인\n○ 지역\n- 가나다군 * 「관련 규정」 확인"
        val draft = "○ 항목\n- 준비\n* 누락 주의\n※ 연락처 확인\n○ 지역\n- 가나다군\n* 「관련 규정」 확인"
        assertThat(hasMarkerChanges(source, draft)).isTrue()
        assertThat(isPresentationOnlyMarkerExpansion(source, draft)).isTrue()
        assertThat(isPresentationOnlyMarkerExpansion(source, draft.replace("* 누락 주의\n", ""))).isFalse()
        assertThat(isPresentationOnlyMarkerExpansion(source, draft.replace("※ 연락처 확인\n○ 지역", "○ 지역\n※ 연락처 확인")))
            .isFalse()
    }

    @Test
    fun `강조 구분선과 수식의 별표는 각주 추가의 근거가 되지 않는다`() {
        val notes = listOf("*강조*", "* * *", "***", "산식 (가) * 나", "산식 3 * 4", "문장. * 강조*")
        val draft = "○ 안내\n* 설명을 확인하세요.\n- 문의"
        for (note in notes) {
            val source = "○ 안내\n$note\n- 문의"
            assertThat(isPresentationOnlyMarkerExpansion(source, draft)).isFalse()
        }
    }

    @Test
    fun `기존 목록이나 주의 표식을 옮기거나 새 목록을 만들면 허용하지 않는다`() {
        val source = "○ 준비\n- 신분증\n※ 기한\n○ 문의\n전화 상담"
        val drafts =
            listOf(
                "○ 준비\n- 신분증\n※ 기한\n○ 문의\n- 전화 상담",
                "○ 준비\n• 신분증\n- 신청서\n※ 기한\n○ 문의\n전화 상담",
                "○ 준비\n- 신분증\n- 신청서\n○ 문의\n전화 상담",
                "○ 준비\n- 신분증\n- 신청서 ※ 기한\n○ 문의\n전화 상담",
                "○ 준비\n- 신분증\n○ 문의\n- 전화 상담\n※ 기한",
            )
        for (draft in drafts) assertThat(isPresentationOnlyMarkerExpansion(source, draft)).isFalse()
        assertThat(isPresentationOnlyMarkerExpansion("○ 준비\n안내", "○ 준비\n- 안내")).isFalse()
    }

    @Test
    fun `번호가 새로 생기거나 빠지고 순서와 위치가 바뀌면 허용하지 않는다`() {
        val source = "○ 준비\n1) 준비\n순서는 2) 방문 3) 접수입니다."
        val drafts =
            listOf(
                "○ 준비\n1) 준비\n2) 방문\n3) 접수\n4) 제출",
                "○ 준비\n1) 준비\n2) 방문",
                "○ 준비\n1) 준비\n3) 접수\n2) 방문",
                "○ 준비\n1) 준비\n2) 방문\n2) 중복\n3) 접수",
                "○ 준비\n순서는 1) 준비\n2) 방문\n3) 접수",
            )
        for (draft in drafts) assertThat(isPresentationOnlyMarkerExpansion(source, draft)).isFalse()
    }

    @Test
    fun `URL과 날짜의 표기를 인라인 번호로 해석하지 않는다`() {
        val source = "○ 안내\nhttps://example.test/1) 방문 링크\n발표 2026. 3. 19. 오전"
        assertThat(isPresentationOnlyMarkerExpansion(source, "○ 안내\n1) 방문 링크")).isFalse()
        assertThat(isPresentationOnlyMarkerExpansion(source, "○ 안내\n3. 발표 날짜")).isFalse()
    }

    @Test
    fun `문장 후처리에서도 원문 표식을 지우지 않는다`() {
        val text = "○ 결과\n- 발표\n * 면접\n※ 통과자 안내"
        assertThat(postprocess("```text\n$text\n```")).isEqualTo(text)
    }

    @Test
    fun `줄바꿈으로 갈라진 ※ 안내는 잡음 줄 정리로 다시 한 줄로 붙어 표식 변화가 아니다`() {
        val source = "※ 안내"
        val draft = "※\n안내"
        val cleaned = cleanEasyText(draft)
        assertThat(cleaned).isEqualTo(source)
        assertThat(hasMarkerChanges(source, cleaned)).isFalse()
    }
}
