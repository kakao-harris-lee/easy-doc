package kr.easydoc.infrastructure.retention

import kr.easydoc.application.subscription.BillingOrder
import kr.easydoc.application.subscription.BillingSession
import kr.easydoc.application.subscription.TossPayment
import kr.easydoc.core.security.Secret
import kr.easydoc.infrastructure.DatabaseHandle
import kr.easydoc.infrastructure.PostgresTestSupport
import kr.easydoc.infrastructure.crypto.AesGcmContentCipher
import org.flywaydb.core.Flyway
import org.springframework.jdbc.core.simple.JdbcClient
import org.springframework.jdbc.datasource.DriverManagerDataSource
import java.time.Clock
import java.time.Instant
import java.time.ZoneOffset
import java.util.Base64
import java.util.UUID

// 보존 거래 기록 테스트가 함께 쓰는 준비 코드.
//
// JdbcRetainedTransactionRepositoryTest 와 RetainedConsentLegalVersionTest 가 같은 스키마·같은
// 소유자·같은 결제 이력을 깔고 시작하므로, 두 클래스에 같은 코드를 베껴 두면 한쪽만 고쳐져 조용히
// 갈라진다. 최상위 internal 로 두어 두 클래스의 호출부가 수식 없이 그대로 쓰도록 했다 — 선언만
// 옮기고 호출부는 한 줄도 건드리지 않는 것이 분리의 안전한 범위다.
//
// 컨테이너는 PostgresTestSupport 의 object 가 지연 초기화로 하나만 띄우고, 테스트 JVM 이 모듈
// 전체에 하나라 클래스를 나눠도 컨테이너는 그대로 공유된다. database 가 호출마다 새 빈
// 데이터베이스를 만드는 것이 격리 단위다.

/** 보존 기간·파기 경계를 재는 고정 시각. 저장소에 [Clock.fixed] 로 주입한다. */
internal val now: Instant = Instant.parse("2026-10-11T00:00:00Z")

internal fun repository(
    db: DatabaseHandle,
    version: Int,
): JdbcRetainedTransactionRepository =
    JdbcRetainedTransactionRepository(
        JdbcClient.create(DriverManagerDataSource(db.jdbcUrl, db.username, db.password)),
        AesGcmContentCipher(mapOf(1 to key(1), 2 to key(2)), version),
        Clock.fixed(now, ZoneOffset.UTC),
    )

internal fun legalResource(path: String): String =
    requireNotNull(RetainedFixtureClasspath::class.java.classLoader.getResource(path)) { "$path 리소스가 없다" }.readText()

internal fun database(prefix: String): DatabaseHandle =
    PostgresTestSupport.createEmptyDatabase(prefix).also { db ->
        Flyway
            .configure()
            .dataSource(
                db.jdbcUrl,
                db.username,
                db.password,
            ).locations("classpath:db/migration")
            .load()
            .migrate()
    }

internal fun owner(db: DatabaseHandle): Triple<UUID, UUID, UUID> {
    val user = UUID.randomUUID()
    val workspace = UUID.randomUUID()
    val session = UUID.randomUUID()
    db.execute("INSERT INTO users(id,email,password_hash) VALUES ('$user','buyer@example.test','test')")
    db.execute("INSERT INTO workspaces(id,user_id,name) VALUES ('$workspace','$user','retained')")
    db.execute(
        """
        INSERT INTO toss_billing_sessions(workspace_id,id,customer,plan_id,state,expires_at,payload_encrypted,encryption_scheme,key_version,environment,purpose,consent_version,consent_at)
        VALUES ('$workspace','$session','$user','start','revoked','2030-01-01T00:00:00Z',decode('00','hex'),'aes256gcm-v1',1,'toss_live','purchase','start-monthly-v1','2026-11-01T00:00:00Z')
        """.trimIndent(),
    )
    return Triple(user, workspace, session)
}

internal fun sessionModel(
    workspace: UUID,
    id: UUID,
    customer: UUID,
) = BillingSession(
    workspace,
    id,
    customer,
    "start",
    now.plusSeconds(3600),
    environment = "toss_live",
    purpose = "purchase",
    consentVersion = "start-monthly-v1",
    consentAt = Instant.parse("2026-11-01T00:00:00Z"),
)

@Suppress("LongParameterList", "LongMethod") // Seed the complete payment and refund history used by archive tests.
internal fun paymentIds(
    db: DatabaseHandle,
    workspace: UUID,
    plan: String,
    amount: Int,
    refunded: Int,
    approvedAt: Instant? = Instant.parse("2026-10-07T00:00:00Z"),
    orderId: UUID = UUID.randomUUID(),
): PaymentFixture {
    val refundId = UUID.randomUUID()
    val remaining = amount - refunded
    db.execute(
        """
        INSERT INTO toss_billing_orders(id,workspace_id,plan_id,amount,created_at,cycle_ends_at,kind,status,payload_encrypted,encryption_scheme,key_version,environment,cycle_id,approved_at)
        VALUES ('$orderId','$workspace','$plan',$amount,'2026-09-30T00:00:00Z','2026-11-01T00:00:00Z','charge','paid',decode('00','hex'),'aes256gcm-v1',1,'toss_live','$orderId',${approvedAt?.let {
            "'$it'"
        } ?: "NULL"})
        """.trimIndent(),
    )
    db.execute(
        """
        INSERT INTO subscription_payments(workspace_id,id,plan_id,amount,status,created_at,simulated_failure,provider,refunded_amount)
        VALUES ('$workspace','$orderId','$plan',$amount,'${if (refunded == amount) {
            "refunded"
        } else if (refunded > 0) {
            "partially_refunded"
        } else {
            "paid"
        }}','2026-09-30T00:00:00Z',false,'toss_live',$refunded)
        """.trimIndent(),
    )
    if (refunded > 0) {
        db.execute(
            """
            INSERT INTO toss_billing_orders(id,workspace_id,plan_id,amount,created_at,cycle_ends_at,kind,original_id,previous_remaining,status,payload_encrypted,encryption_scheme,key_version,environment,cycle_id,approved_at,canceled_at)
            VALUES ('$refundId','$workspace','$plan',$refunded,'2026-10-08T00:00:00Z','2026-11-01T00:00:00Z','refund','$orderId',$amount,'paid',decode('00','hex'),'aes256gcm-v1',1,'toss_live','$refundId','2026-10-07T00:00:00Z','2026-10-08T00:00:00Z')
            """.trimIndent(),
        )
    }
    val order =
        BillingOrder(
            orderId,
            workspace,
            plan,
            amount,
            Instant.parse("2026-09-30T00:00:00Z"),
            Instant.parse("2026-11-01T00:00:00Z"),
            status = "paid",
            environment = "toss_live",
        )
    val payment =
        TossPayment(
            Secret("payment"),
            orderId,
            "DONE",
            amount,
            remaining,
            Secret("receipt"),
            approvedAt,
            canceledAt =
                if (refunded >
                    0
                ) {
                    Instant.parse("2026-10-08T00:00:00Z")
                } else {
                    null
                },
        )
    return PaymentFixture(order, payment)
}

private fun key(value: Byte): Secret = Secret(Base64.getEncoder().encodeToString(ByteArray(32) { value }))

internal data class PaymentFixture(
    val order: BillingOrder,
    val payment: TossPayment,
)

/** [legalResource] 가 읽을 테스트 classpath 의 기준. 최상위 함수에는 `javaClass` 가 없다. */
private object RetainedFixtureClasspath
