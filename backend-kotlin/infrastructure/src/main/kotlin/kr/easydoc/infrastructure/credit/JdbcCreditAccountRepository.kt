package kr.easydoc.infrastructure.credit

import kr.easydoc.application.credit.CreditAccountRepository
import kr.easydoc.application.credit.CreditAccountRow
import kr.easydoc.application.credit.CreditConsistencyViolation
import kr.easydoc.application.credit.CreditTransactionView
import kr.easydoc.application.credit.ReservationResult
import kr.easydoc.core.credit.CreditReason
import kr.easydoc.core.credit.CreditTransactionKind
import kr.easydoc.core.credit.Credits
import kr.easydoc.core.exceptions.ConflictException
import kr.easydoc.core.exceptions.NotFoundException
import org.springframework.jdbc.core.simple.JdbcClient
import java.math.BigDecimal
import java.sql.ResultSet
import java.sql.Timestamp
import java.time.Instant
import java.time.OffsetDateTime
import java.util.UUID

// Every new credit reservation and its balance read use the same account alias and eligibility.
internal const val CREDIT_RESERVATIONS_ALLOWED_SQL =
    """
    account.refund_closed_payment_id IS NULL
    AND NOT EXISTS (
        SELECT 1 FROM workspace_subscriptions subscription
        WHERE subscription.workspace_id = account.workspace_id
          AND subscription.status IN ('active', 'canceling')
          AND subscription.cycle_ends_at <= statement_timestamp()
    )
    """

internal fun availableCredits(
    jdbc: JdbcClient,
    ownerId: UUID,
    workspaceId: UUID,
    lock: Boolean = false,
): BigDecimal? {
    val rowLock = if (lock) "FOR UPDATE OF account" else ""
    return jdbc
        .sql(
            """
            SELECT account.balance - account.reserved
            FROM workspace_credit_accounts account
            JOIN workspaces workspace ON workspace.id = account.workspace_id
            WHERE account.workspace_id = :workspaceId AND workspace.user_id = :ownerId
              AND ($CREDIT_RESERVATIONS_ALLOWED_SQL)
            $rowLock
            """.trimIndent(),
        ).param("workspaceId", workspaceId)
        .param("ownerId", ownerId)
        .query { rs, _ -> rs.getBigDecimal(1) }
        .optional()
        .orElse(null)
}

/**
 * `workspace_credit_accounts`·`credit_transactions` 접근. 스키마는 `V15__credit_accounts.sql`
 * (`signup_grant_skipped`는 V20).
 *
 * `TooManyFunctions` 를 억제한다 — [CreditAccountRepository] 포트가 요구하는 메서드가
 * 늘어난 것이지([markSignupGrantSkipped] 가 V20으로 하나 더해졌다) 책임이 갈린 것이
 * 아니다(`SocialLoginService` 와 같은 판단).
 */
@Suppress("TooManyFunctions")
class JdbcCreditAccountRepository(private val jdbc: JdbcClient) : CreditAccountRepository {
    override fun ensureAccount(workspaceId: UUID) {
        jdbc
            .sql(
                """
                INSERT INTO workspace_credit_accounts (workspace_id, balance, reserved)
                VALUES (:workspaceId, 0, 0)
                ON CONFLICT (workspace_id) DO NOTHING
                """.trimIndent(),
            ).param("workspaceId", workspaceId)
            .update()
    }

    /**
     * 예약 UPDATE — [enforced] 가 거짓이면 잔액 조건을 아예 걷어낸다(`:enforced = false OR …`,
     * `JdbcConversionRepository.RESERVE_RECONVERSION_CALLS_SQL` 과 같은 형태). 소유 술어가
     * 이 문장 자신에 걸린다(`EXISTS` 서브쿼리) — `OwnershipPredicateGuardTest` 관행과 같다.
     *
     * **[ensureAccount] 를 먼저 부른다**(리뷰 HIGH-2) — 롤링 배포 창에서 계정 행이 아직
     * 없는 워크스페이스가 집행이 꺼진 상태에서도 402(`Insufficient`)로 잘못 거절되는 것을
     * 막는다. 집행 스위치가 꺼져 있다는 것은 "잔액 검사를 하지 않는다"는 뜻이지 "행이
     * 없으면 거절한다"는 뜻이 아니다. [ensureAccount] 는 멱등이라(`ON CONFLICT DO
     * NOTHING`) 이미 있는 계정에는 아무 영향이 없다.
     */
    override fun reserve(
        ownerId: UUID,
        workspaceId: UUID,
        documentId: UUID,
        amount: Credits,
        enforced: Boolean,
    ): ReservationResult {
        ensureAccount(workspaceId)

        val reserved =
            jdbc
                .sql(RESERVE_SQL)
                .param("workspaceId", workspaceId)
                .param("ownerId", ownerId)
                .param("amount", amount.amount)
                .param("enforced", enforced)
                .query { rs, _ -> rs.getBigDecimal("balance") to rs.getBigDecimal("reserved") }
                .optional()

        if (reserved.isEmpty) {
            // 가용량은 **음수일 수 있다**(집행이 꺼진 이전 요청들이 잔액을 이미 음수로
            // 만들어 둔 상태) — `coerceAtLeast(0)` 로 바닥을 씌우면 402 헤더
            // `X-Credit-Balance` 가 거짓 낙관값을 낸다(리뷰 지적).
            return ReservationResult.Insufficient(availableCredits(jdbc, ownerId, workspaceId) ?: BigDecimal.ZERO)
        }

        val (balance, reservedTotal) = reserved.get()
        insertTransaction(
            workspaceId = workspaceId,
            ownerId = ownerId,
            documentId = documentId,
            kind = CreditTransactionKind.RESERVE,
            balanceDelta = BigDecimal.ZERO,
            reservedDelta = amount.amount,
            reason = CreditReason.CONVERSION,
            note = null,
            actorUserId = null,
        )
        return ReservationResult.Reserved(balance, reservedTotal)
    }

    override fun consume(
        workspaceId: UUID,
        ownerId: UUID,
        documentId: UUID,
        conversionId: UUID,
        amount: Credits,
    ) {
        jdbc
            .sql(
                """
                UPDATE workspace_credit_accounts
                SET balance = balance - :amount, reserved = reserved - :amount, updated_at = now()
                WHERE workspace_id = :workspaceId
                """.trimIndent(),
            ).param("workspaceId", workspaceId)
            .param("amount", amount.amount)
            .update()
        insertTransaction(
            workspaceId,
            ownerId,
            documentId,
            CreditTransactionKind.CONSUME,
            balanceDelta = -amount.amount,
            reservedDelta = -amount.amount,
            CreditReason.CONVERSION,
            note = null,
            actorUserId = null,
        )
    }

    override fun release(
        workspaceId: UUID,
        ownerId: UUID,
        documentId: UUID,
        conversionId: UUID,
        amount: Credits,
    ) {
        jdbc
            .sql(
                """
                UPDATE workspace_credit_accounts
                SET reserved = reserved - :amount, updated_at = now()
                WHERE workspace_id = :workspaceId
                """.trimIndent(),
            ).param("workspaceId", workspaceId)
            .param("amount", amount.amount)
            .update()
        insertTransaction(
            workspaceId,
            ownerId,
            documentId,
            CreditTransactionKind.RELEASE,
            balanceDelta = BigDecimal.ZERO,
            reservedDelta = -amount.amount,
            CreditReason.CONVERSION,
            note = null,
            actorUserId = null,
        )
    }

    /**
     * 계정 행이 없으면 [NotFoundException] — `.optional()`로 0행을 스프링 데이터 접근
     * 예외(`IncorrectResultSizeDataAccessException`)가 아니라 도메인 예외로 옮긴다(리뷰
     * 지적). 이 갈래는 운영 프로필(`credit-grant`)이 잘못된 워크스페이스 식별자를 받거나,
     * 그 사이 워크스페이스가 지워진 경우에만 닿는다.
     */
    override fun grant(
        workspaceId: UUID,
        ownerUserId: UUID,
        credits: BigDecimal,
        reason: CreditReason,
        note: String?,
        actorUserId: UUID?,
    ): BigDecimal {
        val balance =
            jdbc
                .sql(
                    """
                    UPDATE workspace_credit_accounts
                    SET balance = balance + :credits, updated_at = now()
                    WHERE workspace_id = :workspaceId
                      AND refund_reserved = 0
                      AND (refund_closed_payment_id IS NULL OR reserved = 0)
                      AND NOT EXISTS (
                          SELECT 1 FROM admin_billing_operations
                          WHERE workspace_id = :workspaceId AND status = 'pending'
                      )
                    RETURNING balance
                    """.trimIndent(),
                ).param("workspaceId", workspaceId)
                .param("credits", credits)
                .query { rs, _ -> rs.getBigDecimal("balance") }
                .optional()
                .orElseGet { rejectGrant(workspaceId) }
        val kind = if (credits.signum() >= 0) CreditTransactionKind.GRANT else CreditTransactionKind.ADJUST
        insertTransaction(
            workspaceId = workspaceId,
            ownerId = ownerUserId,
            documentId = null,
            kind = kind,
            balanceDelta = credits,
            reservedDelta = BigDecimal.ZERO,
            reason = reason,
            note = note,
            actorUserId = actorUserId,
        )
        return balance
    }

    private fun rejectGrant(workspaceId: UUID): Nothing {
        val accountExists =
            jdbc
                .sql("SELECT EXISTS(SELECT 1 FROM workspace_credit_accounts WHERE workspace_id=:id)")
                .param("id", workspaceId)
                .query(Boolean::class.java)
                .single()
        if (!accountExists) throw NotFoundException(WORKSPACE_NOT_FOUND_MESSAGE)
        throw ConflictException("처리 중인 환불의 크레딧 정산을 먼저 완료하세요")
    }

    /**
     * 새 주기를 연다 — `balance`를 [allowance] 로 **설정**한다(더하지 않는다). 설정 전
     * 잔액을 같은 문장에서 함께 읽어(`old` CTE) [CreditTransactionKind.CYCLE_SET] 거래의
     * `balance_delta`(= 설정 후 − 설정 전)를 계산한다 — "거래 합 = 잔액" 불변식
     * ([consistencyViolations]) 이 이 종류에서도 성립하게 하려는 것이다.
     *
     * [renews] 를 `cycle_renews` 열에 그대로 남긴다 — 주기 종료 배치([JdbcCreditCycleReset])
     * 가 이 값으로 갱신(플랜)·종료(무료 체험) 갈래를 가른다.
     *
     * 계정 행이 없으면 [NotFoundException] — [grant] 와 같은 규약.
     */
    override fun setPaidAllowance(
        workspaceId: UUID,
        ownerUserId: UUID,
        allowance: BigDecimal,
        cycleEndsAt: Instant,
        reason: CreditReason,
        note: String?,
        paymentId: UUID,
    ): BigDecimal =
        applyAllowance(workspaceId, ownerUserId, allowance, cycleEndsAt, false, reason, note, null, paymentId)

    override fun setAllowance(
        workspaceId: UUID,
        ownerUserId: UUID,
        allowance: BigDecimal,
        cycleEndsAt: Instant,
        renews: Boolean,
        reason: CreditReason,
        note: String?,
        actorUserId: UUID?,
    ): BigDecimal =
        applyAllowance(workspaceId, ownerUserId, allowance, cycleEndsAt, renews, reason, note, actorUserId, null)

    @Suppress("LongParameterList")
    private fun applyAllowance(
        workspaceId: UUID,
        ownerUserId: UUID,
        allowance: BigDecimal,
        cycleEndsAt: Instant,
        renews: Boolean,
        reason: CreditReason,
        note: String?,
        actorUserId: UUID?,
        paymentId: UUID?,
    ): BigDecimal {
        // Serialize allowance replacement with refund credit reservation. A pending refund must
        // finish against the balance confirmed by its administrator, not a later paid cycle.
        val (refundClosed, hasReservations) =
            jdbc
                .sql(
                    "SELECT refund_closed_payment_id IS NOT NULL AS closed, reserved > 0 AS has_reservations " +
                        "FROM workspace_credit_accounts WHERE workspace_id=:id FOR UPDATE",
                ).param("id", workspaceId)
                .query { rs, _ -> rs.getBoolean("closed") to rs.getBoolean("has_reservations") }
                .optional()
                .orElseThrow { NotFoundException(WORKSPACE_NOT_FOUND_MESSAGE) }
        // Preserve the closed cycle until outstanding jobs settle against its reservations.
        if (refundClosed && reason == CreditReason.CYCLE_END && allowance.signum() == 0) return BigDecimal.ZERO
        val refundPending =
            jdbc
                .sql(
                    "SELECT EXISTS(SELECT 1 FROM admin_billing_operations WHERE workspace_id=:id AND status='pending')",
                ).param("id", workspaceId)
                .query(Boolean::class.java)
                .single()
        if (refundPending || (refundClosed && hasReservations)) {
            throw ConflictException("처리 중인 환불의 크레딧 정산을 먼저 완료하세요")
        }
        val oldBalance =
            jdbc
                .sql(SET_ALLOWANCE_SQL)
                .param("workspaceId", workspaceId)
                .param("allowance", allowance)
                .param("cycleEndsAt", Timestamp.from(cycleEndsAt))
                .param("renews", renews)
                .param("opensPaidCycle", paymentId != null && allowance.signum() > 0)
                .query { rs, _ -> rs.getBigDecimal("old_balance") }
                .optional()
                .orElseThrow { NotFoundException(WORKSPACE_NOT_FOUND_MESSAGE) }
        insertTransaction(
            workspaceId = workspaceId,
            ownerId = ownerUserId,
            documentId = null,
            kind = CreditTransactionKind.CYCLE_SET,
            balanceDelta = allowance - oldBalance,
            reservedDelta = BigDecimal.ZERO,
            reason = reason,
            note = note,
            actorUserId = actorUserId,
            paymentId = paymentId,
        )
        return allowance
    }

    /**
     * `users` 를 함께 조인해 `email_verified_at IS NOT NULL` 도 돌려준다 — `signup_grant_skipped`
     * 를 [CreditAccountService][kr.easydoc.application.credit.CreditAccountService] 가 이메일
     * 인증 전에는 가리기 위한 재료다([CreditAccountRow] KDoc, 가입 크레딧 후속 §7 결정 5).
     */
    override fun read(
        ownerId: UUID,
        workspaceId: UUID,
    ): CreditAccountRow? {
        val account =
            jdbc
                .sql(
                    """
                    SELECT account.workspace_id, account.balance, account.reserved, account.signup_grant_skipped,
                           account.allowance, account.cycle_started_at, account.cycle_ends_at,
                           NOT ($CREDIT_RESERVATIONS_ALLOWED_SQL) AS reservations_blocked,
                           u.email_verified_at IS NOT NULL AS email_verified
                    FROM workspace_credit_accounts account
                    JOIN workspaces w ON w.id = account.workspace_id
                    JOIN users u ON u.id = w.user_id
                    WHERE account.workspace_id = :workspaceId AND w.user_id = :ownerId
                    """.trimIndent(),
                ).param("workspaceId", workspaceId)
                .param("ownerId", ownerId)
                .query { rs, _ -> toAccountSnapshot(rs) }
                .optional()
                .orElse(null) ?: return null

        val transactions =
            jdbc
                .sql(
                    """
                    SELECT id, kind, balance_delta, reserved_delta, reason, note, document_id, created_at
                    FROM credit_transactions
                    WHERE workspace_id = :workspaceId
                    ORDER BY created_at DESC, id DESC
                    LIMIT :limit
                    """.trimIndent(),
                ).param("workspaceId", workspaceId)
                .param("limit", TRANSACTION_HISTORY_LIMIT)
                .query { rs, _ -> toTransactionView(rs) }
                .list()

        return CreditAccountRow(
            workspaceId = workspaceId,
            balance = account.balance,
            reserved = account.reserved,
            transactions = transactions,
            signupGrantSkipped = account.signupGrantSkipped,
            emailVerified = account.emailVerified,
            allowance = account.allowance,
            cycleStartedAt = account.cycleStartedAt,
            cycleEndsAt = account.cycleEndsAt,
            reservationsBlocked = account.reservationsBlocked,
        )
    }

    /** [markSignupGrantSkipped] 를 지원하려고 `read` 의 계정 스냅샷을 값으로 뽑아 둔다. */
    private data class AccountSnapshot(
        val balance: BigDecimal,
        val reserved: BigDecimal,
        val signupGrantSkipped: Boolean,
        val emailVerified: Boolean,
        val allowance: BigDecimal,
        val cycleStartedAt: Instant,
        val cycleEndsAt: Instant?,
        val reservationsBlocked: Boolean,
    )

    private fun toAccountSnapshot(rs: ResultSet): AccountSnapshot =
        AccountSnapshot(
            balance = rs.getBigDecimal("balance"),
            reserved = rs.getBigDecimal("reserved"),
            signupGrantSkipped = rs.getBoolean("signup_grant_skipped"),
            emailVerified = rs.getBoolean("email_verified"),
            allowance = rs.getBigDecimal("allowance"),
            cycleStartedAt = rs.getObject("cycle_started_at", OffsetDateTime::class.java).toInstant(),
            cycleEndsAt = rs.getObject("cycle_ends_at", OffsetDateTime::class.java)?.toInstant(),
            reservationsBlocked = rs.getBoolean("reservations_blocked"),
        )

    /**
     * 가입 부여를 건너뛴 사실만 남긴다 — `credit_transactions` 에는 아무것도 넣지 않는다
     * ([kr.easydoc.application.credit.CreditAccountRepository.markSignupGrantSkipped] KDoc).
     */
    override fun markSignupGrantSkipped(workspaceId: UUID) {
        jdbc
            .sql(
                """
                UPDATE workspace_credit_accounts
                SET signup_grant_skipped = true, updated_at = now()
                WHERE workspace_id = :workspaceId
                """.trimIndent(),
            ).param("workspaceId", workspaceId)
            .update()
    }

    /** 두 불변식을 함께 확인한다 — `sum(balance_delta) = balance`, `sum(reserved_delta) = reserved`. */
    override fun consistencyViolations(): List<CreditConsistencyViolation> =
        jdbc
            .sql(
                """
                SELECT a.workspace_id, a.balance, a.reserved,
                       coalesce(sum(t.balance_delta), 0) AS balance_sum,
                       coalesce(sum(t.reserved_delta), 0) AS reserved_sum
                FROM workspace_credit_accounts a
                LEFT JOIN credit_transactions t ON t.workspace_id = a.workspace_id
                GROUP BY a.workspace_id, a.balance, a.reserved
                HAVING coalesce(sum(t.balance_delta), 0) <> a.balance
                    OR coalesce(sum(t.reserved_delta), 0) <> a.reserved
                """.trimIndent(),
            ).query { rs, _ ->
                CreditConsistencyViolation(
                    workspaceId = rs.getObject("workspace_id", UUID::class.java),
                    balance = rs.getBigDecimal("balance"),
                    reserved = rs.getBigDecimal("reserved"),
                    balanceSum = rs.getBigDecimal("balance_sum"),
                    reservedSum = rs.getBigDecimal("reserved_sum"),
                )
            }.list()

    @Suppress("LongParameterList")
    private fun insertTransaction(
        workspaceId: UUID,
        ownerId: UUID,
        documentId: UUID?,
        kind: CreditTransactionKind,
        balanceDelta: BigDecimal,
        reservedDelta: BigDecimal,
        reason: CreditReason,
        note: String?,
        actorUserId: UUID?,
        paymentId: UUID? = null,
    ) {
        jdbc
            .sql(
                """
                INSERT INTO credit_transactions
                    (id, workspace_id, owner_user_id, document_id, kind, balance_delta, reserved_delta, reason, note,
                     actor_user_id, payment_id)
                VALUES (:id, :workspaceId, :ownerId, :documentId, :kind, :balanceDelta, :reservedDelta, :reason, :note,
                        :actorUserId, :paymentId)
                """.trimIndent(),
            ).param("id", UUID.randomUUID())
            .param("workspaceId", workspaceId)
            .param("ownerId", ownerId)
            .param("documentId", documentId)
            .param("kind", kind.wireName)
            .param("balanceDelta", balanceDelta)
            .param("reservedDelta", reservedDelta)
            .param("reason", reason.wireName)
            .param("note", note)
            .param("actorUserId", actorUserId)
            .param("paymentId", paymentId)
            .update()
    }

    /**
     * `workspaces` 만 읽는다 — 문서·변환에 닿지 않으므로 `OwnershipPredicateGuardTest`
     * (문서·변환 SQL 전수)의 대상이 아니다. 소유 술어가 없는 이유: 이 조회 자체가 "누가
     * 소유자인가"를 알아내는 것이 목적이라, 알아내기 전에는 걸 수 있는 소유 술어가 없다
     * (운영 CLI, `credit-grant` 프로필 하나만 부른다).
     */
    override fun ownerOf(workspaceId: UUID): UUID? =
        jdbc
            .sql("SELECT user_id FROM workspaces WHERE id = :workspaceId")
            .param("workspaceId", workspaceId)
            .query { rs, _ -> rs.getObject("user_id", UUID::class.java) }
            .optional()
            .orElse(null)

    private fun toTransactionView(rs: ResultSet): CreditTransactionView =
        CreditTransactionView(
            id = rs.getObject("id", UUID::class.java),
            kind = CreditTransactionKind.ofWireName(rs.getString("kind")),
            balanceDelta = rs.getBigDecimal("balance_delta"),
            reservedDelta = rs.getBigDecimal("reserved_delta"),
            reason = CreditReason.ofWireName(rs.getString("reason")),
            note = rs.getString("note"),
            documentId = rs.getObject("document_id", UUID::class.java),
            createdAt = rs.getObject("created_at", OffsetDateTime::class.java).toInstant(),
        )

    private companion object {
        /** 계약 `WorkspaceCreditsResponse.transactions` — 최근 50건. */
        const val TRANSACTION_HISTORY_LIMIT = 50

        /** `WorkspaceService`·`UsageQueryService` 와 같은 존재 은닉 문구. */
        const val WORKSPACE_NOT_FOUND_MESSAGE = "작업 공간을 찾을 수 없습니다"

        /**
         * 예약 UPDATE(계획 §2 결정 4). `JdbcConversionRepository.RESERVE_RECONVERSION_CALLS_SQL`
         * 이 선례다 — 소유 술어(`EXISTS`)가 이 문장 자신에 걸린다.
         */
        val RESERVE_SQL =
            """
            UPDATE workspace_credit_accounts account
            SET reserved = reserved + :amount, updated_at = now()
            WHERE workspace_id = :workspaceId
              AND EXISTS (SELECT 1 FROM workspaces WHERE id = :workspaceId AND user_id = :ownerId)
              AND ($CREDIT_RESERVATIONS_ALLOWED_SQL)
              AND ((:enforced = false AND refund_reserved = 0) OR balance - reserved >= :amount)
            RETURNING balance, reserved
            """.trimIndent()

        /**
         * [setAllowance] — `old` CTE 로 갱신 **전** 잔액을 같은 문장에서 함께 읽는다(별도
         * SELECT 왕복 없이). `FOR UPDATE` 로 그 사이 다른 트랜잭션이 잔액을 바꾸지
         * 못하게 잠근다 — [grant] 의 단일 `UPDATE … RETURNING` 과 달리 이 문장은 갱신 전
         * 값이 별도로 필요해 CTE 로 나뉜다.
         */
        val SET_ALLOWANCE_SQL =
            """
            WITH old AS (
                SELECT balance FROM workspace_credit_accounts WHERE workspace_id = :workspaceId FOR UPDATE
            )
            UPDATE workspace_credit_accounts a
            SET balance = :allowance,
                allowance = :allowance,
                cycle_started_at = now(),
                cycle_ends_at = :cycleEndsAt,
                cycle_renews = :renews,
                refund_closed_payment_id = CASE WHEN :opensPaidCycle THEN NULL ELSE a.refund_closed_payment_id END,
                refund_closed_event_id = CASE WHEN :opensPaidCycle THEN NULL ELSE a.refund_closed_event_id END,
                updated_at = now()
            FROM old
            WHERE a.workspace_id = :workspaceId
            RETURNING old.balance AS old_balance
            """.trimIndent()
    }
}
