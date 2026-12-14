package kr.easydoc.infrastructure.credit

import kr.easydoc.application.actionguide.ActionGuideCreditReservation
import kr.easydoc.application.credit.CreditAccountService
import kr.easydoc.application.credit.ReservationResult
import kr.easydoc.application.illustration.generation.IllustrationGenerationCreditReservation
import kr.easydoc.application.illustration.suggestion.IllustrationSuggestionCreditReservation
import kr.easydoc.core.credit.CreditReason
import kr.easydoc.core.credit.CreditTransactionKind
import kr.easydoc.core.credit.Credits
import kr.easydoc.core.exceptions.ConflictException
import kr.easydoc.infrastructure.DatabaseHandle
import kr.easydoc.infrastructure.PostgresTestSupport
import kr.easydoc.infrastructure.actionguide.JdbcActionGuideCreditPort
import kr.easydoc.infrastructure.illustration.generation.JdbcIllustrationGenerationCreditPort
import kr.easydoc.infrastructure.illustration.suggestion.JdbcIllustrationSuggestionCreditPort
import org.assertj.core.api.Assertions.assertThat
import org.assertj.core.api.Assertions.assertThatThrownBy
import org.flywaydb.core.Flyway
import org.junit.jupiter.api.BeforeAll
import org.junit.jupiter.api.DisplayName
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.TestInstance
import org.springframework.jdbc.core.simple.JdbcClient
import org.springframework.jdbc.datasource.DriverManagerDataSource
import java.math.BigDecimal
import java.time.Clock
import java.time.Instant
import java.time.OffsetDateTime
import java.time.ZoneOffset
import java.util.UUID
import java.util.concurrent.CyclicBarrier
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import javax.sql.DataSource

/** `workspace_credit_accounts`·`credit_transactions` — 실제 PostgreSQL 에서만 잴 수 있는 것들. */
@Suppress("LargeClass") // Repository and transactional accounting regressions share the same database fixture.
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class JdbcCreditAccountRepositoryTest {
    private lateinit var database: DatabaseHandle
    private lateinit var jdbc: JdbcClient
    private lateinit var repository: JdbcCreditAccountRepository
    private lateinit var interference: ExecutorService

    @BeforeAll
    fun prepare() {
        database = PostgresTestSupport.createEmptyDatabase("credit_account_repository")
        Flyway
            .configure()
            .dataSource(database.jdbcUrl, database.username, database.password)
            .locations("classpath:db/migration")
            .load()
            .migrate()

        jdbc = JdbcClient.create(dataSource())
        repository = JdbcCreditAccountRepository(jdbc)
        interference = Executors.newFixedThreadPool(2)
    }

    @Test
    fun `cycle metadata records gross grant expiry and debt separately within transaction`() {
        val (owner, workspace) = newOwnedWorkspace()
        val source = dataSource()
        val localJdbc = JdbcClient.create(source)
        val localRepository = JdbcCreditAccountRepository(localJdbc)
        val transaction =
            org.springframework.transaction.support.TransactionTemplate(
                org.springframework.jdbc.datasource
                    .DataSourceTransactionManager(source),
            )
        val payment = UUID.randomUUID()
        transaction.executeWithoutResult {
            localRepository.grant(workspace, owner, 5, CreditReason.MANUAL, null, null)
            localRepository.setPaidAllowance(
                workspace,
                owner,
                BigDecimal("5"),
                Instant.now().plusSeconds(86400),
                CreditReason.PLAN_MONTHLY,
                null,
                payment,
            )
        }
        val metadata =
            localJdbc
                .sql(
                    "SELECT granted_amount,expired_amount,adjustment_amount,payment_id FROM credit_transactions " +
                        "WHERE workspace_id=:workspace AND kind='cycle_set'",
                ).param("workspace", workspace)
                .query { rs, _ ->
                    listOf(
                        rs.getBigDecimal("granted_amount").toPlainString(),
                        rs.getBigDecimal("expired_amount").toPlainString(),
                        rs.getBigDecimal("adjustment_amount").toPlainString(),
                        rs.getObject("payment_id").toString(),
                    )
                }.single()
        assertThat(BigDecimal(metadata[0])).isEqualByComparingTo("5")
        assertThat(BigDecimal(metadata[1])).isEqualByComparingTo("5")
        assertThat(BigDecimal(metadata[2])).isEqualByComparingTo("0")
        assertThat(metadata[3]).isEqualTo(payment.toString())
        transaction.executeWithoutResult {
            localRepository.grant(workspace, owner, -8, CreditReason.MANUAL, null, null)
            localRepository.setAllowance(workspace, owner, 0, Instant.now(), false, CreditReason.CYCLE_END, null, null)
        }
        val debt =
            localJdbc
                .sql(
                    "SELECT adjustment_amount FROM credit_transactions WHERE workspace_id=:workspace " +
                        "AND kind='cycle_set' AND reason='cycle_end'",
                ).param("workspace", workspace)
                .query(BigDecimal::class.java)
                .single()
        assertThat(debt).isEqualByComparingTo("3")
    }

    @Test
    @Suppress("LongMethod") // One account exercises replay, ABA and reservation protection in sequence.
    fun `admin adjustment replay is idempotent stale state and over reservation withdrawal conflict`() {
        val (owner, workspace) = newOwnedWorkspace()
        val source = dataSource()
        val localJdbc = JdbcClient.create(source)
        val localRepository = JdbcCreditAccountRepository(localJdbc)
        val store =
            kr.easydoc.infrastructure.admin
                .JdbcAdminCreditAdjustmentStore(localJdbc, localRepository)
        val transaction =
            org.springframework.transaction.support.TransactionTemplate(
                org.springframework.jdbc.datasource
                    .DataSourceTransactionManager(source),
            )
        val command =
            kr.easydoc.application.admin.AdminCreditAdjustmentCommand(
                UUID.randomUUID(),
                workspace,
                owner,
                BigDecimal("10"),
                CreditReason.MANUAL,
                "test",
                BigDecimal.ZERO,
                BigDecimal.ZERO,
                0,
            )
        val barrier = CyclicBarrier(2)
        val attempts =
            (1..2).map {
                interference.submit {
                    barrier.await(TASK_TIMEOUT_SECONDS, TimeUnit.SECONDS)
                    transaction.executeWithoutResult { store.apply(command) }
                }
            }
        attempts.forEach { it.get(TASK_TIMEOUT_SECONDS, TimeUnit.SECONDS) }
        transaction.executeWithoutResult { store.apply(command) }
        assertThat(localRepository.read(owner, workspace)!!.balance).isEqualByComparingTo("10")
        org.assertj.core.api.Assertions
            .assertThatThrownBy {
                transaction.executeWithoutResult { store.apply(command.copy(credits = BigDecimal("11"))) }
            }.isInstanceOf(kr.easydoc.core.exceptions.ConflictException::class.java)
        org.assertj.core.api.Assertions
            .assertThatThrownBy {
                transaction.executeWithoutResult { store.apply(command.copy(operationId = UUID.randomUUID())) }
            }.isInstanceOf(kr.easydoc.core.exceptions.ConflictException::class.java)
        transaction.executeWithoutResult {
            localRepository.grant(workspace, owner, 1, CreditReason.MANUAL, null, null)
            localRepository.grant(workspace, owner, -1, CreditReason.MANUAL, null, null)
        }
        // Same balance after a round trip still invalidates the previously confirmed revision.
        org.assertj.core.api.Assertions
            .assertThatThrownBy {
                transaction.executeWithoutResult {
                    store.apply(
                        command.copy(
                            operationId = UUID.randomUUID(),
                            expectedBalance = BigDecimal.TEN,
                            expectedRevision = 1,
                        ),
                    )
                }
            }.isInstanceOf(kr.easydoc.core.exceptions.ConflictException::class.java)
        transaction.executeWithoutResult {
            localRepository.reserve(owner, workspace, UUID.randomUUID(), Credits(8), true)
        }
        val revision =
            localJdbc
                .sql("SELECT revision FROM workspace_credit_accounts WHERE workspace_id=:id")
                .param("id", workspace)
                .query(Long::class.java)
                .single()
        org.assertj.core.api.Assertions
            .assertThatThrownBy {
                transaction.executeWithoutResult {
                    store.apply(
                        command.copy(
                            operationId = UUID.randomUUID(),
                            credits = BigDecimal("-3"),
                            expectedBalance = BigDecimal.TEN,
                            expectedReserved = BigDecimal("8"),
                            expectedRevision = revision,
                        ),
                    )
                }
            }.isInstanceOf(kr.easydoc.core.exceptions.ConflictException::class.java)
        assertThat(localRepository.read(owner, workspace)!!.balance).isEqualByComparingTo("10")
    }

    @Test
    fun `admin adjustment waits for workspace before locking credit account`() {
        val (owner, workspace) = newOwnedWorkspace()
        val source = dataSource()
        val localJdbc = JdbcClient.create(source)
        val store =
            kr.easydoc.infrastructure.admin.JdbcAdminCreditAdjustmentStore(
                localJdbc,
                JdbcCreditAccountRepository(localJdbc),
            )
        val transaction =
            org.springframework.transaction.support.TransactionTemplate(
                org.springframework.jdbc.datasource
                    .DataSourceTransactionManager(source),
            )
        val command =
            kr.easydoc.application.admin.AdminCreditAdjustmentCommand(
                UUID.randomUUID(),
                workspace,
                owner,
                BigDecimal.ONE,
                CreditReason.MANUAL,
                "lock order",
                BigDecimal.ZERO,
                BigDecimal.ZERO,
                0,
            )
        source.connection.use { deleting ->
            deleting.autoCommit = false
            deleting.createStatement().use { statement ->
                statement.execute("SELECT id FROM workspaces WHERE id='$workspace' FOR UPDATE")
            }
            val adjusting = interference.submit { transaction.executeWithoutResult { store.apply(command) } }
            org.assertj.core.api.Assertions
                .assertThatThrownBy {
                    adjusting.get(200, TimeUnit.MILLISECONDS)
                }.isInstanceOf(java.util.concurrent.TimeoutException::class.java)
            deleting.createStatement().use { statement ->
                // A deletion can still obtain the account while adjustment waits on its workspace.
                statement.execute(
                    "SELECT workspace_id FROM workspace_credit_accounts " +
                        "WHERE workspace_id='$workspace' FOR UPDATE",
                )
            }
            deleting.commit()
            adjusting.get(TASK_TIMEOUT_SECONDS, TimeUnit.SECONDS)
        }
        assertThat(
            localJdbc
                .sql("SELECT balance FROM workspace_credit_accounts WHERE workspace_id=:id")
                .param("id", workspace)
                .query(BigDecimal::class.java)
                .single(),
        ).isEqualByComparingTo("1")
    }

    @Test
    fun `stub payment events use confirmation clock and incremental refunds without duplicate events`() {
        val (_, workspace) = newOwnedWorkspace()
        val payment = UUID.randomUUID()
        jdbc
            .sql(
                "INSERT INTO subscription_payments(workspace_id,id,plan_id,amount,status,created_at," +
                    "provider,simulated_failure) " +
                    "VALUES(:workspace,:id,'test',10000,'paid','2020-01-01'::timestamptz,'stub',false)",
            ).param("workspace", workspace)
            .param("id", payment)
            .update()
        listOf(2000, 2000, 5000).forEach { refunded ->
            jdbc
                .sql(
                    "UPDATE subscription_payments SET refunded_amount=:amount,status='partially_refunded' " +
                        "WHERE workspace_id=:workspace AND id=:id",
                ).param("amount", refunded)
                .param("workspace", workspace)
                .param("id", payment)
                .update()
        }
        val events =
            jdbc
                .sql(
                    "SELECT kind,amount_krw,is_test,occurred_at FROM subscription_payment_events " +
                        "WHERE workspace_id=:workspace ORDER BY amount_krw",
                ).param("workspace", workspace)
                .query { rs, _ ->
                    assertThat(rs.getBoolean("is_test")).isTrue()
                    assertThat(rs.getObject("occurred_at", OffsetDateTime::class.java).year).isGreaterThan(2020)
                    rs.getInt("amount_krw")
                }.list()
        assertThat(events).containsExactly(2000, 3000, 10000)
    }

    @Test
    @DisplayName("예약은 가용 잔액이 충분하면 성공하고 거래를 남긴다")
    fun `예약 성공`() {
        val (ownerId, workspaceId) = newOwnedWorkspace()
        repository.grant(workspaceId, ownerId, 10, CreditReason.SIGNUP, note = null, actorUserId = null)

        val result = repository.reserve(ownerId, workspaceId, UUID.randomUUID(), Credits(3), enforced = true)

        assertThat(result).isInstanceOf(ReservationResult.Reserved::class.java)
        val reserved = result as ReservationResult.Reserved
        assertThat(reserved.balance).isEqualByComparingTo("10")
        assertThat(reserved.reserved).isEqualByComparingTo("3")
        assertThat(reserved.available).isEqualByComparingTo("7")
    }

    @Test
    @DisplayName("집행 중 가용 잔액이 모자라면 예약이 거절되고 잔여 가용량을 돌려준다")
    fun `예약 실패`() {
        val (ownerId, workspaceId) = newOwnedWorkspace()
        repository.grant(workspaceId, ownerId, 2, CreditReason.SIGNUP, note = null, actorUserId = null)

        val result = repository.reserve(ownerId, workspaceId, UUID.randomUUID(), Credits(3), enforced = true)

        assertThat(result).isEqualTo(ReservationResult.Insufficient(BigDecimal.valueOf(2)))
    }

    @Test
    @DisplayName("집행이 꺼지면 가용 잔액이 모자라도 예약이 성공하고 잔액이 음수로 기록된다")
    fun `집행 꺼짐은 음수를 허용한다`() {
        val (ownerId, workspaceId) = newOwnedWorkspace()

        val result = repository.reserve(ownerId, workspaceId, UUID.randomUUID(), Credits(5), enforced = false)

        assertThat(result).isInstanceOf(ReservationResult.Reserved::class.java)
        val reserved = result as ReservationResult.Reserved
        assertThat(reserved.reserved).isEqualByComparingTo("5")
        assertThat(reserved.available).isEqualByComparingTo("-5")
    }

    @Test
    fun `a canceling subscription keeps use until period end and existing reservations can finish`() {
        val (owner, workspace) = newOwnedWorkspace()
        val document = UUID.randomUUID()
        repository.grant(workspace, owner, 10, CreditReason.MANUAL, null, null)
        jdbc
            .sql(
                """
                INSERT INTO workspace_subscriptions
                    (workspace_id,plan_id,allowance,monthly_price,status,cycle_ends_at,provider)
                VALUES (:workspace,'start',50,99000,'canceling',now()+interval '1 day','toss_test')
                """.trimIndent(),
            ).param("workspace", workspace)
            .update()
        assertThat(repository.reserve(owner, workspace, document, Credits(1), enforced = true))
            .isInstanceOf(ReservationResult.Reserved::class.java)
        jdbc
            .sql(
                "UPDATE workspace_subscriptions SET cycle_ends_at = now() - interval '1 second' " +
                    "WHERE workspace_id=:workspace",
            ).param("workspace", workspace)
            .update()

        assertReservationsBlocked(owner, workspace)
        repository.consume(workspace, owner, document, UUID.randomUUID(), Credits(1))
        assertThat(repository.read(owner, workspace)!!.balance).isEqualByComparingTo("9")
        assertThat(repository.read(owner, workspace)!!.reserved).isEqualByComparingTo("0")
    }

    @Test
    fun `a refunded cycle cannot be reopened until pending reservations finish and a new payment grants credits`() {
        val (owner, workspace) = newOwnedWorkspace()
        val document = UUID.randomUUID()
        repository.grant(workspace, owner, 10, CreditReason.MANUAL, null, null)
        repository.reserve(owner, workspace, document, Credits(1), enforced = true)
        jdbc
            .sql("UPDATE workspace_credit_accounts SET refund_closed_payment_id=:payment WHERE workspace_id=:workspace")
            .param("payment", UUID.randomUUID())
            .param("workspace", workspace)
            .update()
        val cycleEndsAt = Instant.now().plusSeconds(86400)

        assertReservationsBlocked(owner, workspace)
        assertThatThrownBy {
            grantNewPaidCycle(owner, workspace, cycleEndsAt)
        }.isInstanceOf(ConflictException::class.java)
        assertThatThrownBy {
            repository.grant(workspace, owner, 5, CreditReason.MANUAL, null, null)
        }.isInstanceOf(ConflictException::class.java)
        repository.setAllowance(workspace, owner, 0, cycleEndsAt, false, CreditReason.CYCLE_END, null, null)
        assertThat(repository.read(owner, workspace)!!.balance).isEqualByComparingTo("10")

        repository.release(workspace, owner, document, UUID.randomUUID(), Credits(1))
        assertReservationsBlocked(owner, workspace)
        grantNewPaidCycle(owner, workspace, cycleEndsAt)
        assertThat(repository.reserve(owner, workspace, UUID.randomUUID(), Credits(1), enforced = true))
            .isInstanceOf(ReservationResult.Reserved::class.java)
        assertThat(CreditAccountService(repository, enforced = true).read(owner, workspace).available)
            .isEqualByComparingTo("49")
    }

    private fun grantNewPaidCycle(
        owner: UUID,
        workspace: UUID,
        end: Instant,
    ) {
        repository.setPaidAllowance(
            workspace,
            owner,
            BigDecimal("50"),
            end,
            CreditReason.PLAN_MONTHLY,
            null,
            UUID.randomUUID(),
        )
    }

    private fun assertReservationsBlocked(
        owner: UUID,
        workspace: UUID,
    ) {
        val document = UUID.randomUUID()
        val job = UUID.randomUUID()
        for (enforced in listOf(true, false)) {
            val guide = JdbcActionGuideCreditPort(jdbc, enforced)
            val generation = JdbcIllustrationGenerationCreditPort(jdbc, enforced)
            val suggestion = JdbcIllustrationSuggestionCreditPort(jdbc, enforced)
            assertThat(repository.reserve(owner, workspace, document, Credits(1), enforced))
                .isEqualTo(ReservationResult.Insufficient(BigDecimal.ZERO))
            assertThat(guide.reserve(owner, workspace, document, job, Credits(1)))
                .isEqualTo(ActionGuideCreditReservation.Insufficient(BigDecimal.ZERO))
            assertThat(generation.reserve(owner, workspace, document, job, Credits(1)))
                .isEqualTo(IllustrationGenerationCreditReservation.Insufficient(BigDecimal.ZERO))
            assertThat(suggestion.reserve(owner, workspace, document, job, Credits(1)))
                .isEqualTo(IllustrationSuggestionCreditReservation.Insufficient(BigDecimal.ZERO))
            assertThat(generation.reserve(owner, workspace, document, job, Credits(0)))
                .isEqualTo(IllustrationGenerationCreditReservation.Insufficient(BigDecimal.ZERO))
            assertThat(suggestion.reserve(owner, workspace, document, job, Credits(0)))
                .isEqualTo(IllustrationSuggestionCreditReservation.Insufficient(BigDecimal.ZERO))
            assertThat(CreditAccountService(repository, enforced).read(owner, workspace).available)
                .isEqualByComparingTo("0")
        }
    }

    @Test
    @DisplayName("소비는 잔액과 예약을 함께 줄이고 두 델타 모두 -3 거래를 남긴다")
    fun `소비`() {
        val (ownerId, workspaceId) = newOwnedWorkspace()
        repository.grant(workspaceId, ownerId, 10, CreditReason.SIGNUP, note = null, actorUserId = null)
        val documentId = UUID.randomUUID()
        val conversionId = UUID.randomUUID()
        repository.reserve(ownerId, workspaceId, documentId, Credits(3), enforced = true)

        repository.consume(workspaceId, ownerId, documentId, conversionId, Credits(3))

        val row = repository.read(ownerId, workspaceId)!!
        assertThat(row.balance).isEqualByComparingTo("7")
        assertThat(row.reserved).isEqualByComparingTo("0")
        val consumeTx = row.transactions.first { it.kind == CreditTransactionKind.CONSUME }
        assertThat(consumeTx.balanceDelta).isEqualByComparingTo("-3")
        assertThat(consumeTx.reservedDelta).isEqualByComparingTo("-3")
    }

    @Test
    @DisplayName("해제는 예약만 되돌리고 잔액은 그대로다")
    fun `해제`() {
        val (ownerId, workspaceId) = newOwnedWorkspace()
        repository.grant(workspaceId, ownerId, 10, CreditReason.SIGNUP, note = null, actorUserId = null)
        val documentId = UUID.randomUUID()
        val conversionId = UUID.randomUUID()
        repository.reserve(ownerId, workspaceId, documentId, Credits(3), enforced = true)

        repository.release(workspaceId, ownerId, documentId, conversionId, Credits(3))

        val row = repository.read(ownerId, workspaceId)!!
        assertThat(row.balance).isEqualByComparingTo("10")
        assertThat(row.reserved).isEqualByComparingTo("0")
        val releaseTx = row.transactions.first { it.kind == CreditTransactionKind.RELEASE }
        assertThat(releaseTx.balanceDelta).isEqualByComparingTo("0")
        assertThat(releaseTx.reservedDelta).isEqualByComparingTo("-3")
    }

    @Test
    @DisplayName("부여는 양수면 grant, 음수면 adjust 로 거래 종류를 가른다")
    fun `부여와 조정`() {
        val (ownerId, workspaceId) = newOwnedWorkspace()

        val afterGrant =
            repository.grant(workspaceId, ownerId, 50, CreditReason.PLAN_MONTHLY, note = "월 구독", actorUserId = null)
        assertThat(afterGrant).isEqualByComparingTo("50")

        val afterAdjust =
            repository.grant(workspaceId, ownerId, -10, CreditReason.MANUAL, note = "환급 취소", actorUserId = null)
        assertThat(afterAdjust).isEqualByComparingTo("40")

        val row = repository.read(ownerId, workspaceId)!!
        assertThat(row.transactions.map { it.kind })
            .containsExactlyInAnyOrder(CreditTransactionKind.GRANT, CreditTransactionKind.ADJUST)
    }

    @Test
    @DisplayName("주기 설정은 기존 잔액과 무관하게 balance 를 allowance 로 설정한다 — 더하지 않는다")
    fun `주기 설정은 더하지 않고 설정한다`() {
        val (ownerId, workspaceId) = newOwnedWorkspace()
        repository.grant(workspaceId, ownerId, 30, CreditReason.SIGNUP, note = null, actorUserId = null)
        val cycleEndsAt = Instant.parse("2026-10-10T00:00:00Z")

        val afterSet =
            repository.setAllowance(
                workspaceId,
                ownerId,
                50,
                cycleEndsAt,
                renews = true,
                reason = CreditReason.PLAN_MONTHLY,
                note = "주기 개시",
                actorUserId = null,
            )

        assertThat(afterSet).isEqualByComparingTo("50")
        val row = repository.read(ownerId, workspaceId)!!
        assertThat(row.balance).isEqualByComparingTo("50")
        assertThat(row.allowance).isEqualByComparingTo("50")
        assertThat(row.cycleEndsAt).isEqualTo(cycleEndsAt)
        val setTx = row.transactions.first { it.kind == CreditTransactionKind.CYCLE_SET }
        // 30 → 50, delta = +20 (80이 아니다 — 더한 것이 아니라 설정한 것이다).
        assertThat(setTx.balanceDelta).isEqualByComparingTo("20")
        assertThat(setTx.reservedDelta).isEqualByComparingTo("0")
        assertThat(setTx.note).isEqualTo("주기 개시")
    }

    @Test
    @DisplayName("주기 설정은 reserved 를 건드리지 않는다")
    fun `주기 설정은 reserved 를 보존한다`() {
        val (ownerId, workspaceId) = newOwnedWorkspace()
        repository.grant(workspaceId, ownerId, 30, CreditReason.SIGNUP, note = null, actorUserId = null)
        repository.reserve(ownerId, workspaceId, UUID.randomUUID(), Credits(5), enforced = true)

        repository.setAllowance(
            workspaceId,
            ownerId,
            50,
            Instant.parse("2026-10-10T00:00:00Z"),
            renews = true,
            reason = CreditReason.PLAN_MONTHLY,
            note = null,
            actorUserId = null,
        )

        val row = repository.read(ownerId, workspaceId)!!
        assertThat(row.reserved).isEqualByComparingTo("5")
    }

    @Test
    @DisplayName("주기 설정의 renews 는 cycle_renews 열에 그대로 남는다")
    fun `주기 설정은 renews 를 남긴다`() {
        val (ownerId, workspaceId) = newOwnedWorkspace()

        repository.setAllowance(
            workspaceId,
            ownerId,
            50,
            Instant.parse("2026-10-10T00:00:00Z"),
            renews = false,
            reason = CreditReason.SIGNUP,
            note = null,
            actorUserId = null,
        )

        val renews =
            jdbc
                .sql("SELECT cycle_renews FROM workspace_credit_accounts WHERE workspace_id = :id")
                .param("id", workspaceId)
                .query { rs, _ -> rs.getBoolean("cycle_renews") }
                .single()
        assertThat(renews).isFalse()
    }

    @Test
    @DisplayName(
        "가입 부여(CreditAccountService.grantSignupBonus)는 비갱신 1개월 주기를 연다 — " +
            "더하지 않고 설정한다",
    )
    fun `가입 부여는 비갱신 1개월 주기를 연다`() {
        val (ownerId, workspaceId) = newOwnedWorkspace()
        val fixedNow = Instant.parse("2026-09-10T00:00:00Z")
        val service =
            CreditAccountService(
                repository,
                enforced = false,
                signupGrant = 50,
                clock = Clock.fixed(fixedNow, ZoneOffset.UTC),
            )

        service.grantSignupBonus(workspaceId, ownerId, "signup-cycle-$workspaceId@example.test")

        val row = repository.read(ownerId, workspaceId)!!
        assertThat(row.balance).isEqualByComparingTo("50")
        assertThat(row.allowance).isEqualByComparingTo("50")
        val expectedCycleEndsAt = OffsetDateTime.ofInstant(fixedNow, ZoneOffset.UTC).plusMonths(1).toInstant()
        assertThat(row.cycleEndsAt).isEqualTo(expectedCycleEndsAt)
        val renews =
            jdbc
                .sql("SELECT cycle_renews FROM workspace_credit_accounts WHERE workspace_id = :id")
                .param("id", workspaceId)
                .query { rs, _ -> rs.getBoolean("cycle_renews") }
                .single()
        assertThat(renews).isFalse()
        val setTx = row.transactions.first { it.kind == CreditTransactionKind.CYCLE_SET }
        assertThat(setTx.balanceDelta).isEqualByComparingTo("50")
        assertThat(setTx.reason).isEqualTo(CreditReason.SIGNUP)
    }

    @Test
    @DisplayName("주기 설정 대상 계정 행이 없으면 NotFoundException")
    fun `주기 설정 대상이 없으면 NotFoundException`() {
        assertThat(
            org.junit.jupiter.api.assertThrows<kr.easydoc.core.exceptions.NotFoundException> {
                repository.setAllowance(
                    UUID.randomUUID(),
                    UUID.randomUUID(),
                    50,
                    Instant.parse("2026-10-10T00:00:00Z"),
                    renews = true,
                    reason = CreditReason.PLAN_MONTHLY,
                    note = null,
                    actorUserId = null,
                )
            },
        ).isNotNull()
    }

    @Test
    @DisplayName("읽기는 남의 워크스페이스면 null 이다 — 존재 은닉")
    fun `남의 워크스페이스는 null`() {
        val (_, workspaceId) = newOwnedWorkspace()
        val stranger = UUID.randomUUID()

        assertThat(repository.read(stranger, workspaceId)).isNull()
    }

    @Test
    @DisplayName("읽기는 email_verified 를 users.email_verified_at 그대로 돌려준다 — 기본은 미인증")
    fun `읽기는 이메일 인증 여부를 돌려준다`() {
        val (ownerId, workspaceId) = newOwnedWorkspace()

        val unverified = repository.read(ownerId, workspaceId)!!
        assertThat(unverified.emailVerified).isFalse()

        jdbc.sql("UPDATE users SET email_verified_at = now() WHERE id = :id").param("id", ownerId).update()

        val verified = repository.read(ownerId, workspaceId)!!
        assertThat(verified.emailVerified).isTrue()
    }

    @Test
    @DisplayName("markSignupGrantSkipped 는 계정 행에만 표시를 남기고 거래를 만들지 않는다 (V20)")
    fun `가입 부여 건너뜀 표시는 거래를 만들지 않는다`() {
        val (ownerId, workspaceId) = newOwnedWorkspace()

        assertThat(repository.read(ownerId, workspaceId)!!.signupGrantSkipped).isFalse()

        repository.markSignupGrantSkipped(workspaceId)

        val row = repository.read(ownerId, workspaceId)!!
        assertThat(row.signupGrantSkipped).isTrue()
        assertThat(row.balance).isEqualByComparingTo("0")
        assertThat(row.transactions).isEmpty()
    }

    @Test
    @DisplayName("최근 거래는 50건으로 잘리고 최신순이다")
    fun `거래는 최근 50건 최신순이다`() {
        val (ownerId, workspaceId) = newOwnedWorkspace()
        repeat(55) { i ->
            repository.grant(workspaceId, ownerId, 1, CreditReason.MANUAL, note = "grant-$i", actorUserId = null)
        }

        val row = repository.read(ownerId, workspaceId)!!

        assertThat(row.transactions).hasSize(50)
        assertThat(row.transactions.map { it.note }.first()).isEqualTo("grant-54")
    }

    @Test
    @DisplayName("주기 설정 뒤에도 거래 합 = 잔액 불변식이 성립한다")
    fun `주기 설정 뒤 정합이 성립한다`() {
        val (ownerId, workspaceId) = newOwnedWorkspace()
        repository.grant(workspaceId, ownerId, 30, CreditReason.SIGNUP, note = null, actorUserId = null)

        repository.setAllowance(
            workspaceId,
            ownerId,
            50,
            Instant.parse("2026-10-10T00:00:00Z"),
            renews = true,
            reason = CreditReason.PLAN_MONTHLY,
            note = null,
            actorUserId = null,
        )

        assertThat(repository.consistencyViolations().map { it.workspaceId }).doesNotContain(workspaceId)
    }

    @Test
    @DisplayName("정합 검사 — 거래 합계가 balance - reserved 와 어긋나면 잡아낸다")
    fun `정합 검사가 어긋난 계정을 찾는다`() {
        val (ownerId, workspaceId) = newOwnedWorkspace()
        repository.grant(workspaceId, ownerId, 10, CreditReason.SIGNUP, note = null, actorUserId = null)
        assertThat(repository.consistencyViolations().map { it.workspaceId }).doesNotContain(workspaceId)

        // 거래 없이 계정 행만 직접 뒤튼다 — 정합이 깨진 상태를 인위로 만든다.
        jdbc
            .sql("UPDATE workspace_credit_accounts SET balance = balance + 100 WHERE workspace_id = :workspaceId")
            .param("workspaceId", workspaceId)
            .update()

        val violations = repository.consistencyViolations()
        assertThat(violations.map { it.workspaceId }).contains(workspaceId)
        val violation = violations.first { it.workspaceId == workspaceId }
        assertThat(violation.balance).isNotEqualTo(violation.balanceSum)
    }

    @Test
    @DisplayName("계정 행이 없어도(롤링 배포 창) 집행이 꺼지면 예약이 성공하고 계정을 만든다 — 리뷰 HIGH-2")
    fun `계정 행 없이 예약하면 만들어서 진행한다`() {
        val ownerId = UUID.randomUUID()
        val workspaceId = UUID.randomUUID()
        jdbc
            .sql("INSERT INTO users (id, email, password_hash) VALUES (:id, :email, :hash)")
            .param("id", ownerId)
            .param("email", "credit-$ownerId@example.test")
            .param("hash", "\$argon2id\$v=19\$m=1,t=1,p=1\$c2FsdA\$aGFzaA")
            .update()
        jdbc
            .sql("INSERT INTO workspaces (id, user_id, name) VALUES (:id, :userId, :name)")
            .param("id", workspaceId)
            .param("userId", ownerId)
            .param("name", "credit-ws-${workspaceId.toString().take(8)}")
            .update()
        // ensureAccount 를 부르지 않는다 — 계정 행이 아직 없는 상태를 그대로 흉내낸다.

        val result = repository.reserve(ownerId, workspaceId, UUID.randomUUID(), Credits(5), enforced = false)

        assertThat(result).isInstanceOf(ReservationResult.Reserved::class.java)
        val reserved = result as ReservationResult.Reserved
        assertThat(reserved.reserved).isEqualByComparingTo("5")
        assertThat(reserved.available).isEqualByComparingTo("-5")
    }

    @Test
    @DisplayName("V15 이전 문서(0 크레딧)는 소비·해제가 계정을 바꾸지 않는다 — 서비스 층 no-op 과 별개로, 0 인자를 그대로 넣어도 금액이 0이라 무해하다")
    fun `0 크레딧 소비는 무해하다`() {
        val (ownerId, workspaceId) = newOwnedWorkspace()
        repository.grant(workspaceId, ownerId, 10, CreditReason.SIGNUP, note = null, actorUserId = null)

        repository.consume(workspaceId, ownerId, UUID.randomUUID(), UUID.randomUUID(), Credits(0))

        val row = repository.read(ownerId, workspaceId)!!
        assertThat(row.balance).isEqualByComparingTo("10")
        assertThat(row.reserved).isEqualByComparingTo("0")
    }

    @Test
    @DisplayName("동시 등록 2건, 가용 1 → 정확히 하나만 예약에 성공한다")
    fun `동시 예약은 하나만 성공한다`() {
        val (ownerId, workspaceId) = newOwnedWorkspace()
        repository.grant(workspaceId, ownerId, 1, CreditReason.SIGNUP, note = null, actorUserId = null)

        val barrier = CyclicBarrier(2)
        val firstAttempt =
            interference.submit<ReservationResult> {
                barrier.await(TASK_TIMEOUT_SECONDS, TimeUnit.SECONDS)
                JdbcCreditAccountRepository(JdbcClient.create(dataSource()))
                    .reserve(ownerId, workspaceId, UUID.randomUUID(), Credits(1), enforced = true)
            }
        val secondAttempt =
            interference.submit<ReservationResult> {
                barrier.await(TASK_TIMEOUT_SECONDS, TimeUnit.SECONDS)
                JdbcCreditAccountRepository(JdbcClient.create(dataSource()))
                    .reserve(ownerId, workspaceId, UUID.randomUUID(), Credits(1), enforced = true)
            }

        val results =
            listOf(
                firstAttempt.get(TASK_TIMEOUT_SECONDS, TimeUnit.SECONDS),
                secondAttempt.get(TASK_TIMEOUT_SECONDS, TimeUnit.SECONDS),
            )

        val successes = results.filterIsInstance<ReservationResult.Reserved>()
        val insufficient = results.filterIsInstance<ReservationResult.Insufficient>()
        assertThat(successes)
            .withFailMessage("정확히 하나만 성공해야 하는데 %d 개가 성공했다 — %s", successes.size, results)
            .hasSize(1)
        assertThat(insufficient).hasSize(1)

        val row = repository.read(ownerId, workspaceId)!!
        assertThat(row.balance - row.reserved).isEqualByComparingTo("0")
    }

    @Test
    @DisplayName(
        "주기 설정과 예약이 동시에 일어나도 예약(reserved)이 보존되고 정합이 깨지지 않는다 — " +
            "MEDIUM 리뷰 지적",
    )
    fun `주기 설정과 예약 동시 실행은 안전하다`() {
        val (ownerId, workspaceId) = newOwnedWorkspace()
        repository.grant(workspaceId, ownerId, 30, CreditReason.SIGNUP, note = null, actorUserId = null)

        val barrier = CyclicBarrier(2)
        val setAllowanceAttempt =
            interference.submit {
                barrier.await(TASK_TIMEOUT_SECONDS, TimeUnit.SECONDS)
                JdbcCreditAccountRepository(JdbcClient.create(dataSource()))
                    .setAllowance(
                        workspaceId,
                        ownerId,
                        50,
                        Instant.parse("2026-10-10T00:00:00Z"),
                        renews = true,
                        reason = CreditReason.PLAN_MONTHLY,
                        note = null,
                        actorUserId = null,
                    )
            }
        val reserveAttempt =
            interference.submit<ReservationResult> {
                barrier.await(TASK_TIMEOUT_SECONDS, TimeUnit.SECONDS)
                JdbcCreditAccountRepository(JdbcClient.create(dataSource()))
                    .reserve(ownerId, workspaceId, UUID.randomUUID(), Credits(5), enforced = false)
            }

        setAllowanceAttempt.get(TASK_TIMEOUT_SECONDS, TimeUnit.SECONDS)
        val reserveResult = reserveAttempt.get(TASK_TIMEOUT_SECONDS, TimeUnit.SECONDS)

        assertThat(reserveResult).isInstanceOf(ReservationResult.Reserved::class.java)
        val row = repository.read(ownerId, workspaceId)!!
        // 예약(5)이 보존된다 — 주기 설정이 reserved 를 건드리지 않는다는 설계가 동시
        // 실행에서도 성립한다(row lock 이 두 UPDATE를 직렬화한다).
        assertThat(row.reserved).isEqualByComparingTo("5")
        // 주기 설정 결과(더한 것이 아니라 설정한 50)가 손실 없이 반영된다.
        assertThat(row.balance).isEqualByComparingTo("50")
        assertThat(row.allowance).isEqualByComparingTo("50")
        // 거래 합 = 잔액/예약 불변식이 동시 실행 뒤에도 성립한다.
        assertThat(repository.consistencyViolations().map { it.workspaceId }).doesNotContain(workspaceId)
    }

    @Test
    @DisplayName(
        "주기 설정과 소비(consume)가 동시에 일어나도 정합이 깨지지 않는다 — MEDIUM 리뷰 지적",
    )
    fun `주기 설정과 소비 동시 실행은 안전하다`() {
        val (ownerId, workspaceId) = newOwnedWorkspace()
        repository.grant(workspaceId, ownerId, 30, CreditReason.SIGNUP, note = null, actorUserId = null)
        val documentId = UUID.randomUUID()
        repository.reserve(ownerId, workspaceId, documentId, Credits(10), enforced = true)

        val barrier = CyclicBarrier(2)
        val setAllowanceAttempt =
            interference.submit {
                barrier.await(TASK_TIMEOUT_SECONDS, TimeUnit.SECONDS)
                JdbcCreditAccountRepository(JdbcClient.create(dataSource()))
                    .setAllowance(
                        workspaceId,
                        ownerId,
                        50,
                        Instant.parse("2026-10-10T00:00:00Z"),
                        renews = false,
                        reason = CreditReason.SIGNUP,
                        note = null,
                        actorUserId = null,
                    )
            }
        val consumeAttempt =
            interference.submit {
                barrier.await(TASK_TIMEOUT_SECONDS, TimeUnit.SECONDS)
                JdbcCreditAccountRepository(JdbcClient.create(dataSource()))
                    .consume(workspaceId, ownerId, documentId, UUID.randomUUID(), Credits(10))
            }

        setAllowanceAttempt.get(TASK_TIMEOUT_SECONDS, TimeUnit.SECONDS)
        consumeAttempt.get(TASK_TIMEOUT_SECONDS, TimeUnit.SECONDS)

        val row = repository.read(ownerId, workspaceId)!!
        // 소비가 예약을 마저 정리한다 — 동시에 주기가 설정돼도 reserved 는 0으로
        // 떨어져야 한다(소비 자신이 자기 몫을 뺀다, 주기 설정과 무관하다).
        assertThat(row.reserved).isZero()
        // 거래 합 = 잔액/예약 불변식이 동시 실행 뒤에도 성립한다 — 순서와 무관하게
        // 어느 쪽이 이겨도 정합은 깨지지 않는다(row lock 이 직렬화한다).
        assertThat(repository.consistencyViolations().map { it.workspaceId }).doesNotContain(workspaceId)
    }

    @Test
    @DisplayName("부여 대상 계정 행이 없으면 NotFoundException — 리뷰 MEDIUM-8")
    fun `부여 대상이 없으면 NotFoundException`() {
        assertThat(
            org.junit.jupiter.api.assertThrows<kr.easydoc.core.exceptions.NotFoundException> {
                repository.grant(
                    UUID.randomUUID(),
                    UUID.randomUUID(),
                    10,
                    CreditReason.SIGNUP,
                    note = null,
                    actorUserId = null,
                )
            },
        ).isNotNull()
    }

    @Test
    @DisplayName("워크스페이스 소유자 조회 — credit-grant 프로필(C2)이 쓴다")
    fun `소유자 조회`() {
        val (ownerId, workspaceId) = newOwnedWorkspace()

        assertThat(repository.ownerOf(workspaceId)).isEqualTo(ownerId)
    }

    @Test
    @DisplayName("없는 워크스페이스의 소유자 조회는 null 이다")
    fun `없는 워크스페이스는 null`() {
        assertThat(repository.ownerOf(UUID.randomUUID())).isNull()
    }

    private fun newOwnedWorkspace(): Pair<UUID, UUID> {
        val ownerId = UUID.randomUUID()
        val workspaceId = UUID.randomUUID()
        jdbc
            .sql(
                "INSERT INTO users (id, email, password_hash) VALUES (:id, :email, :hash)",
            ).param("id", ownerId)
            .param("email", "credit-$ownerId@example.test")
            .param("hash", "\$argon2id\$v=19\$m=1,t=1,p=1\$c2FsdA\$aGFzaA")
            .update()
        jdbc
            .sql("INSERT INTO workspaces (id, user_id, name) VALUES (:id, :userId, :name)")
            .param("id", workspaceId)
            .param("userId", ownerId)
            .param("name", "credit-ws-${workspaceId.toString().take(8)}")
            .update()
        repository.ensureAccount(workspaceId)
        return ownerId to workspaceId
    }

    private fun dataSource(): DataSource =
        DriverManagerDataSource(database.jdbcUrl, database.username, database.password)

    private companion object {
        const val TASK_TIMEOUT_SECONDS = 10L
    }
}
