package kr.easydoc.infrastructure.db

import kr.easydoc.core.crypto.EncryptedField
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.junit.jupiter.api.DisplayName
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.io.TempDir
import java.io.File
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.Paths
import kotlin.io.path.extension
import kotlin.io.path.readText

/**
 * 문서·변환 행에 닿는 제품 SQL 중 소유 매개변수가 걸리지 않은 문장을 전수에서 뽑는다 —
 * 게이트 27 M-3 (`privacy-gate` 판정 §4.2 후보 A).
 */
class OwnershipPredicateGuardTest {
    @TempDir
    lateinit var temp: File

    @Test
    @DisplayName("문서·변환에 닿는 제품 SQL 중 소유 술어가 없는 것은 정확 열거 핀 안에만 있다")
    fun `소유 술어 없는 질의는 핀 안에만 있다`() {
        val accesses = Scanner.scan(sourceRoot())
        Scanner.requireNonEmpty(accesses)

        val unguarded = accesses.filterNot { it.hasOwnerPredicate }

        assertThat(unguarded.map { it.pin })
            .withFailMessage { unguardedFailure(unguarded) }
            .isEqualTo(EXPECTED_UNGUARDED)
    }

    /** 열거 핀이 **자라는 것**을 막는다 — 「새 owner-less SQL + 핀 한 줄」이 통과하던 자리다. */
    @Test
    @DisplayName("소유 술어 없는 문장의 **개수 상한** — 핀을 늘리는 편집이 조용히 통과하지 않는다")
    fun `미방어 문장 개수가 상한 안이다`() {
        assertThat(EXPECTED_UNGUARDED)
            .withFailMessage(
                "미방어 문장 열거가 %d 개다 — 상한 %d 을 넘었다. 늘어난 문장에 소유 술어를 " +
                    "붙이는 것이 답이고, 상한을 올리는 것은 이 가드가 승인하는 소유권 우회를 " +
                    "늘리는 일이다(상한은 이력 라쳇이 지킨다).",
                EXPECTED_UNGUARDED.size,
                MAX_UNGUARDED_STATEMENTS,
            ).hasSizeLessThanOrEqualTo(MAX_UNGUARDED_STATEMENTS)
    }

    @Test
    @DisplayName("**빈 분모는 통과가 아니다** — 대상 문장을 하나도 못 찾으면 빨강이다")
    fun `빈 분모는 통과가 아니다`() {
        assertThat(Scanner.scan(sourceRoot()).map { it.pin })
            .describedAs("문서·변환에 닿는 제품 SQL 인구조사 — 늘거나 줄면 그 diff 가 리뷰에 올라가야 한다")
            .isEqualTo(EXPECTED_STATEMENTS)

        assertThatThrownBy { Scanner.requireNonEmpty(emptyList()) }
            .hasMessageContaining("한 건도 찾지 못했다")
        assertThatThrownBy { Scanner.requireNonEmpty(Scanner.scan(emptyRoot())) }
            .hasMessageContaining("한 건도 찾지 못했다")
    }

    @Test
    @DisplayName("`settings.gradle.kts` 가 선언한 모듈이 전부 분모에 기여한다 — 모듈이 통째로 빠지지 않는다")
    fun `선언된 모듈이 전부 분모에 들어 있다`() {
        val root = sourceRoot()
        val scanned = Scanner.productSources(root).map { root.relativize(it).first().toString() }.toSet()

        assertThat(Scanner.declaredModules(root))
            .describedAs("선언 모듈 전부가 제품 소스 스캔에 기여해야 한다 — 하나가 빠지면 그 모듈의 SQL 이 통째로 탐지 밖이다")
            .isNotEmpty()
            .allSatisfy { module -> assertThat(scanned).contains(module) }
    }

    @Test
    @DisplayName("스캐너 음성 대조 — 소유 술어 없는 질의는 잡고, 조인으로 소유를 좁힌 질의는 통과시킨다")
    fun `스캐너가 소유 술어의 유무를 가른다`() {
        val unguarded = probe("unguarded", "SELECT $column FROM $conversions WHERE id = :id")
        val guarded =
            probe(
                "guarded",
                "SELECT c.$column FROM $conversions c JOIN $documents d ON d.id = c.document_id " +
                    "WHERE c.id = :id AND d.user_id = :ownerId",
            )

        assertThat(unguarded.single().hasOwnerPredicate).isFalse()
        assertThat(guarded.single().hasOwnerPredicate).isTrue()
    }

    @Test
    @DisplayName("**주석에 든 소유 술어는 방어가 아니다** — `--` 로 죽은 술어를 방어로 세지 않는다")
    fun `줄 주석에 든 소유 술어는 방어가 아니다`() {
        val commented =
            probe(
                "line-commented",
                "SELECT c.$column FROM $conversions c JOIN $documents d ON d.id = c.document_id " +
                    "WHERE c.id = :id -- AND d.user_id = :ownerId",
            )

        assertThat(commented.single().hasOwnerPredicate)
            .describedAs(
                "`--` 뒤는 PostgreSQL 이 무시한다. 실제 질의에 소유 조건이 없는데 방어가 있다고 읽으면 " +
                    "이 가드가 소유권 우회를 승인한다 — fail-open 이다",
            ).isFalse()
    }

    @Test
    @DisplayName("**블록 주석에 든 소유 술어도 방어가 아니다** — `/* */` 안은 질의가 아니다")
    fun `블록 주석에 든 소유 술어는 방어가 아니다`() {
        val commented =
            probe(
                "block-commented",
                "SELECT c.$column FROM $conversions c JOIN $documents d ON d.id = c.document_id " +
                    "WHERE c.id = :id /* AND d.user_id = :ownerId */",
            )

        assertThat(commented.single().hasOwnerPredicate)
            .describedAs("`/* */` 안도 PostgreSQL 이 무시한다 — 줄 주석과 같은 fail-open 이다")
            .isFalse()
    }

    @Test
    @DisplayName("**중첩 블록 주석**도 끝까지 걷어낸다 — 첫 닫힘에서 끊으면 죽은 술어가 되살아난다")
    fun `중첩 블록 주석에 든 소유 술어는 방어가 아니다`() {
        val nested =
            probe(
                "nested-comment",
                "SELECT c.$column FROM $conversions c JOIN $documents d ON d.id = c.document_id " +
                    "WHERE c.id = :id /* 보류 /* 사유 */ AND d.user_id = :ownerId */",
            )

        assertThat(nested.single().hasOwnerPredicate)
            .describedAs(
                "PostgreSQL 블록 주석은 중첩한다 — 첫 닫힘에서 끊는 비탐욕 정규식이라면 " +
                    "`AND d.user_id = :ownerId` 를 주석 밖으로 남겨 fail-open 이 된다",
            ).isFalse()
    }

    @Test
    @DisplayName("주석 제거가 **참인 술어를 깨뜨리지 않는다** — 술어 뒤에 붙은 설명 주석은 무해하다")
    fun `살아 있는 술어 뒤의 주석은 술어를 죽이지 않는다`() {
        val guarded =
            probe(
                "trailing-comment",
                "SELECT c.$column FROM $conversions c JOIN $documents d ON d.id = c.document_id " +
                    "WHERE c.id = :id AND d.user_id = :ownerId -- 소유자로 좁힌다",
            )

        assertThat(guarded.single().hasOwnerPredicate)
            .describedAs("주석 제거는 죽은 술어만 지워야 한다 — 살아 있는 술어까지 지우면 과잉 탐지로 뒤집힌다")
            .isTrue()
    }

    @Test
    @DisplayName("**문자열 리터럴에 든 소유 술어는 방어가 아니다** — 게이트 28 P-7 #3 의 미선언 갈래")
    fun `문자열 리터럴에 든 소유 술어는 방어가 아니다`() {
        val literal =
            probe(
                "literal",
                "SELECT 'user_id = :ownerId' AS note, c.$column FROM $conversions c WHERE c.id = :id",
            )

        assertThat(literal.single().hasOwnerPredicate)
            .describedAs(
                "작은따옴표 안은 **값**이다 — 실제 질의에 소유 조건이 없다. 반례 5종 중 넷은 이미 " +
                    "「막지 못하는 것」에 선언돼 있었고 이 갈래만 미선언이었다(리더 판정 P-7)",
            ).isFalse()
    }

    @Test
    @DisplayName("리터럴 걷어내기가 **참인 술어를 깨뜨리지 않는다** — 리터럴과 술어가 한 문장에 있어도")
    fun `리터럴 뒤의 살아 있는 술어는 살아 남는다`() {
        val guarded =
            probe(
                "literal-then-predicate",
                "SELECT c.$column FROM $conversions c JOIN $documents d ON d.id = c.document_id " +
                    "WHERE c.status = 'done' AND d.user_id = :ownerId",
            )

        assertThat(guarded.single().hasOwnerPredicate)
            .describedAs("리터럴 걷어내기가 리터럴 **밖**을 지우면 과잉 탐지로 뒤집힌다 — 이 방향을 고정한다")
            .isTrue()
    }

    @Test
    @DisplayName("소유 열을 매개변수가 아닌 것과 묶은 비교는 소유 술어가 아니다 — 과소 탐지 0")
    fun `컬럼끼리의 비교는 소유 술어가 아니다`() {
        val joined = probe("joined", "SELECT 1 FROM $documents d JOIN owners o ON d.user_id = o.user_id")

        assertThat(joined.single().hasOwnerPredicate).isFalse()
    }

    @Test
    @DisplayName("소문자 SQL 과 감시 대상 아닌 테이블을 가른다 — 대소문자로 빠져나갈 수 없다")
    fun `대소문자와 대상 테이블을 가른다`() {
        val lower = probe("lower", "select id from $documents where id = :id")
        val other = probe("other", "SELECT id FROM workspaces WHERE id = :id")

        assertThat(lower.single().hasOwnerPredicate).isFalse()
        assertThat(other).isEmpty()
    }

    @Test
    @DisplayName("SQL 동사를 찾을 수 없는 문장은 조용히 넘기지 않고 끊는다")
    fun `해석할 수 없는 문장은 끊는다`() {
        assertThatThrownBy { probe("verbless", "잘린 조각 FROM $documents WHERE id = :id") }
            .hasMessageContaining("SQL 동사")
    }

    /** probe 가 쓰는 테이블·열 이름. 리터럴로 적지 않고 [EncryptedField] 에서 조립한다. */
    private val documents: String get() = EncryptedField.DOCUMENT_SOURCE_TEXT.wireName.substringBefore('.')
    private val conversions: String get() = EncryptedField.CONVERSION_EASY_TEXT.wireName.substringBefore('.')
    private val column: String get() = EncryptedField.CONVERSION_EASY_TEXT.wireName.substringAfter('.')

    /** 합성 소스 하나를 스캐너에 먹인다. */
    private fun probe(
        name: String,
        sql: String,
    ): List<Scanner.TableAccess> {
        val directory = File(temp, "$name/src/main/kotlin").apply { mkdirs() }
        File(directory, "Probe.kt").writeText("package probe\n\nval sql = \"\"\"\n$sql\n\"\"\"\n")
        return Scanner.scan(File(temp, name).toPath())
    }

    /** 아무 소스도 없는 루트. 「분모 0」을 합성 인자가 아니라 실제 훑기로 만든다. */
    private fun emptyRoot(): Path {
        File(temp, "empty/src/main/kotlin").mkdirs()
        return File(temp, "empty").toPath()
    }

    private fun unguardedFailure(unguarded: List<Scanner.TableAccess>): String =
        "문서·변환 행에 닿는 제품 SQL 중 소유 매개변수가 걸리지 않은 문장 목록이 핀과 다르다.\n" +
            unguarded.joinToString("\n") { "  - ${it.pin}\n      ${it.statement}" } +
            "\n  기대(정확 열거 핀):\n" +
            EXPECTED_UNGUARDED.joinToString("\n") { "  - $it" } +
            "\n  늘었다면 그 문장이 남의 행을 내줄 수 있는지 먼저 판정하라 — 사용자 요청 경로라면\n" +
            "  소유 조건을 SQL `WHERE` 안에 넣어야 한다(읽고 나서 비교하는 형태는 금지다).\n" +
            "  줄었다면 지켜지던 질의가 사라진 것이니 그것도 diff 로 설명돼야 한다.\n" +
            "  핀은 면제 목록이 아니라 인구조사다 — 이름 패턴으로 예외를 만들지 마라."

    private fun sourceRoot(): Path {
        val configured =
            System.getProperty(SOURCE_ROOT_PROPERTY)
                ?: error(
                    "시스템 프로퍼티 $SOURCE_ROOT_PROPERTY 가 없다. 이 가드는 제품 소스 전수를 훑어야 " +
                        "의미가 있는데, 경로를 못 찾으면 0개 파일을 훑고 통과한다 — 그것은 통과가 아니라 미검사다.",
                )
        val root = Paths.get(configured)
        check(Files.isDirectory(root)) { "소스 루트가 디렉터리가 아니다: $root" }
        return root
    }

    /** 감시 테이블에 닿는 SQL 문장을 제품 소스에서 뽑고, 소유 매개변수의 유무를 판정한다. */
    private object Scanner {
        /** 감시 테이블에 닿는 문장 하나. */
        data class TableAccess(
            val file: String,
            val verb: String,
            val tables: List<String>,
            val statement: String,
            val hasOwnerPredicate: Boolean,
        ) {
            /** 핀에 적히는 표기. */
            val pin: String get() = "$file | $verb [${tables.joinToString(", ")}]"
        }

        /** 감시 대상 테이블. 열거가 아니라 [EncryptedField] 에서 파생한다. */
        private val TABLES: List<String> =
            EncryptedField.entries
                .map { it.wireName.substringBefore('.') }
                .distinct()
                .sorted()

        /** 문장이 이 테이블에 닿는가. 이름 앞의 낱말로 「SQL 안의 테이블 자리」인지 가른다. */
        private val TABLE_REFERENCE =
            Regex("""\b(?:FROM|JOIN|UPDATE|INTO)\s+(${TABLES.joinToString("|")})\b""", RegexOption.IGNORE_CASE)

        private val VERB = Regex("""\b(SELECT|INSERT|UPDATE|DELETE|WITH)\b""", RegexOption.IGNORE_CASE)

        /**
         * 소유 열을 매개변수와 묶은 자리. 이름 붙은 매개변수(`:이름`)와 위치 매개변수(`?`)
         * 둘 다 받는다. 컬럼끼리의 비교는 받지 않는다 — 그것은 소유를 좁히지 않는다.
         */
        private val OWNER_PREDICATE =
            Regex("""(?<![A-Za-z0-9_])user_id\s*=\s*(?::[A-Za-z_]\w*|\?)""", RegexOption.IGNORE_CASE)

        /** 문장이 끝났다고 볼 자리. 이 저장소의 SQL 은 전부 Kotlin 문자열 안에 산다. */
        private val STATEMENT_END = Regex("""(;|\"\"\"|\")""")

        /** `include("core", …)` 에서 모듈 이름을 뽑는다. */
        private val INCLUDE = Regex("""^include\(([^)]*)\)""", RegexOption.MULTILINE)
        private val QUOTED = Regex("\"([A-Za-z0-9_-]+)\"")

        fun scan(root: Path): List<TableAccess> =
            productSources(root).flatMap { file ->
                accessesIn(root.relativize(file).joinToString("/"), file.readText())
            }

        /**
         * 한 건도 없으면 끊는다. 「위반 0건」과 「대상 0건」은 완전히 다른 상태이고,
         * 후자를 초록으로 두면 이 파일은 아무것도 재지 않으면서 재는 척한다.
         */
        fun requireNonEmpty(accesses: List<TableAccess>) {
            check(accesses.isNotEmpty()) {
                "문서·변환 테이블에 닿는 제품 SQL 을 한 건도 찾지 못했다 — 검사 대상 0건은 통과가 아니라 실패다. " +
                    "스캐너가 소스를 못 읽었거나(경로·확장자·소스셋 이름), 저장 경로가 통째로 사라졌다."
            }
        }

        /** 제품 소스. `src/main` 아래의 `.kt` 를 깊이 제한 없이 걷는다. */
        fun productSources(root: Path): List<Path> =
            Files.walk(root).use { paths ->
                paths
                    .filter { Files.isRegularFile(it) && it.extension == "kt" }
                    .filter { isProductSource(root.relativize(it)) }
                    .sorted()
                    .toList()
            }

        /** `settings.gradle.kts` 의 `include` 선언에서 파생한 모듈 이름. */
        fun declaredModules(root: Path): List<String> {
            val settings = root.resolve("settings.gradle.kts")
            check(Files.isRegularFile(settings)) {
                "$settings 를 찾지 못했다 — 모듈 목록을 파생할 기준이 없다"
            }
            val declaration =
                INCLUDE.find(settings.readText())
                    ?: error("$settings 에 `include(...)` 선언이 없다 — 모듈 목록을 파생할 기준이 없다")
            return QUOTED.findAll(declaration.groupValues[1]).map { it.groupValues[1] }.toList()
        }

        private fun isProductSource(relative: Path): Boolean {
            val parts = relative.map { it.toString() }
            return "src" in parts && "main" in parts && "build" !in parts
        }

        private fun accessesIn(
            file: String,
            text: String,
        ): List<TableAccess> = STATEMENT_END.split(text).mapNotNull { chunk -> accessOf(file, chunk) }

        private fun accessOf(
            file: String,
            chunk: String,
        ): TableAccess? {
            val tables =
                TABLE_REFERENCE
                    .findAll(chunk)
                    .map { it.groupValues[1].lowercase() }
                    .distinct()
                    .sorted()
                    .toList()
            if (tables.isEmpty()) return null
            val excerpt = excerptOf(chunk)
            return TableAccess(
                file = file,
                verb = verbOf(file, chunk, excerpt),
                tables = tables,
                statement = excerpt,
                hasOwnerPredicate = OWNER_PREDICATE.containsMatchIn(LiveSql.of(chunk)),
            )
        }

        /** 문장의 SQL 동사. 못 찾으면 끊는다 — 해석할 수 없는 문장을 조용히 넘기지 않는다. */
        private fun verbOf(
            file: String,
            chunk: String,
            excerpt: String,
        ): String {
            val match =
                VERB.find(chunk)
                    ?: error("$file: 감시 테이블에 닿는 문장에서 SQL 동사를 찾지 못했다 — 조용히 넘기지 않는다: $excerpt")
            return match.groupValues[1].uppercase()
        }

        /** 실패 메시지에만 쓰는 한 줄 요약. 판정에는 쓰지 않는다. */
        private fun excerptOf(chunk: String): String {
            val flat = chunk.split(Regex("""\s+""")).filter { it.isNotEmpty() }.joinToString(" ")
            return if (flat.length <= EXCERPT_LIMIT) flat else flat.take(EXCERPT_LIMIT) + " …"
        }

        private const val EXCERPT_LIMIT = 160
    }

    private companion object {
        const val SOURCE_ROOT_PROPERTY = "easydoc.kotlin.source.root"

        /** 핀 문자열의 경로 앞부분. 목록이 읽히게 하려고 상수로 접는다. */
        private const val MAIN = "infrastructure/src/main/kotlin/kr/easydoc/infrastructure"
        private const val ACTION_GUIDE = "$MAIN/actionguide"
        private const val ACTION_GUIDE_CONTENT = "$ACTION_GUIDE/JdbcActionGuideContentRepository.kt"
        private const val DRAFT_APPLY = "$ACTION_GUIDE/JdbcGuideDraftApplyRepository.kt"
        private const val DRAFT = "$ACTION_GUIDE/JdbcGuideDraftRepository.kt"
        private const val AUTH = "$MAIN/auth"
        private const val DOCUMENT = "$MAIN/document"
        private const val ADMIN = "$MAIN/admin"
        private const val ILLUSTRATION = "$MAIN/illustration"
        private const val GENERATION = "$ILLUSTRATION/generation"
        private const val SUGGESTION = "$ILLUSTRATION/suggestion"

        /** 문서·변환에 닿는 제품 SQL 전부. 소유 술어가 있는 것도 함께 적는다. */
        val EXPECTED_STATEMENTS =
            listOf(
                // 회전 배치는 운영자 내부 경로다. 후보/안내문 각각 커서·행 잠금·재봉인을
                // 수행하며 소유자가 없으므로 아래 미방어 목록에도 정확히 같은 여섯 문장이 있다.
                // ER-28 analysis payload rotation is an operator-only encrypted envelope operation.
                "$ACTION_GUIDE/ActionGuideContentKeyRotation.kt | SELECT [action_guide_analyses]",
                "$ACTION_GUIDE/ActionGuideContentKeyRotation.kt | SELECT [action_guide_analyses]",
                "$ACTION_GUIDE/ActionGuideContentKeyRotation.kt | UPDATE [action_guide_analyses]",
                "$ACTION_GUIDE/ActionGuideContentKeyRotation.kt | SELECT [action_guide_candidates]",
                "$ACTION_GUIDE/ActionGuideContentKeyRotation.kt | SELECT [action_guide_candidates]",
                "$ACTION_GUIDE/ActionGuideContentKeyRotation.kt | UPDATE [action_guide_candidates]",
                "$ACTION_GUIDE/ActionGuideContentKeyRotation.kt | SELECT [action_guides]",
                "$ACTION_GUIDE/ActionGuideContentKeyRotation.kt | SELECT [action_guides]",
                "$ACTION_GUIDE/ActionGuideContentKeyRotation.kt | UPDATE [action_guides]",
                // provider 입력은 작업의 owner+보존기간+본문 revision을 같은 질의에서 확인한다.
                "$ACTION_GUIDE/ActionGuideGenerationInput.kt | SELECT [conversions, documents]",
                // Operator-only key rotation of recovery snapshots and reviewed draft payloads.
                "$ACTION_GUIDE/GuideDraftApplyKeyRotation.kt | SELECT [action_guide_body_snapshots]",
                "$ACTION_GUIDE/GuideDraftApplyKeyRotation.kt | SELECT [action_guide_body_snapshots]",
                "$ACTION_GUIDE/GuideDraftApplyKeyRotation.kt | UPDATE [action_guide_body_snapshots]",
                "$ACTION_GUIDE/GuideDraftApplyKeyRotation.kt | SELECT [action_guide_drafts]",
                "$ACTION_GUIDE/GuideDraftApplyKeyRotation.kt | SELECT [action_guide_drafts]",
                "$ACTION_GUIDE/GuideDraftApplyKeyRotation.kt | UPDATE [action_guide_drafts]",
                // 후보 저장/조회 및 안내문 저장/조회는 모두 사용자 소유·보존 술어가 있다.
                "$ACTION_GUIDE_CONTENT | INSERT [action_guide_candidates, conversions, documents]",
                "$ACTION_GUIDE_CONTENT | SELECT [action_guide_candidates, conversions, documents]",
                "$ACTION_GUIDE_CONTENT | SELECT [action_guide_candidates, conversions, documents]",
                "$ACTION_GUIDE_CONTENT | SELECT [action_guides, conversions, documents]",
                "$ACTION_GUIDE_CONTENT | INSERT [action_guides, conversions, documents]",
                "$ACTION_GUIDE_CONTENT | UPDATE [action_guides, conversions, documents]",
                // 행동 안내 접수의 소유/보존 검증과 worker 완료 직전 본문 버전 재검증.
                // 호출 시작 원장의 문서 글자 수 스냅샷도 소유자 매개변수로 좁힌다.
                // 접수는 변환 잠금 뒤에 문서 잠금을 한 문장 더 잡는다(이슈 #219) — 둘 다 소유 술어가 있다.
                "$ACTION_GUIDE/JdbcActionGuideJobRepository.kt | SELECT [action_guides, conversions, documents]",
                "$ACTION_GUIDE/JdbcActionGuideJobRepository.kt | SELECT [conversions, documents]",
                "$ACTION_GUIDE/JdbcActionGuideJobRepository.kt | SELECT [conversions, documents]",
                "$ACTION_GUIDE/JdbcActionGuideLlmCallLedger.kt | SELECT [documents]",
                // ER-28 user paths all enforce owner and retention in SQL.
                "$ACTION_GUIDE/JdbcGuideAnalysisRepository.kt | SELECT [conversions, documents]",
                "$ACTION_GUIDE/JdbcGuideAnalysisRepository.kt | INSERT [action_guide_analyses, conversions, documents]",
                "$ACTION_GUIDE/JdbcGuideAnalysisRepository.kt | UPDATE [action_guide_analyses, conversions, documents]",
                "$ACTION_GUIDE/JdbcGuideAnalysisRepository.kt | INSERT [action_guide_analyses, conversions, documents]",
                "$ACTION_GUIDE/JdbcGuideAnalysisRepository.kt | SELECT [action_guide_analyses, conversions, documents]",
                // Apply, recovery reads and draft edits retain owner + retention predicates in SQL.
                "$DRAFT_APPLY | SELECT [action_guide_body_snapshots, conversions, documents]",
                "$DRAFT_APPLY | SELECT [action_guide_body_snapshots, conversions, documents]",
                "$DRAFT_APPLY | INSERT [action_guide_body_snapshots, conversions, documents]",
                "$DRAFT_APPLY | UPDATE [conversions, documents]",
                "$DRAFT | INSERT [action_guide_analyses, action_guide_drafts, conversions, documents]",
                "$DRAFT | UPDATE [action_guide_drafts, conversions, documents]",
                "$DRAFT | SELECT [action_guide_drafts, conversions, documents]",
                // 어드민 최소(A1, 2026-09-07) — 관리자 워크스페이스 상세의 「최근 변환」과
                // 오류 화면(`GET /admin/errors`) 셋 다 아래 미방어 목록에도 있다 — 관리자는
                // 의도적으로 워크스페이스를 가로지른다(사유는 그쪽에 적었다). `admin`
                // 패키지가 `auth`보다 알파벳순으로 앞이라 이 목록 맨 앞에 온다.
                // Administrator-only billing operations and their durable worker replay; no user-facing raw store.
                "$ADMIN/JdbcAdminBillingStore.kt | UPDATE [toss_billing_sessions]",
                "$ADMIN/JdbcAdminBillingStore.kt | SELECT [toss_billing_orders]",
                "$ADMIN/JdbcAdminBillingStore.kt | SELECT [toss_billing_orders]",
                "$ADMIN/JdbcAdminBillingStore.kt | SELECT [toss_billing_orders, toss_billing_sessions]",
                "$ADMIN/JdbcAdminBillingStore.kt | INSERT [toss_billing_sessions]",
                "$ADMIN/JdbcAdminBillingStore.kt | UPDATE [toss_billing_sessions]",
                "$ADMIN/JdbcAdminConversionQueryRepository.kt | SELECT [conversions, documents]",
                "$ADMIN/JdbcAdminConversionQueryRepository.kt | SELECT [conversions]",
                "$ADMIN/JdbcAdminConversionQueryRepository.kt | SELECT [conversions, documents]",
                // 관리자 전용 의견 목록과 전체 건수. AdminReachTest가 권한 경계를 검증한다.
                "$ADMIN/JdbcAdminFeedbackQuery.kt | SELECT [conversion_feedback]",
                "$ADMIN/JdbcAdminFeedbackQuery.kt | SELECT [conversion_feedback]",
                // 관리자 결제 시도 조회도 확인한 작업공간 소유자로 SQL 범위를 고정한다.
                "$ADMIN/JdbcAdminMonthlyReportRepository.kt | WITH [toss_billing_orders]",
                // Admin operations metadata only: protected by admin endpoints and no body projection.
                "$ADMIN/JdbcAdminOperationsQuery.kt | SELECT [toss_billing_orders, toss_billing_sessions]",
                "$ADMIN/JdbcAdminOperationsQuery.kt | SELECT [conversions, documents]",
                "$ADMIN/JdbcAdminOperationsQuery.kt | SELECT [conversions, documents]",
                "$ADMIN/JdbcAdminOperationsQuery.kt | SELECT [toss_billing_orders, toss_billing_sessions]",
                // 회원 탈퇴(2.27.0, 계획 `docs/plans/2026-09-09-account-deletion.md`) —
                // `conversion_feedback`(V2)은 FK가 없어 CASCADE가 닿지 않아 사용자 삭제
                // 전에 이 DELETE로 명시로 지운다. 소유 술어(`d.user_id = :userId`)는
                // 서브쿼리 안에 있다 — 아래 미방어 목록에는 없다.
                "$AUTH/JdbcAccountDeletionRepository.kt | DELETE [conversion_feedback, conversions, documents]",
                // 같은 탈퇴 트랜잭션의 명시 문서 삭제 — `users` CASCADE 가 문서를 지날 때 V29 의
                // BEFORE DELETE trigger 가 적는 해제 거래가 이미 사라진 작업 공간·사용자를
                // 가리켜 FK 위반이 나던 자리다. 소유 술어(`user_id = :userId`)가 문장에 직접
                // 있어 아래 미방어 목록에는 없다.
                "$AUTH/JdbcAccountDeletionRepository.kt | DELETE [documents]",
                // 그 삭제 직전에 지울 문서 id 를 읽는 SELECT — `DocumentJobLocks` 가 이 배치의
                // 활성 작업을 미리 잠그는 근거다(문서 여럿을 한 문장으로 지우는 자리라 trigger 의
                // 문서별 잠금만으로는 worker 와 순서가 엇갈린다). 소유 술어(`user_id = :userId`)가
                // 문장에 직접 있어 아래 미방어 목록에는 없다.
                "$AUTH/JdbcAccountDeletionRepository.kt | SELECT [documents]",
                // 미검증 계정 파기 배치(2026-09-07, backlog §1.4 ⑵ ⓐ) — 후보 선택 SELECT 와
                // 건너뛴 건수 카운트 SELECT 둘 다 아래 미방어 목록에 있다. 문서를 가진 계정을
                // 고르는 `NOT EXISTS`/`EXISTS` 서브쿼리가 `documents.user_id` 를 훑지만 값을
                // `:ownerId` 가 아니라 바깥 `users.id` 와 비교한다 — 소유자 요청이 아니라
                // worker 가 스스로 도는 시스템 배치라 소유자를 인자로 받을 자리가 없다.
                "$AUTH/JdbcUnverifiedAccountPurge.kt | SELECT [documents]",
                "$AUTH/JdbcUnverifiedAccountPurge.kt | SELECT [documents]",
                "$AUTH/JdbcWorkspaceRepository.kt | SELECT [documents]",
                "$AUTH/JdbcWorkspaceRepository.kt | SELECT [documents]",
                // 피드백 upsert. 덮어쓰기 팔에 소유 술어가 걸려 아래 미방어 목록에는 없다.
                "$DOCUMENT/JdbcConversionFeedbackRepository.kt | INSERT [conversion_feedback]",
                // 봉인된 의견의 키 회전 두 문장. 아래 미방어 목록에 있다 — 사유는 그쪽에 적었다.
                "$DOCUMENT/JdbcConversionFeedbackRepository.kt | SELECT [conversion_feedback]",
                "$DOCUMENT/JdbcConversionFeedbackRepository.kt | UPDATE [conversion_feedback]",
                // 키 회전 배치(`rotate-keys`)의 후보 커서 질의 넷 — `KeyRotationBatch` KDoc.
                // 넷 다 아래 미방어 목록에 있다. 같은 표기(`SELECT [conversion_feedback]`)가
                // 바로 위 잠금 SELECT 와 겹치는 것은 우연이 아니다 — 회전은 둘 다 소유자가
                // 없는 배치 경로다.
                "$DOCUMENT/JdbcConversionFeedbackRepository.kt | SELECT [conversion_feedback]",
                // 변환 완료 메일 알림(P0-3, 2026-09-04). worker 내부 경로 — `notified_at` 조회·
                // 표시 둘 다 아래 미방어 목록에도 있다(사유는 그쪽에 적었다).
                "$DOCUMENT/JdbcConversionNotificationStore.kt | SELECT [conversions, documents]",
                "$DOCUMENT/JdbcConversionNotificationStore.kt | UPDATE [conversions]",
                "$DOCUMENT/JdbcConversionRepository.kt | SELECT [conversions]",
                "$DOCUMENT/JdbcConversionRepository.kt | UPDATE [conversions]",
                // 변환 키 회전 배치 후보 커서 — 같은 사유(`rotate-keys`, 「내 것」이 없다).
                "$DOCUMENT/JdbcConversionRepository.kt | SELECT [conversions]",
                // 이전 저장 포트 호환 경로도 소유자와 보존기간을 SQL 자체에서 확인한다.
                "$DOCUMENT/JdbcConversionRepository.kt | SELECT [conversions, documents]",
                "$DOCUMENT/JdbcConversionRepository.kt | SELECT [conversions, documents]",
                "$DOCUMENT/JdbcConversionRepository.kt | UPDATE [conversions, documents]",
                // 조회가 `document_originals` 를 **읽는다** — 원본 바이트가 아니라 행의 유무만
                // (`EXISTS`). 서식 유지 판정이 그 사실 하나로 선다. 소유 술어는 그대로 조인 위에
                // 있고, `EXISTS` 는 이미 소유자로 좁혀진 `d.id` 에 걸린다.
                //
                // 같은 문장이 `conversion_feedback` 을 **왼쪽 조인**한다 — 계약
                // `ConversionResponse.feedback_submitted_at` 이 제출 시각을 요구하고, 의견이
                // 없는 변환이 조회에서 사라지면 안 되기 때문이다. 봉인된 자유 의견 열은 고르지
                // 않고, 소유 술어(`d.user_id = :ownerId`)는 그대로 조인 위에 있다.
                "$DOCUMENT/JdbcConversionRepository.kt | " +
                    "SELECT [conversion_feedback, conversions, document_originals, documents]",
                "$DOCUMENT/JdbcConversionRepository.kt | INSERT [conversions]",
                // P0-4 S4 재변환 호출 예산(2026-09-05, V10) — 예약 UPDATE·잔여 조회 SELECT·
                // 정산 UPDATE 셋 다 소유 술어가 문장 자신에 있다(서브쿼리 `WHERE user_id =
                // :ownerId`) — `RESERVE_RECONVERSION_CALLS_SQL`·`RECONVERSION_BUDGET_STATE_SQL`·
                // `SETTLE_RECONVERSION_CALLS_SQL`.
                "$DOCUMENT/JdbcConversionRepository.kt | UPDATE [conversions, documents]",
                "$DOCUMENT/JdbcConversionRepository.kt | SELECT [conversions, documents]",
                "$DOCUMENT/JdbcConversionRepository.kt | UPDATE [conversions, documents]",
                // 문서 삭제 예약 조회(리뷰 HIGH-1, `lockPendingReservation`) — 사용자 요청 경로
                // (`DocumentService.delete`)라 소유 술어(`d.user_id = :ownerId`)가 문장 자신에
                // 있다. 아래 미방어 목록에는 없다.
                "$DOCUMENT/JdbcConversionRepository.kt | SELECT [conversions, documents]",
                "$DOCUMENT/JdbcConversionWorkStore.kt | SELECT [conversions, documents]",
                "$DOCUMENT/JdbcConversionWorkStore.kt | UPDATE [conversions]",
                "$DOCUMENT/JdbcConversionWorkStore.kt | UPDATE [conversions]",
                "$DOCUMENT/JdbcConversionWorkStore.kt | UPDATE [conversions]",
                // 크레딧 예약 CAS 정산(리뷰 HIGH-1, `settleCreditsReserved`) — worker 가 자신이
                // 리스를 쥔 변환의 `credits_reserved` 를 한 번만 0 으로 낮춘다. 소유자를 받을
                // 자리가 없다(위 worker 내부 경로들과 같은 사유).
                "$DOCUMENT/JdbcConversionWorkStore.kt | UPDATE [conversions]",
                "$DOCUMENT/JdbcConversionWorkStore.kt | UPDATE [conversions]",
                // 업로드 원본(V3). 잠금 SELECT 와 회전 UPDATE 는 아래 미방어 목록에 있고,
                // INSERT 와 조회는 `documents.user_id` 를 훑어 소유 술어를 문장 자신에 건다.
                "$DOCUMENT/JdbcDocumentOriginalRepository.kt | SELECT [document_originals]",
                // 업로드 원본 키 회전 배치 후보 커서 — 같은 사유다.
                "$DOCUMENT/JdbcDocumentOriginalRepository.kt | SELECT [document_originals]",
                "$DOCUMENT/JdbcDocumentOriginalRepository.kt | INSERT [document_originals, documents]",
                "$DOCUMENT/JdbcDocumentOriginalRepository.kt | SELECT [document_originals, documents]",
                "$DOCUMENT/JdbcDocumentOriginalRepository.kt | UPDATE [document_originals]",
                // 원문 조회(`GET /documents/{document_id}/source`). **아래 미방어 목록에 없다** —
                // 사용자 요청 경로라 `user_id = :ownerId` 를 문장 자신에 붙였다. 바로 뒤의 같은
                // 표기는 회전이 잠그고 읽는 SELECT 이고, 그쪽은 소유자를 받지 않는다.
                // R4에서 이 조회가 표 구조 payload를 왼쪽 조인으로 같이 읽는다(`findOwnedSource`).
                // 소유·보존 술어는 `WHERE d.user_id = :ownerId AND d.retention_expires_at > now()`
                // 그대로다.
                "$DOCUMENT/JdbcDocumentRepository.kt | SELECT [document_table_structures, documents]",
                "$DOCUMENT/JdbcDocumentRepository.kt | SELECT [documents]",
                "$DOCUMENT/JdbcDocumentRepository.kt | UPDATE [documents]",
                // 문서 키 회전 배치 후보 커서 — 같은 사유다.
                "$DOCUMENT/JdbcDocumentRepository.kt | SELECT [documents]",
                "$DOCUMENT/JdbcDocumentRepository.kt | DELETE [documents]",
                "$DOCUMENT/JdbcDocumentRepository.kt | INSERT [documents]",
                // 목록 질의. 최신 변환에 이어 `conversion_feedback` 도 **왼쪽 조인**한다 —
                // 계약 `DocumentListItem.feedback_submitted_at` 이 제출 시각을 요구하고, 의견을
                // 내지 않은 문서가 목록에서 빠지면 안 되기 때문이다. 소유 술어는 `WHERE
                // d.user_id = :ownerId` 로 문장 자신에 남아 있다.
                "$DOCUMENT/JdbcDocumentRepository.kt | SELECT [conversion_feedback, conversions, documents]",
                // R4 표 구조 저장. `EXISTS (... d.user_id = :ownerId AND d.retention_expires_at
                // > now())` 로 소유와 보존기간을 문장 자신에서 확인한다.
                "$DOCUMENT/JdbcDocumentTableStructureRepository.kt | INSERT [document_table_structures, documents]",
                "$DOCUMENT/JdbcExpiredDocumentPurge.kt | SELECT [conversions]",
                "$DOCUMENT/JdbcExpiredDocumentPurge.kt | DELETE [documents]",
                "$DOCUMENT/JdbcExpiredDocumentPurge.kt | SELECT [conversions, documents]",
                "$DOCUMENT/JdbcExpiredDocumentPurge.kt | SELECT [conversions, documents]",
                // 파기 전 크레딧 예약 해제 배치(2026-09-07 리뷰 HIGH-1,
                // `releasePendingReservations`) — worker 시스템 배치라 소유자를 받을 자리가
                // 없다. 아래 미방어 목록에도 같은 자리에 있다.
                "$DOCUMENT/JdbcExpiredDocumentPurge.kt | SELECT [conversions, documents]",
                // 피드백 자유 의견 파기 배치(2026-09-04, backlog §1.1 「conversion_feedback 의
                // 삭제 경로」 판단 ⑵). 봉투 세 열을 NULL 로 만드는 UPDATE 와 잠금 SELECT 둘
                // 다 아래 미방어 목록에 있다 — worker 의 보존 파기 배치라 소유자를 인자로 받을
                // 자리가 없다(문서 보존 파기와 같은 사유). 순서는 파일 안 정의 순서를 따른다
                // (`nullOutSql` 이 `LOCK_EXPIRED_COMMENTS_SQL` 보다 위에 있다).
                "$DOCUMENT/JdbcFeedbackCommentPurge.kt | UPDATE [conversion_feedback]",
                "$DOCUMENT/JdbcFeedbackCommentPurge.kt | SELECT [conversion_feedback]",
                // 검수 지원 평가 조회·생성·갱신은 사용자 경로라 앞의 다섯 문장이 소유자와
                // 보존기간을 SQL 자체에서 확인한다. 뒤의 세 문장만 운영자 키 회전 경로다.
                "$DOCUMENT/JdbcReviewAssessmentRepository.kt | " +
                    "SELECT [conversions, documents, review_assessments]",
                "$DOCUMENT/JdbcReviewAssessmentRepository.kt | " +
                    "SELECT [conversions, documents, review_assessments]",
                "$DOCUMENT/JdbcReviewAssessmentRepository.kt | " +
                    "SELECT [conversions, documents, review_assessments]",
                "$DOCUMENT/JdbcReviewAssessmentRepository.kt | " +
                    "INSERT [conversions, documents, review_assessments]",
                "$DOCUMENT/JdbcReviewAssessmentRepository.kt | " +
                    "UPDATE [conversions, documents, review_assessments]",
                "$DOCUMENT/JdbcReviewAssessmentRepository.kt | SELECT [review_assessments]",
                "$DOCUMENT/JdbcReviewAssessmentRepository.kt | UPDATE [review_assessments]",
                "$DOCUMENT/JdbcReviewAssessmentRepository.kt | SELECT [review_assessments]",
                // R5 검수 이력 저장(2026-09-21, `docs/reports/2026-09-21-r2-r4-r5-implementation.md`).
                // 스냅샷 INSERT·본문 변경 이벤트 INSERT·이력 목록 SELECT는 소유·보존 술어를
                // 문장 자신에 걸었고, 스냅샷 보존 만료 정리 DELETE도 조인으로 확인한다.
                // 아래 여섯 문장 중 회전 경로 셋은 소유자가 없어 미방어 목록에도 있다.
                // 순서는 파일 안 문장 순서다(잠금 SELECT → 재봉인 UPDATE → 후보 커서 SELECT).
                "$DOCUMENT/JdbcReviewHistoryRepository.kt | INSERT [conversions, documents, review_snapshots]",
                "$DOCUMENT/JdbcReviewHistoryRepository.kt | INSERT [conversions, documents]",
                "$DOCUMENT/JdbcReviewHistoryRepository.kt | DELETE [conversions, documents, review_snapshots]",
                "$DOCUMENT/JdbcReviewHistoryRepository.kt | SELECT [conversions, documents, review_snapshots]",
                "$DOCUMENT/JdbcReviewHistoryRepository.kt | SELECT [review_snapshots]",
                "$DOCUMENT/JdbcReviewHistoryRepository.kt | UPDATE [review_snapshots]",
                "$DOCUMENT/JdbcReviewHistoryRepository.kt | SELECT [review_snapshots]",
                // R4 표 구조 키 회전(`rotate-keys`) — 후보 커서 SELECT와 잠금·재봉인.
                // 아래 미방어 목록에도 같은 세 문장이 있다.
                "$DOCUMENT/TableStructureKeyRotation.kt | SELECT [document_table_structures]",
                "$DOCUMENT/TableStructureKeyRotation.kt | UPDATE [document_table_structures]",
                "$DOCUMENT/TableStructureKeyRotation.kt | UPDATE [document_table_structures]",
                // ER-16 그림 배치. 조회·저장(upsert)·삭제는 사용자 경로라 소유·보존 술어를 SQL
                // 자체에 건다(WHERE EXISTS 서브쿼리 포함). 뒤의 세 문장만 운영자 키 회전 경로다.
                "$ILLUSTRATION/JdbcIllustrationPlacementRepository.kt | " +
                    "SELECT [conversions, documents, illustration_placements]",
                "$ILLUSTRATION/JdbcIllustrationPlacementRepository.kt | " +
                    "INSERT [conversions, documents, illustration_placements]",
                "$ILLUSTRATION/JdbcIllustrationPlacementRepository.kt | " +
                    "DELETE [conversions, documents, illustration_placements]",
                "$ILLUSTRATION/JdbcIllustrationPlacementRepository.kt | SELECT [illustration_placements]",
                "$ILLUSTRATION/JdbcIllustrationPlacementRepository.kt | UPDATE [illustration_placements]",
                "$ILLUSTRATION/JdbcIllustrationPlacementRepository.kt | SELECT [illustration_placements]",
                // R7 ER-18 생성 입력·자산·작업·원장과 두 암호문 가족의 키 회전.
                "$GENERATION/IllustrationGenerationKeyRotation.kt | SELECT [illustration_generation_jobs]",
                "$GENERATION/IllustrationGenerationKeyRotation.kt | SELECT [illustration_generation_jobs]",
                "$GENERATION/IllustrationGenerationKeyRotation.kt | UPDATE [illustration_generation_jobs]",
                "$GENERATION/IllustrationGenerationKeyRotation.kt | SELECT [generated_illustration_assets]",
                "$GENERATION/IllustrationGenerationKeyRotation.kt | UPDATE [generated_illustration_assets]",
                "$GENERATION/IllustrationGenerationKeyRotation.kt | UPDATE [generated_illustration_assets]",
                "$GENERATION/JdbcGeneratedIllustrationAssetRepository.kt | " +
                    "INSERT [conversions, documents, generated_illustration_assets, " +
                    "illustration_generation_jobs, illustration_suggestion_results]",
                "$GENERATION/JdbcGeneratedIllustrationAssetRepository.kt | " +
                    "SELECT [conversions, documents, generated_illustration_assets]",
                "$GENERATION/JdbcGeneratedIllustrationAssetRepository.kt | " +
                    "SELECT [conversions, documents, generated_illustration_assets]",
                "$GENERATION/JdbcGeneratedIllustrationAssetRepository.kt | " +
                    "UPDATE [conversions, documents, generated_illustration_assets]",
                "$GENERATION/JdbcGeneratedIllustrationAssetRepository.kt | " +
                    "UPDATE [conversions, documents, generated_illustration_assets]",
                "$GENERATION/JdbcIllustrationGenerationJobRepository.kt | " +
                    "SELECT [documents, illustration_generation_jobs]",
                "$GENERATION/JdbcIllustrationGenerationJobRepository.kt | SELECT [illustration_generation_jobs]",
                "$GENERATION/JdbcIllustrationGenerationJobRepository.kt | SELECT [conversions, documents]",
                "$GENERATION/JdbcIllustrationGenerationJobRepository.kt | SELECT [conversions, documents]",
                "$GENERATION/JdbcIllustrationGenerationJobRepository.kt | SELECT [illustration_generation_jobs]",
                "$GENERATION/JdbcIllustrationGenerationJobRepository.kt | SELECT [illustration_generation_jobs]",
                "$GENERATION/JdbcIllustrationGenerationJobRepository.kt | SELECT [illustration_generation_jobs]",
                "$GENERATION/JdbcIllustrationGenerationJobRepository.kt | SELECT [illustration_generation_jobs]",
                "$GENERATION/JdbcIllustrationGenerationJobRepository.kt | INSERT [illustration_generation_jobs]",
                "$GENERATION/JdbcIllustrationGenerationJobRepository.kt | WITH [illustration_generation_jobs]",
                "$GENERATION/JdbcIllustrationGenerationJobRepository.kt | WITH [illustration_generation_jobs]",
                "$GENERATION/JdbcIllustrationGenerationJobRepository.kt | SELECT [illustration_generation_jobs]",
                "$GENERATION/JdbcIllustrationGenerationJobRepository.kt | " +
                    "SELECT [conversions, documents, illustration_generation_jobs, illustration_suggestion_results]",
                "$GENERATION/JdbcIllustrationGenerationJobRepository.kt | UPDATE [illustration_generation_jobs]",
                "$GENERATION/JdbcIllustrationGenerationJobRepository.kt | UPDATE [illustration_generation_jobs]",
                "$GENERATION/JdbcIllustrationGenerationLlmCallLedger.kt | SELECT [documents]",
                // R7 ER-17 그림 제안(V35). provider 입력·문서 잠금·접수/조회 context·호출 원장·
                // 결과 저장/조회는 전부 사용자 소유 매개변수로 좁힌다. 가운데 세 문장(키 회전)만
                // 운영자 경로라 아래 미방어 목록에도 같은 이름으로 있다.
                "$SUGGESTION/IllustrationSuggestionGenerationInput.kt | SELECT [conversions, documents]",
                "$SUGGESTION/IllustrationSuggestionResultKeyRotation.kt | " +
                    "SELECT [illustration_suggestion_results]",
                "$SUGGESTION/IllustrationSuggestionResultKeyRotation.kt | " +
                    "SELECT [illustration_suggestion_results]",
                "$SUGGESTION/IllustrationSuggestionResultKeyRotation.kt | " +
                    "UPDATE [illustration_suggestion_results]",
                "$SUGGESTION/JdbcIllustrationSuggestionJobRepository.kt | SELECT [conversions, documents]",
                "$SUGGESTION/JdbcIllustrationSuggestionJobRepository.kt | SELECT [conversions, documents]",
                "$SUGGESTION/JdbcIllustrationSuggestionJobRepository.kt | SELECT [conversions, documents]",
                "$SUGGESTION/JdbcIllustrationSuggestionLlmCallLedger.kt | SELECT [documents]",
                "$SUGGESTION/JdbcIllustrationSuggestionResultRepository.kt | " +
                    "INSERT [conversions, documents, illustration_suggestion_results]",
                "$SUGGESTION/JdbcIllustrationSuggestionResultRepository.kt | " +
                    "SELECT [conversions, documents, illustration_suggestion_results]",
                // 법정 거래 원장은 사용자 탈퇴 이후에도 남는 계정 독립 원장이다. 조회·파기·회전은
                // 관리자/worker 경로이고, 탈퇴 archive는 이미 owner-checked 서비스 경계에서
                // 호출된다. `archiveForUser`의 workspace/user 확인 두 문장은 위 소유 술어
                // 목록에 남고, 여기에는 원장 자체를 다루는 문장만 핀한다.
                "$MAIN/retention/JdbcRetainedTransactionRepository.kt | SELECT [retained_transaction_records]",
                "$MAIN/retention/JdbcRetainedTransactionRepository.kt | SELECT [retained_transaction_records]",
                "$MAIN/retention/JdbcRetainedTransactionRepository.kt | SELECT [retained_transaction_records]",
                "$MAIN/retention/JdbcRetainedTransactionRepository.kt | SELECT [retained_transaction_records]",
                "$MAIN/retention/JdbcRetainedTransactionRepository.kt | SELECT [retained_transaction_decisions]",
                "$MAIN/retention/JdbcRetainedTransactionRepository.kt | " +
                    "SELECT [retained_transaction_decisions, retained_transaction_records]",
                "$MAIN/retention/JdbcRetainedTransactionRepository.kt | DELETE [retained_transaction_decisions]",
                "$MAIN/retention/JdbcRetainedTransactionRepository.kt | " +
                    "DELETE [retained_transaction_decisions, retained_transaction_records]",
                "$MAIN/retention/JdbcRetainedTransactionRepository.kt | INSERT [retained_transaction_decisions]",
                "$MAIN/retention/JdbcRetainedTransactionRepository.kt | SELECT [retained_transaction_records]",
                "$MAIN/retention/JdbcRetainedTransactionRepository.kt | " +
                    "SELECT [retained_transaction_records, toss_billing_orders]",
                "$MAIN/retention/JdbcRetainedTransactionRepository.kt | INSERT [retained_transaction_records]",
                "$MAIN/retention/JdbcRetainedTransactionRepository.kt | UPDATE [retained_transaction_records]",
                "$MAIN/retention/JdbcRetainedTransactionRepository.kt | SELECT [retained_transaction_records]",
                "$MAIN/retention/JdbcRetainedTransactionRepository.kt | SELECT [retained_transaction_decisions]",
                "$MAIN/retention/JdbcRetainedTransactionRepository.kt | SELECT [retained_transaction_decisions]",
                "$MAIN/retention/JdbcRetainedTransactionRepository.kt | SELECT [retained_transaction_records]",
                "$MAIN/retention/JdbcRetainedTransactionRepository.kt | SELECT [toss_billing_sessions]",
                "$MAIN/retention/JdbcRetainedTransactionRepository.kt | SELECT [toss_billing_orders]",
                "$MAIN/retention/JdbcRetainedTransactionRepository.kt | SELECT [toss_billing_orders]",
                "$MAIN/retention/JdbcRetainedTransactionRepository.kt | SELECT [retained_transaction_records]",
                "$MAIN/retention/JdbcRetainedTransactionRepository.kt | UPDATE [retained_transaction_records]",
                "$MAIN/retention/JdbcRetainedTransactionRepository.kt | SELECT [retained_transaction_decisions]",
                "$MAIN/retention/JdbcRetainedTransactionRepository.kt | UPDATE [retained_transaction_decisions]",
                // Billing: public operations first lockOwned(owner, workspace); order ownership is rechecked
                // before receipt/refund. The same durable store is used by trusted renewal/reconciliation workers.
                // TossReachTest covers foreign-owner 404, administrator-only refund and forged webhooks.
                "$BILLING/BillingDeletionGuard.kt | SELECT [toss_billing_orders, toss_billing_sessions]",
                // The paid charge/renewal archive check is a separate orders-only subquery.
                "$BILLING/BillingDeletionGuard.kt | SELECT [toss_billing_orders]",
                // Subscription reads stay behind lockOwned; joined orders also match workspace_id.
                "$BILLING/JdbcSubscriptionStore.kt | SELECT [toss_billing_orders]",
                "$BILLING/JdbcSubscriptionStore.kt | SELECT [toss_billing_orders]",
                // Public callback state/resume reads are bearer-hash lookups. `capture` additionally
                // verifies environment, customer and the bound billing session; `resume` verifies
                // the authenticated workspace owner before the provider completion path. Cleanup,
                // scrub and key rotation are worker-only operations.
                "$BILLING/JdbcTossBillingCallbackStore.kt | INSERT [toss_billing_callbacks]",
                "$BILLING/JdbcTossBillingCallbackStore.kt | SELECT [toss_billing_sessions]",
                "$BILLING/JdbcTossBillingCallbackStore.kt | DELETE [toss_billing_callbacks]",
                "$BILLING/JdbcTossBillingCallbackStore.kt | SELECT [toss_billing_callbacks]",
                "$BILLING/JdbcTossBillingCallbackStore.kt | UPDATE [toss_billing_callbacks]",
                "$BILLING/JdbcTossBillingCallbackStore.kt | SELECT [toss_billing_callbacks]",
                "$BILLING/JdbcTossBillingCallbackStore.kt | UPDATE [toss_billing_callbacks]",
                "$BILLING/JdbcTossBillingCallbackStore.kt | SELECT [toss_billing_callbacks]",
                // Scheduled cancellation and retry inspection share that workspace lock.
                // Expiry is a trusted worker scan; deleted-key hints match fingerprint and environment only.
                "$BILLING/JdbcTossBillingStore.kt | UPDATE [toss_billing_orders]",
                "$BILLING/JdbcTossBillingStore.kt | SELECT [toss_billing_orders]",
                "$BILLING/JdbcTossBillingStore.kt | SELECT [toss_billing_sessions]",
                "$BILLING/JdbcTossBillingStore.kt | SELECT [toss_billing_sessions]",
                "$BILLING/JdbcTossBillingStore.kt | SELECT [toss_billing_orders]",
                "$BILLING/JdbcTossBillingStore.kt | SELECT [toss_billing_sessions]",
                "$BILLING/JdbcTossBillingStore.kt | INSERT [toss_billing_sessions]",
                "$BILLING/JdbcTossBillingStore.kt | SELECT [toss_billing_orders]",
                "$BILLING/JdbcTossBillingStore.kt | INSERT [toss_billing_orders]",
                "$BILLING/JdbcTossBillingStore.kt | SELECT [toss_billing_orders]",
                "$BILLING/JdbcTossBillingStore.kt | UPDATE [toss_billing_orders]",
                "$BILLING/JdbcTossBillingStore.kt | UPDATE [toss_billing_orders]",
                "$BILLING/JdbcTossBillingStore.kt | SELECT [toss_billing_orders]",
                "$BILLING/JdbcTossBillingStore.kt | UPDATE [toss_billing_orders]",
                "$BILLING/JdbcTossBillingStore.kt | SELECT [toss_billing_sessions]",
                "$BILLING/JdbcTossBillingStore.kt | SELECT [toss_billing_sessions]",
                // A verified refund stops renewal and card reuse under the locked workspace owner's predicate.
                "$BILLING/JdbcTossRefundSettlement.kt | SELECT [toss_billing_orders]",
                "$BILLING/JdbcTossRefundSettlement.kt | UPDATE [toss_billing_orders]",
                "$BILLING/JdbcTossRefundSettlement.kt | UPDATE [toss_billing_sessions]",
            )
        // 사용량 집계(2.20.0, U2, `JdbcUsageReadRepository`)는 이 인구조사에 없다 —
        // 2026-09-08 리뷰로 `documents` 표 대신 `llm_calls`(V14)에서 문서 수·문자 수·
        // 크레딧을 유도하도록 바뀌었고, 소유 확인 질의는 `workspaces` 를 읽는다.
        // `documents`·`conversions`·`conversion_feedback`·`document_originals` 넷 다
        // 건드리지 않으므로 이 스캐너의 대상 표 밖이라 애초에 잡히지 않는다.

        /**
         * 그중 소유 매개변수가 걸리지 않은 문장. worker 내부 경로가 변환 행을 집는다.
         *
         * 키 회전 세 쌍(`documents`·`conversions`·`conversion_feedback`)도 여기 있다 —
         * **회전 배치에 「내 것」이 없다.** 운영자가 키 세대를 올릴 때 도는 경로이고, 소유자를
         * 인자로 받을 수 있는 자리가 아니다. 회전이 여는 것은 암호문뿐이고 평문은 호출자에게
         * 나가지 않는다(`EnvelopeRotation`).
         */
        val EXPECTED_UNGUARDED =
            listOf(
                // rotate-keys 운영 경로: 작업이 문서 owner를 인자로 받지 않고, 저장된
                // 봉투를 같은 행 ID/AAD로 재암호화한다. 사용자 조회 경로와 섞이지 않는다.
                // ER-28 analysis payload rotation is an operator-only encrypted envelope operation.
                "$ACTION_GUIDE/ActionGuideContentKeyRotation.kt | SELECT [action_guide_analyses]",
                "$ACTION_GUIDE/ActionGuideContentKeyRotation.kt | SELECT [action_guide_analyses]",
                "$ACTION_GUIDE/ActionGuideContentKeyRotation.kt | UPDATE [action_guide_analyses]",
                "$ACTION_GUIDE/ActionGuideContentKeyRotation.kt | SELECT [action_guide_candidates]",
                "$ACTION_GUIDE/ActionGuideContentKeyRotation.kt | SELECT [action_guide_candidates]",
                "$ACTION_GUIDE/ActionGuideContentKeyRotation.kt | UPDATE [action_guide_candidates]",
                "$ACTION_GUIDE/ActionGuideContentKeyRotation.kt | SELECT [action_guides]",
                "$ACTION_GUIDE/ActionGuideContentKeyRotation.kt | SELECT [action_guides]",
                "$ACTION_GUIDE/ActionGuideContentKeyRotation.kt | UPDATE [action_guides]",
                // Operator-only rotate-keys: same row/AAD re-encryption; no user-visible plaintext.
                "$ACTION_GUIDE/GuideDraftApplyKeyRotation.kt | SELECT [action_guide_body_snapshots]",
                "$ACTION_GUIDE/GuideDraftApplyKeyRotation.kt | SELECT [action_guide_body_snapshots]",
                "$ACTION_GUIDE/GuideDraftApplyKeyRotation.kt | UPDATE [action_guide_body_snapshots]",
                "$ACTION_GUIDE/GuideDraftApplyKeyRotation.kt | SELECT [action_guide_drafts]",
                "$ACTION_GUIDE/GuideDraftApplyKeyRotation.kt | SELECT [action_guide_drafts]",
                "$ACTION_GUIDE/GuideDraftApplyKeyRotation.kt | UPDATE [action_guide_drafts]",
                // 어드민 최소(A1, 2026-09-07) — 위 EXPECTED_STATEMENTS 주석과 같은 사유.
                // 관리자 전용 조회라 소유 술어가 없다(의도적 설계, 관리자는 워크스페이스를
                // 가로지른다) — `AdminConversionQueryRepository` KDoc.
                // Administrator-only billing operations and their durable worker replay; no user-facing raw store.
                "$ADMIN/JdbcAdminBillingStore.kt | UPDATE [toss_billing_sessions]",
                "$ADMIN/JdbcAdminBillingStore.kt | SELECT [toss_billing_orders]",
                "$ADMIN/JdbcAdminBillingStore.kt | SELECT [toss_billing_orders]",
                "$ADMIN/JdbcAdminBillingStore.kt | SELECT [toss_billing_orders, toss_billing_sessions]",
                "$ADMIN/JdbcAdminBillingStore.kt | INSERT [toss_billing_sessions]",
                "$ADMIN/JdbcAdminBillingStore.kt | UPDATE [toss_billing_sessions]",
                "$ADMIN/JdbcAdminConversionQueryRepository.kt | SELECT [conversions, documents]",
                "$ADMIN/JdbcAdminConversionQueryRepository.kt | SELECT [conversions]",
                "$ADMIN/JdbcAdminConversionQueryRepository.kt | SELECT [conversions, documents]",
                // 관리자 전용 의견 목록과 전체 건수. AdminReachTest가 권한 경계를 검증한다.
                "$ADMIN/JdbcAdminFeedbackQuery.kt | SELECT [conversion_feedback]",
                "$ADMIN/JdbcAdminFeedbackQuery.kt | SELECT [conversion_feedback]",
                // Admin operations metadata only: protected by admin endpoints and no body projection.
                "$ADMIN/JdbcAdminOperationsQuery.kt | SELECT [toss_billing_orders, toss_billing_sessions]",
                "$ADMIN/JdbcAdminOperationsQuery.kt | SELECT [conversions, documents]",
                "$ADMIN/JdbcAdminOperationsQuery.kt | SELECT [conversions, documents]",
                "$ADMIN/JdbcAdminOperationsQuery.kt | SELECT [toss_billing_orders, toss_billing_sessions]",
                // 미검증 계정 파기 배치(2026-09-07) — 같은 사유. 후보 선택 SELECT 와 건너뛴
                // 건수 카운트 SELECT 둘 다 `documents.user_id` 를 `users.id` 와 비교할 뿐
                // `:ownerId` 매개변수를 받지 않는다(위 KDoc).
                "$AUTH/JdbcUnverifiedAccountPurge.kt | SELECT [documents]",
                "$AUTH/JdbcUnverifiedAccountPurge.kt | SELECT [documents]",
                "$AUTH/JdbcWorkspaceRepository.kt | SELECT [documents]",
                "$DOCUMENT/JdbcConversionFeedbackRepository.kt | SELECT [conversion_feedback]",
                "$DOCUMENT/JdbcConversionFeedbackRepository.kt | UPDATE [conversion_feedback]",
                // 키 회전 배치(`rotate-keys`)의 후보 커서 질의 넷 — `KeyRotationBatch` KDoc.
                // 운영자가 키 세대를 올릴 때 도는 배치이고, 회전 대상 행 자체가 「내 것」이
                // 아니라 커서(마지막으로 본 id)로 다음 배치를 고른다 — 소유자를 받을 자리가
                // 원래 없다.
                "$DOCUMENT/JdbcConversionFeedbackRepository.kt | SELECT [conversion_feedback]",
                // 변환 완료 메일 알림(P0-3, 2026-09-04) — 대상 조회·`notified_at` 표시 둘 다
                // worker 가 완료 커밋 뒤 스스로 부르는 시스템 경로다. `conversionId` 는 worker
                // 가 방금 자신이 처리한 리스에서 온 값이지 사용자 요청 파라미터가 아니라,
                // 소유자를 받을 자리가 원래 없다(위 파기·회전 배치들과 같은 사유).
                "$DOCUMENT/JdbcConversionNotificationStore.kt | SELECT [conversions, documents]",
                "$DOCUMENT/JdbcConversionNotificationStore.kt | UPDATE [conversions]",
                "$DOCUMENT/JdbcConversionRepository.kt | SELECT [conversions]",
                "$DOCUMENT/JdbcConversionRepository.kt | UPDATE [conversions]",
                "$DOCUMENT/JdbcConversionRepository.kt | SELECT [conversions]",
                "$DOCUMENT/JdbcConversionRepository.kt | INSERT [conversions]",
                "$DOCUMENT/JdbcConversionWorkStore.kt | SELECT [conversions, documents]",
                "$DOCUMENT/JdbcConversionWorkStore.kt | UPDATE [conversions]",
                "$DOCUMENT/JdbcConversionWorkStore.kt | UPDATE [conversions]",
                "$DOCUMENT/JdbcConversionWorkStore.kt | UPDATE [conversions]",
                // 크레딧 예약 CAS 정산(리뷰 HIGH-1, `settleCreditsReserved`) — 위 EXPECTED_STATEMENTS
                // 주석과 같은 사유.
                "$DOCUMENT/JdbcConversionWorkStore.kt | UPDATE [conversions]",
                "$DOCUMENT/JdbcConversionWorkStore.kt | UPDATE [conversions]",
                // 업로드 원본의 키 회전 세 문장 (V3, 회전 후보 커서 하나 포함). 사유는 위 KDoc
                // 과 같다 — 회전 배치다. 이 파일의 INSERT·조회는 여기 없다: 사용자 경로라
                // 소유 술어를 붙였다.
                "$DOCUMENT/JdbcDocumentOriginalRepository.kt | SELECT [document_originals]",
                "$DOCUMENT/JdbcDocumentOriginalRepository.kt | SELECT [document_originals]",
                "$DOCUMENT/JdbcDocumentOriginalRepository.kt | UPDATE [document_originals]",
                "$DOCUMENT/JdbcDocumentRepository.kt | SELECT [documents]",
                "$DOCUMENT/JdbcDocumentRepository.kt | UPDATE [documents]",
                "$DOCUMENT/JdbcDocumentRepository.kt | SELECT [documents]",
                "$DOCUMENT/JdbcDocumentRepository.kt | INSERT [documents]",
                "$DOCUMENT/JdbcExpiredDocumentPurge.kt | SELECT [conversions]",
                "$DOCUMENT/JdbcExpiredDocumentPurge.kt | DELETE [documents]",
                "$DOCUMENT/JdbcExpiredDocumentPurge.kt | SELECT [conversions, documents]",
                "$DOCUMENT/JdbcExpiredDocumentPurge.kt | SELECT [conversions, documents]",
                // 파기 전 크레딧 예약 해제 배치(2026-09-07 리뷰 HIGH-1) — 위 EXPECTED_STATEMENTS
                // 주석과 같은 사유.
                "$DOCUMENT/JdbcExpiredDocumentPurge.kt | SELECT [conversions, documents]",
                // 피드백 자유 의견 파기 배치(2026-09-04) — 같은 사유. 봉투 세 열을 NULL 로
                // 만드는 UPDATE 와 잠금 SELECT 둘 다 여기 있다(순서는 파일 안 정의 순서).
                "$DOCUMENT/JdbcFeedbackCommentPurge.kt | UPDATE [conversion_feedback]",
                "$DOCUMENT/JdbcFeedbackCommentPurge.kt | SELECT [conversion_feedback]",
                // 검수 지원 payload 키 회전의 잠금·재봉인·후보 커서. 평문을 사용자에게
                // 내주는 경로가 아니라 운영자 배치라 소유자 매개변수를 받지 않는다.
                "$DOCUMENT/JdbcReviewAssessmentRepository.kt | SELECT [review_assessments]",
                "$DOCUMENT/JdbcReviewAssessmentRepository.kt | UPDATE [review_assessments]",
                "$DOCUMENT/JdbcReviewAssessmentRepository.kt | SELECT [review_assessments]",
                // R5 검수 스냅샷 키 회전(`ReviewHistoryKeyRotation`이 부르는 잠금·재봉인과
                // 후보 커서). `rotate-keys` 운영 배치라 소유자를 받을 자리가 없다.
                // 순서는 파일 안 문장 순서다(잠금 SELECT → 재봉인 UPDATE → 후보 커서 SELECT).
                "$DOCUMENT/JdbcReviewHistoryRepository.kt | SELECT [review_snapshots]",
                "$DOCUMENT/JdbcReviewHistoryRepository.kt | UPDATE [review_snapshots]",
                "$DOCUMENT/JdbcReviewHistoryRepository.kt | SELECT [review_snapshots]",
                // R4 표 구조 키 회전(`TableStructureKeyRotation`). 같은 사유다.
                "$DOCUMENT/TableStructureKeyRotation.kt | SELECT [document_table_structures]",
                "$DOCUMENT/TableStructureKeyRotation.kt | UPDATE [document_table_structures]",
                "$DOCUMENT/TableStructureKeyRotation.kt | UPDATE [document_table_structures]",
                // ER-16 그림 배치 payload 키 회전의 잠금·재봉인·후보 커서. 조회·저장·삭제 세
                // 문장은 소유·보존 술어를 SQL 자체에 둬 이 목록에 없다.
                "$ILLUSTRATION/JdbcIllustrationPlacementRepository.kt | SELECT [illustration_placements]",
                "$ILLUSTRATION/JdbcIllustrationPlacementRepository.kt | UPDATE [illustration_placements]",
                "$ILLUSTRATION/JdbcIllustrationPlacementRepository.kt | SELECT [illustration_placements]",
                // ER-18 회전은 운영자 배치이고 생성 작업 획득·fencing·정산은 owner-less worker 경로다.
                "$GENERATION/IllustrationGenerationKeyRotation.kt | SELECT [illustration_generation_jobs]",
                "$GENERATION/IllustrationGenerationKeyRotation.kt | SELECT [illustration_generation_jobs]",
                "$GENERATION/IllustrationGenerationKeyRotation.kt | UPDATE [illustration_generation_jobs]",
                "$GENERATION/IllustrationGenerationKeyRotation.kt | SELECT [generated_illustration_assets]",
                "$GENERATION/IllustrationGenerationKeyRotation.kt | UPDATE [generated_illustration_assets]",
                "$GENERATION/IllustrationGenerationKeyRotation.kt | UPDATE [generated_illustration_assets]",
                "$GENERATION/JdbcIllustrationGenerationJobRepository.kt | SELECT [illustration_generation_jobs]",
                "$GENERATION/JdbcIllustrationGenerationJobRepository.kt | SELECT [illustration_generation_jobs]",
                "$GENERATION/JdbcIllustrationGenerationJobRepository.kt | SELECT [illustration_generation_jobs]",
                "$GENERATION/JdbcIllustrationGenerationJobRepository.kt | SELECT [illustration_generation_jobs]",
                "$GENERATION/JdbcIllustrationGenerationJobRepository.kt | SELECT [illustration_generation_jobs]",
                "$GENERATION/JdbcIllustrationGenerationJobRepository.kt | INSERT [illustration_generation_jobs]",
                "$GENERATION/JdbcIllustrationGenerationJobRepository.kt | WITH [illustration_generation_jobs]",
                "$GENERATION/JdbcIllustrationGenerationJobRepository.kt | WITH [illustration_generation_jobs]",
                "$GENERATION/JdbcIllustrationGenerationJobRepository.kt | SELECT [illustration_generation_jobs]",
                "$GENERATION/JdbcIllustrationGenerationJobRepository.kt | UPDATE [illustration_generation_jobs]",
                "$GENERATION/JdbcIllustrationGenerationJobRepository.kt | UPDATE [illustration_generation_jobs]",
                // R7 ER-17 결과 payload 키 회전의 후보 커서·잠금·재봉인. 운영자 배치라 소유자를
                // 인자로 받을 자리가 없다 — 사용자 경로(입력·접수·결과 조회)는 위 인구조사에만 있다.
                "$SUGGESTION/IllustrationSuggestionResultKeyRotation.kt | " +
                    "SELECT [illustration_suggestion_results]",
                "$SUGGESTION/IllustrationSuggestionResultKeyRotation.kt | " +
                    "SELECT [illustration_suggestion_results]",
                "$SUGGESTION/IllustrationSuggestionResultKeyRotation.kt | " +
                    "UPDATE [illustration_suggestion_results]",
                // 보존 원장 조회·파기·회전은 관리자/worker 경로이고, 탈퇴 archive의 user/workspace
                // 선택과 완료 검사는 소유 술어가 있는 별도 문장이다. 원장 자체에는 살아 있는
                // 사용자 요청 owner를 넣을 수 없으며 계정 FK도 의도적으로 없다.
                "$MAIN/retention/JdbcRetainedTransactionRepository.kt | SELECT [retained_transaction_records]",
                "$MAIN/retention/JdbcRetainedTransactionRepository.kt | SELECT [retained_transaction_records]",
                "$MAIN/retention/JdbcRetainedTransactionRepository.kt | SELECT [retained_transaction_records]",
                "$MAIN/retention/JdbcRetainedTransactionRepository.kt | SELECT [retained_transaction_records]",
                "$MAIN/retention/JdbcRetainedTransactionRepository.kt | SELECT [retained_transaction_decisions]",
                "$MAIN/retention/JdbcRetainedTransactionRepository.kt | " +
                    "SELECT [retained_transaction_decisions, retained_transaction_records]",
                "$MAIN/retention/JdbcRetainedTransactionRepository.kt | DELETE [retained_transaction_decisions]",
                "$MAIN/retention/JdbcRetainedTransactionRepository.kt | " +
                    "DELETE [retained_transaction_decisions, retained_transaction_records]",
                "$MAIN/retention/JdbcRetainedTransactionRepository.kt | INSERT [retained_transaction_decisions]",
                "$MAIN/retention/JdbcRetainedTransactionRepository.kt | INSERT [retained_transaction_records]",
                "$MAIN/retention/JdbcRetainedTransactionRepository.kt | UPDATE [retained_transaction_records]",
                "$MAIN/retention/JdbcRetainedTransactionRepository.kt | SELECT [retained_transaction_records]",
                "$MAIN/retention/JdbcRetainedTransactionRepository.kt | SELECT [retained_transaction_decisions]",
                "$MAIN/retention/JdbcRetainedTransactionRepository.kt | SELECT [retained_transaction_decisions]",
                "$MAIN/retention/JdbcRetainedTransactionRepository.kt | SELECT [retained_transaction_records]",
                "$MAIN/retention/JdbcRetainedTransactionRepository.kt | SELECT [toss_billing_sessions]",
                "$MAIN/retention/JdbcRetainedTransactionRepository.kt | SELECT [toss_billing_orders]",
                "$MAIN/retention/JdbcRetainedTransactionRepository.kt | SELECT [toss_billing_orders]",
                "$MAIN/retention/JdbcRetainedTransactionRepository.kt | SELECT [retained_transaction_records]",
                "$MAIN/retention/JdbcRetainedTransactionRepository.kt | UPDATE [retained_transaction_records]",
                "$MAIN/retention/JdbcRetainedTransactionRepository.kt | SELECT [retained_transaction_decisions]",
                "$MAIN/retention/JdbcRetainedTransactionRepository.kt | UPDATE [retained_transaction_decisions]",
                // Billing: public operations first lockOwned(owner, workspace); order ownership is rechecked
                // before receipt/refund. The same durable store is used by trusted renewal/reconciliation workers.
                // TossReachTest covers foreign-owner 404, administrator-only refund and forged webhooks.
                "$BILLING/BillingDeletionGuard.kt | SELECT [toss_billing_orders, toss_billing_sessions]",
                // The paid charge/renewal archive check is an unguarded deletion-safety count.
                "$BILLING/BillingDeletionGuard.kt | SELECT [toss_billing_orders]",
                // Subscription reads stay behind lockOwned; joined orders also match workspace_id.
                "$BILLING/JdbcSubscriptionStore.kt | SELECT [toss_billing_orders]",
                "$BILLING/JdbcSubscriptionStore.kt | SELECT [toss_billing_orders]",
                // Callback bearer-hash lookup, cleanup, credential scrub and key rotation are
                // public-staging/worker internals; the public capture service binds session,
                // customer and environment, while resume checks the authenticated owner.
                "$BILLING/JdbcTossBillingCallbackStore.kt | INSERT [toss_billing_callbacks]",
                "$BILLING/JdbcTossBillingCallbackStore.kt | SELECT [toss_billing_sessions]",
                "$BILLING/JdbcTossBillingCallbackStore.kt | DELETE [toss_billing_callbacks]",
                "$BILLING/JdbcTossBillingCallbackStore.kt | SELECT [toss_billing_callbacks]",
                "$BILLING/JdbcTossBillingCallbackStore.kt | UPDATE [toss_billing_callbacks]",
                "$BILLING/JdbcTossBillingCallbackStore.kt | SELECT [toss_billing_callbacks]",
                "$BILLING/JdbcTossBillingCallbackStore.kt | UPDATE [toss_billing_callbacks]",
                "$BILLING/JdbcTossBillingCallbackStore.kt | SELECT [toss_billing_callbacks]",
                // Scheduled cancellation and retry inspection share that workspace lock.
                // Expiry is a trusted worker scan; deleted-key hints match fingerprint and environment only.
                "$BILLING/JdbcTossBillingStore.kt | UPDATE [toss_billing_orders]",
                "$BILLING/JdbcTossBillingStore.kt | SELECT [toss_billing_orders]",
                "$BILLING/JdbcTossBillingStore.kt | SELECT [toss_billing_sessions]",
                "$BILLING/JdbcTossBillingStore.kt | SELECT [toss_billing_sessions]",
                "$BILLING/JdbcTossBillingStore.kt | SELECT [toss_billing_orders]",
                "$BILLING/JdbcTossBillingStore.kt | SELECT [toss_billing_sessions]",
                "$BILLING/JdbcTossBillingStore.kt | INSERT [toss_billing_sessions]",
                "$BILLING/JdbcTossBillingStore.kt | SELECT [toss_billing_orders]",
                "$BILLING/JdbcTossBillingStore.kt | INSERT [toss_billing_orders]",
                "$BILLING/JdbcTossBillingStore.kt | SELECT [toss_billing_orders]",
                "$BILLING/JdbcTossBillingStore.kt | UPDATE [toss_billing_orders]",
                "$BILLING/JdbcTossBillingStore.kt | UPDATE [toss_billing_orders]",
                "$BILLING/JdbcTossBillingStore.kt | SELECT [toss_billing_orders]",
                "$BILLING/JdbcTossBillingStore.kt | UPDATE [toss_billing_orders]",
                "$BILLING/JdbcTossBillingStore.kt | SELECT [toss_billing_sessions]",
                "$BILLING/JdbcTossBillingStore.kt | SELECT [toss_billing_sessions]",
            )

        /**
         * [EXPECTED_UNGUARDED] 의 **개수 상한**. 보존 만료 파기는 소유자 경로가 아니라 worker
         * 시스템 작업이고, 키 회전은 운영자 배치다 — 둘 다 소유자를 인자로 받을 자리가 없다.
         *
         * 16 → 18 로 올린 것은 봉인된 자유 의견에 회전 경로를 세우면서다(잠금 SELECT · 회전
         * UPDATE). 사용자 요청 경로가 이 상한을 먹는 일은 없어야 한다 — 그 경우의 답은 상한을
         * 올리는 것이 아니라 소유 술어를 붙이는 것이다.
         *
         * 18 → 20 은 업로드 원본(V3)의 회전 경로 두 문장이다. **같은 파일의 INSERT 와 조회는
         * 이 상한을 먹지 않았다** — 둘 다 사용자 요청 경로라 `documents.user_id` 를 훑는 소유
         * 술어를 문장 자신에 붙였고(`JdbcDocumentOriginalRepository`), 그것이 위 문단이 말한
         * 「그 경우의 답」이다.
         *
         * 20 → 24 는 `rotate-keys` 운영 진입점(backlog §1.1 「키 회전에 운영 진입점이 없음」)
         * 이 더한 회전 후보 커서 질의 넷이다 — 가족 넷(`documents`·`document_originals`·
         * `conversions`·`conversion_feedback`) 각각 하나씩. `KeyRotationBatch` 가 그 커서로
         * 배치를 나눠 돌리고, 잠금·재봉인은 여전히 `EnvelopeRotation` 의 기존 행 단위
         * 메서드가 진다 — 이 넷은 후보를 **고르기만** 한다.
         *
         * 24 → 26 은 피드백 자유 의견 파기 배치(2026-09-04, backlog §1.1 「conversion_feedback
         * 의 삭제 경로」 판단 ⑵)의 잠금 SELECT 와 봉투 세 열을 NULL 로 만드는 UPDATE 둘이다.
         * 이 배치도 worker 시스템 작업이지 소유자 요청 경로가 아니다 — 위 문단과 같은 사유다.
         *
         * 26 → 28 은 변환 완료 메일 알림(P0-3, 2026-09-04)의 대상 조회·`notified_at` 표시
         * 둘이다. worker 가 완료 커밋 뒤 자신이 방금 처리한 `conversionId` 로 스스로 부르는
         * 경로라 — 위 파기·회전 배치들과 같은 사유로 소유자를 받을 자리가 없다.
         *
         * 28 → 29 는 크레딧 예약 CAS 정산(2026-09-07 리뷰 HIGH-1, `JdbcConversionWorkStore.
         * settleCreditsReserved`)이다. worker 가 자신이 리스를 쥔 변환의 `credits_reserved`
         * 를 한 번만 0 으로 낮춰 재시도·병행 정산의 이중 청구/이중 환불을 막는다 — 위
         * worker 내부 경로들과 같은 사유로 소유자를 받을 자리가 없다.
         *
         * 29 → 30 은 만료 문서 파기 전 크레딧 예약 해제 배치(2026-09-07 리뷰 HIGH-1,
         * `JdbcExpiredDocumentPurge.releasePendingReservations`)다. 파기 대상 문서가 아직
         * 끝나지 않은 예약을 쥐고 있으면 삭제 전에 풀어준다 — `DocumentService.delete` 의
         * 단건 해제와 같은 사유의 배치판이라 소유자를 받을 자리가 없다.
         *
         * 30 → 32 는 미검증 계정 파기 배치(2026-09-07, backlog §1.4 ⑵ ⓐ)의 후보 선택
         * SELECT 와 건너뛴 건수 카운트 SELECT 둘이다. 두 문장 다 `documents.user_id` 를
         * `users.id` 와 비교해 문서를 가진 계정을 골라낼 뿐 `:ownerId` 매개변수를 받지
         * 않는다 — worker 가 스스로 도는 일일 배치라 위 파기 배치들과 같은 사유로 소유자를
         * 받을 자리가 없다.
         *
         * 32 → 35 는 어드민 최소(A1, `docs/plans/2026-09-07-admin-minimum.md`)의 관리자
         * 조회 셋이다 — 워크스페이스 상세의 「최근 변환 20건」·오류 화면(`GET /admin/errors`)의
         * 코드별 건수·최근 실패 목록. 셋 다 **관리자 전용이라 의도적으로 워크스페이스를
         * 가로지른다** — 위 배치들과 달리 소유자가 없어서가 아니라, 관리자가 전체를 보는
         * 것이 이 화면의 목적이라 소유 술어를 붙이지 않는다(어드민 최소 계획 §2 결정 4).
         * 사용자 요청 경로가 이 상한을 먹는 일은 여전히 없어야 한다.
         *
         * 35 → 37: 사용자 요청(2026-09-12)의 관리자 의견 목록/건수 두 SELECT.
         * AdminEndpoints와 AdminReachTest가 검증된 관리자에게만 열리는 경계를 지킨다.
         *
         * 49 → 52 는 검수 지원 평가 payload의 키 회전 잠금 SELECT·재봉인 UPDATE·후보
         * 커서 SELECT다. 기존 봉투들과 같은 운영자 회전 경로이고, 사용자 조회·생성·갱신
         * 다섯 문장은 소유자와 보존기간 술어를 SQL 자체에 둬 이 상한을 먹지 않는다.
         *
         * 58 → 64 는 R4 표 구조·R5 검수 스냅샷의 키 회전 경로 여섯 문장이다
         * (`TableStructureKeyRotation` 셋, `JdbcReviewHistoryRepository`의 스냅샷 회전
         * 셋). `rotate-keys` 운영 배치라 위 회전 배치들과 같은 사유로 소유자를 받을
         * 자리가 없다.
         *
         * 64 → 67 은 ER-16 그림 배치(`JdbcIllustrationPlacementRepository`)의 키 회전
         * 잠금 SELECT·재봉인 UPDATE·후보 커서 SELECT 셋이다. `rotate-keys` 운영 배치라
         * 위 회전 배치들과 같은 사유로 소유자를 받을 자리가 없다 — 조회·저장(upsert)·
         * 삭제 세 문장은 사용자 요청 경로라 소유·보존 술어를 SQL 자체에 둬 이 상한을
         * 먹지 않았다.
         */
        const val BILLING = "infrastructure/src/main/kotlin/kr/easydoc/infrastructure/subscription"

        // 52 → 58: R2 암호문 가족 둘의 회전 커서·잠금·재봉인 여섯 문장.
        // 67 → 70: R7 ER-17 결과(`IllustrationSuggestionResultKeyRotation`)의 후보 커서
        // SELECT·잠금 SELECT·재봉인 UPDATE 셋이다. 같은 기능의 사용자 경로(입력 적재·접수
        // 잠금·호출 원장·결과 저장/조회)는 소유 매개변수를 SQL 자체에 둬 이 상한을 먹지 않았다.
        // 70 -> 73: analysis snapshot cursor, row lock and re-encryption in rotate-keys only.
        // 73 -> 79: previous-body and draft payload rotation, three exact statements per family.
        // 79 -> 90: four admin-only audited billing statements and seven additions to the existing
        // locked billing repository boundary (two joined reads, three retry operations, two worker/webhook scans).
        // TossReachTest covers non-owner 404, non-admin 403, refund replay and durable recovery.
        // 90 -> 95: admin operations queue, billing revision/state, and two error-page metadata reads.
        // AdminMonthlyReachTest verifies admin authorization; audit and error payloads exclude source content.
        // 95 -> 124: retained transaction archive/admin/worker SQL adds 21 owner-less statements;
        // callback staging/session binding/cleanup/scrub/rotation adds 8. The user/workspace
        // selection and completion checks in the archive path retain explicit user_id predicates.
        // 124 -> 126: retained consent provenance lookup and BillingDeletionGuard separately counts
        // paid live charge/renewal orders.
        // 126 -> 144: ER-18 operator key rotation (6) and owner-less generation worker paths (12).
        const val MAX_UNGUARDED_STATEMENTS = 144
    }
}
