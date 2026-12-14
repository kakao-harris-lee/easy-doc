package kr.easydoc.core.easyread

/**
 * 원문 위치를 찾는 제목·목록·주의 표식. 날짜의 점, 음수, 전화번호의 붙임표,
 * 표의 빈 값 '-'는 항목 표식으로 세지 않는다. ※는 문장 안에서도 안내의 시작이다.
 */
internal const val DOCUMENT_LINE_MARKER_PATTERN =
    """(?m)^[\t ]*([○●□■◎◇◆▶▷•◦①-⑳]|[-*](?=[\t ]+\S)|""" +
        """(?:\d{1,3}|[가나다라마바사아자차카타파하])[.)](?=[\t ]*[^\d\s]))(?=[\t ]*\S)"""

internal const val SIMPLE_BULLETS = "-*•◦"

private val DOCUMENT_MARKER = Regex("$DOCUMENT_LINE_MARKER_PATTERN|※")

/** 표식만 순서대로 추출한다. 원문이나 주변 문장을 진단 값에 복사하지 않는다. */
fun documentMarkers(text: String): List<String> =
    DOCUMENT_MARKER.findAll(text).map { it.groups[1]?.value ?: "※" }.toList()

/**
 * 원문에 표식이 있으면 종류·개수·순서를 유지해야 한다. 없으면 새 목록 작성을 허용한다.
 * 들여쓰기나 ※ 안내를 다음 줄로 옮기는 것은 허용한다. 같은 표식끼리의 의미상 위치가
 * 바뀌었는지는 이 검사만으로 판단할 수 없어 프롬프트와 원문 대조로 함께 확인한다.
 */
fun hasMarkerChanges(
    source: String,
    draft: String,
): Boolean {
    val expected = documentMarkers(source)
    return expected.isNotEmpty() && expected != documentMarkers(draft)
}

/**
 * 줄과 항목을 일대일로 대조할 수 있을 때 초안의 글머리 기호만 원문 표기로 되돌린다.
 * 항목 본문이나 목록 구조가 달라진 초안은 기존 표식 검사와 보정 경로에 맡긴다.
 */
fun restoreEquivalentBullets(
    source: String,
    draft: String,
): String {
    val sourceLines = source.lineSequence().iterator()
    val draftLines = draft.lineSequence().iterator()
    val listMarkers = mutableMapOf<Int, Pair<Char, Char>>()
    var draftLineStart = 0
    var restored: StringBuilder? = null
    while (sourceLines.hasNext() && draftLines.hasNext()) {
        val original = sourceLines.next()
        val converted = draftLines.next()
        val markerIndex =
            alignedBulletIndex(original, converted)
                ?.takeIf { recordListMarkers(listMarkers, it, original, converted) }
                ?: return draft
        if (markerIndex >= 0 && original[markerIndex] != converted[markerIndex]) {
            val output = restored ?: StringBuilder(draft)
            output.setCharAt(draftLineStart + markerIndex, original[markerIndex])
            restored = output
        }
        draftLineStart = nextLineStart(draft, draftLineStart + converted.length)
    }
    return if (sourceLines.hasNext() || draftLines.hasNext()) draft else restored?.toString() ?: draft
}

private fun recordListMarkers(
    listMarkers: MutableMap<Int, Pair<Char, Char>>,
    markerIndex: Int,
    source: String,
    draft: String,
): Boolean {
    if (markerIndex < 0) {
        listMarkers.clear()
        return true
    }
    val markers = source[markerIndex] to draft[markerIndex]
    val previous = listMarkers.putIfAbsent(markerIndex, markers)
    return previous == null || previous == markers
}

/** -1은 서로 대응하는 일반 줄이고, null은 줄이나 목록 구조가 달라졌다는 뜻이다. */
private fun alignedBulletIndex(
    source: String,
    draft: String,
): Int? =
    when {
        source.isBlank() -> if (draft.isBlank()) -1 else null
        draft.isBlank() -> null
        else -> sharedLineIndent(source, draft)?.let { matchBulletContent(source, draft, it) }
    }

private fun sharedLineIndent(
    source: String,
    draft: String,
): Int? {
    val indent = source.indexOfFirst { it != ' ' && it != '\t' }
    val draftIndent = draft.indexOfFirst { it != ' ' && it != '\t' }
    if (indent != draftIndent || !source.regionMatches(0, draft, 0, indent)) return null
    return indent.takeUnless { hasTableOrFence(source, it) || hasTableOrFence(draft, it) }
}

private fun matchBulletContent(
    source: String,
    draft: String,
    indent: Int,
): Int? {
    val originalBody = bulletBody(source, indent)
    val draftBody = bulletBody(draft, indent)
    return when {
        originalBody != null && originalBody == draftBody -> indent
        originalBody == null && draftBody == null && documentMarkers(source) == documentMarkers(draft) -> -1
        else -> null
    }
}

private fun hasTableOrFence(
    line: String,
    indent: Int,
): Boolean =
    '|' in line || line.indexOf('\t', indent) >= 0 || line.startsWith("```", indent) || line.startsWith("~~~", indent)

private fun bulletBody(
    line: String,
    indent: Int,
): String? {
    if (line[indent] !in SIMPLE_BULLETS || line.getOrNull(indent + 1) != ' ') return null
    val body = line.substring(indent + 2).trimEnd()
    return body.takeIf {
        it.isNotEmpty() && !it.first().isWhitespace() && !it.startsWith('#') &&
            it.any(Char::isLetterOrDigit) && !DOCUMENT_MARKER.containsMatchIn(it)
    }
}

private fun nextLineStart(
    text: String,
    end: Int,
): Int =
    when {
        end == text.length -> end
        text[end] == '\r' && text.getOrNull(end + 1) == '\n' -> end + 2
        else -> end + 1
    }
