package kr.easydoc.core.easyread

// Require a blank before and after inline ordinals. Dotted forms can be dates or decimals.
// Accept compact stars only when they open a note with no closing star on the same line.
private val EXPANSION_MARKER =
    Regex(
        DOCUMENT_LINE_MARKER_PATTERN +
            """|^[\t ]*(?<tightStar>\*)(?=[가-힣])(?![^*\r\n]*+\*)""" +
            """|(?<=[).])[\t ]+(?<inlineStar>\*)(?=[\t ]+[가-힣]{2})(?![^*\r\n]*+\*)""" +
            """|(?<!\S)(?<quotedStar>\*)(?=[\t ]+「)(?![^*\r\n]*+\*)""" +
            """|^[\t ]*(?<leadingNotice>※)|(?<!\S)(?<inlineNumber>[1-9]\d{0,2}\)|[①-⑳])(?=[\t ]+[^\d\s])|※""",
    )

private val STAR_SEPARATOR = Regex("""(?m)^[\t ]*\*(?:[\t ]*\*){2,}+[\t ]*$""")

/**
 * 제목, 주의, 번호 사이의 기존 글머리표가 그대로 있고 같은 기호만 늘어난 경우와,
 * 원문의 인라인 번호·주의·각주가 같은 순서로 줄 첫머리에 놓인 경우를 인정한다.
 */
fun isPresentationOnlyMarkerExpansion(
    source: String,
    draft: String,
): Boolean =
    !STAR_SEPARATOR.containsMatchIn(source) && !STAR_SEPARATOR.containsMatchIn(draft) &&
        preservesMarkerExpansion(source, draft)

private fun preservesMarkerExpansion(
    source: String,
    draft: String,
): Boolean {
    val original = markerSections(source).iterator()
    val converted = markerSections(draft).iterator()
    var expanded = false
    while (original.hasNext() && converted.hasNext()) {
        val expected = original.next()
        val actual = converted.next()
        if (!preservesSection(expected, actual)) return false
        expanded = expanded || expected != actual
    }
    return !original.hasNext() && !converted.hasNext() && (expanded || hasMarkerChanges(source, draft))
}

private data class BulletMarker(
    val glyph: String,
    val indent: String,
    val startsLine: Boolean,
) {
    fun preserves(expected: BulletMarker?): Boolean =
        expected != null && glyph == expected.glyph && indent == expected.indent && (!expected.startsLine || startsLine)
}

private data class SectionMarker(
    val value: String,
    val startsLine: Boolean,
    val canStartNewLine: Boolean,
)

private data class MarkerSection(
    val bullets: List<BulletMarker>,
    val boundary: SectionMarker?,
)

private fun markerSections(text: String): Sequence<MarkerSection> =
    sequence {
        var bullets = mutableListOf<BulletMarker>()
        for (match in EXPANSION_MARKER.findAll(text)) {
            val lineMarker = match.groups[1]
            val bullet = bulletMarker(text, match, lineMarker)
            if (bullet != null) {
                bullets += bullet
            } else {
                yield(MarkerSection(bullets, sectionMarker(match, lineMarker?.value)))
                bullets = mutableListOf()
            }
        }
        yield(MarkerSection(bullets, null))
    }

private fun bulletMarker(
    text: String,
    match: MatchResult,
    lineMarker: MatchGroup?,
): BulletMarker? {
    val leading = lineMarker?.takeIf { it.value in SIMPLE_BULLETS } ?: match.groups["tightStar"]
    if (leading != null) {
        val indent = text.substring(match.range.first, leading.range.first)
        return BulletMarker(leading.value, indent, startsLine = true)
    }
    val inlineStar = match.groups["inlineStar"] != null || match.groups["quotedStar"] != null
    return if (inlineStar) BulletMarker("*", "", startsLine = false) else null
}

private fun sectionMarker(
    match: MatchResult,
    lineMarker: String?,
): SectionMarker {
    val inlineNumber = match.groups["inlineNumber"]?.value
    val startsLine = lineMarker != null || match.groups["leadingNotice"] != null
    return SectionMarker(
        value = lineMarker ?: inlineNumber ?: "※",
        startsLine = startsLine,
        canStartNewLine = !startsLine,
    )
}

private fun preservesSection(
    expected: MarkerSection,
    actual: MarkerSection,
): Boolean {
    val original = expected.boundary
    val converted = actual.boundary
    val promoted =
        original?.canStartNewLine == true && converted?.startsLine == true && original.value == converted.value
    return (original == converted || promoted) && preservesBullets(expected.bullets, actual.bullets)
}

private fun preservesBullets(
    expected: List<BulletMarker>,
    actual: List<BulletMarker>,
): Boolean {
    val known = expected.filterTo(hashSetOf()) { it.startsLine }
    var index = 0
    for (bullet in actual) {
        when {
            bullet.preserves(expected.getOrNull(index)) -> index++
            bullet !in known -> return false
        }
    }
    return index == expected.size
}
