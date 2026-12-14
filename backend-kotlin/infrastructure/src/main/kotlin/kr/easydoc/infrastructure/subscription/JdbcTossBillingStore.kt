package kr.easydoc.infrastructure.subscription

import kr.easydoc.application.crypto.ContentCipher
import kr.easydoc.application.retention.RetainedTransactionArchiver
import kr.easydoc.application.subscription.BillingOrder
import kr.easydoc.application.subscription.BillingSession
import kr.easydoc.application.subscription.TossBillingStore
import kr.easydoc.application.subscription.TossPayment
import kr.easydoc.core.crypto.EncryptedContent
import kr.easydoc.core.crypto.EncryptedField
import kr.easydoc.infrastructure.retention.NoopRetainedTransactionArchiver
import org.springframework.jdbc.core.simple.JdbcClient
import java.sql.ResultSet
import java.time.Instant
import java.time.OffsetDateTime
import java.time.ZoneOffset
import java.util.UUID

@Suppress("TooManyFunctions") // Implements the durable billing store and encrypted payload codecs.
class JdbcTossBillingStore(
    private val jdbc: JdbcClient,
    private val cipher: ContentCipher,
    private val retainedTransactionArchiver: RetainedTransactionArchiver,
) : TossBillingStore {
    /**
     * Isolated legacy fixtures do not create the legal archive.  The production bean is wired
     * through [TossConfiguration] with the real JDBC archiver; keeping this constructor only
     * preserves the small store encryption fixtures that exercise this adapter in isolation.
     */
    constructor(jdbc: JdbcClient, cipher: ContentCipher) :
        this(jdbc, cipher, NoopRetainedTransactionArchiver())

    private val codec = BillingPayloadCodec(cipher)
    private val refundSettlement = JdbcTossRefundSettlement(jdbc)

    override fun stopScheduled(workspace: UUID) {
        jdbc
            .sql(
                """
                UPDATE toss_billing_orders SET status='canceled' WHERE workspace_id=:workspace
                    AND (status IN ('scheduled','suspend_pending') OR (kind='renewal' AND status='pending'))
                """.trimIndent(),
            ).param("workspace", workspace)
            .update()
    }

    override fun replacementBlocked(workspace: UUID): Boolean =
        jdbc
            .sql(
                """
                SELECT EXISTS(SELECT 1 FROM toss_billing_orders WHERE workspace_id=:workspace
                    AND status IN ('pending','processing','manual_review')) OR EXISTS(
                    SELECT 1 FROM admin_billing_operations WHERE workspace_id=:workspace AND status='pending')
                """.trimIndent(),
            ).param("workspace", workspace)
            .query(Boolean::class.java)
            .single()

    override fun expiredReplacements(now: Instant): List<UUID> =
        jdbc
            .sql(
                """
                SELECT workspace_id FROM toss_billing_sessions WHERE purpose='replace_card'
                    AND state='authorizing' AND expires_at<=:now ORDER BY expires_at LIMIT 50
                """.trimIndent(),
            ).param("now", now.atOffset(ZoneOffset.UTC))
            .query(UUID::class.java)
            .list()
            .filterNotNull()

    override fun sessionByBillingKey(
        key: kr.easydoc.core.security.Secret,
        environment: String,
    ): BillingSession? =
        jdbc
            .sql("SELECT workspace_id FROM toss_billing_sessions WHERE key_fingerprint=:key AND environment=:env")
            .param("key", fingerprint(key))
            .param("env", environment)
            .query(UUID::class.java)
            .optional()
            .orElse(null)
            ?.let(::session)

    private fun fingerprint(key: kr.easydoc.core.security.Secret?): String? =
        key?.let {
            java.security.MessageDigest
                .getInstance("SHA-256")
                .digest(it.reveal().toByteArray())
                .joinToString("") { byte -> "%02x".format(byte) }
        }

    override fun latestOrder(workspace: UUID): BillingOrder? =
        jdbc
            .sql(
                "SELECT id FROM toss_billing_orders WHERE workspace_id=:workspace AND kind<>'refund' " +
                    "ORDER BY created_at DESC,attempt DESC LIMIT 1",
            ).param("workspace", workspace)
            .query(UUID::class.java)
            .optional()
            .orElse(null)
            ?.let(::order)

    override fun session(workspace: UUID): BillingSession? =
        jdbc
            .sql("SELECT * FROM toss_billing_sessions WHERE workspace_id=:workspace")
            .param("workspace", workspace)
            .query { rs, _ ->
                val id = rs.getObject("id", UUID::class.java)
                val data = codec.decodeSession(encrypted(rs), id)
                BillingSession(
                    rs.getObject("workspace_id", UUID::class.java),
                    id,
                    rs.getObject("customer", UUID::class.java),
                    rs.getString("plan_id"),
                    instant(rs, "expires_at"),
                    data.authKey,
                    data.billingKey,
                    rs.getString("state"),
                    data.simulateFailure,
                    rs.getString("environment"),
                    rs.getString("purpose"),
                    rs.getString("consent_version"),
                    rs.getObject("consent_at", OffsetDateTime::class.java)?.toInstant(),
                    data.previousBillingKey,
                    data.previousCustomer,
                    data.cardLastFour,
                    data.previousCardLastFour,
                )
            }.optional()
            .orElse(null)

    override fun saveSession(session: BillingSession) {
        val encrypted = codec.encodeSession(session)
        jdbc
            .sql(
                """
                INSERT INTO toss_billing_sessions
                  (workspace_id,id,customer,plan_id,state,expires_at,payload_encrypted,encryption_scheme,key_version,environment,purpose,consent_version,consent_at,key_fingerprint,cleanup_pending)
                VALUES (:workspace,:id,:customer,:plan,:state,:expires,:payload,:scheme,:version,:environment,:purpose,:consentVersion,:consentAt,:fingerprint,:cleanup)
                ON CONFLICT (workspace_id) DO UPDATE SET id=EXCLUDED.id, customer=EXCLUDED.customer,
                  plan_id=EXCLUDED.plan_id, environment=EXCLUDED.environment,purpose=EXCLUDED.purpose,
                  consent_version=EXCLUDED.consent_version,consent_at=EXCLUDED.consent_at,key_fingerprint=EXCLUDED.key_fingerprint,cleanup_pending=EXCLUDED.cleanup_pending,
                  state=EXCLUDED.state, expires_at=EXCLUDED.expires_at, payload_encrypted=EXCLUDED.payload_encrypted,
                  encryption_scheme=EXCLUDED.encryption_scheme, key_version=EXCLUDED.key_version
                """.trimIndent(),
            ).param("workspace", session.workspaceId)
            .param("environment", session.environment)
            .param("purpose", session.purpose)
            .param("cleanup", session.previousBillingKey != null)
            .param("fingerprint", fingerprint(session.billingKey))
            .param("consentVersion", session.consentVersion)
            .param("consentAt", session.consentAt?.atOffset(ZoneOffset.UTC))
            .param("id", session.id)
            .param("customer", session.customer)
            .param(
                "plan",
                session.planId,
            ).param("state", session.state)
            .param("expires", session.expiresAt.atOffset(ZoneOffset.UTC))
            .param(
                "payload",
                encrypted.bytes,
            ).param("scheme", encrypted.scheme)
            .param("version", encrypted.keyVersion)
            .update()
    }

    override fun order(id: UUID): BillingOrder? =
        jdbc
            .sql("SELECT * FROM toss_billing_orders WHERE id=:id")
            .param("id", id)
            .query { rs, _ ->
                val payment = codec.decodeOrder(encrypted(rs), id)
                BillingOrder(
                    id,
                    rs.getObject("workspace_id", UUID::class.java),
                    rs.getString("plan_id"),
                    rs.getInt("amount"),
                    instant(rs, "created_at"),
                    instant(rs, "cycle_ends_at"),
                    rs.getString("kind"),
                    rs.getObject("original_id", UUID::class.java),
                    rs.getInt("previous_remaining"),
                    rs.getString("status"),
                    payment,
                    rs.getBoolean("simulate_failure"),
                    rs.getString("environment"),
                    rs.getObject("cycle_id", UUID::class.java),
                    rs.getInt("attempt"),
                    rs.getObject("first_failure_at", OffsetDateTime::class.java)?.toInstant(),
                    instant(rs, "next_attempt_at"),
                )
            }.optional()
            .orElse(null)

    override fun saveOrder(order: BillingOrder) {
        val encrypted = codec.encodeOrder(order)
        jdbc
            .sql(
                """
                INSERT INTO toss_billing_orders
                  (id,workspace_id,plan_id,amount,created_at,cycle_ends_at,kind,original_id,
                  previous_remaining,status,simulate_failure,payload_encrypted,encryption_scheme,key_version,
                  environment,cycle_id,attempt,first_failure_at,next_attempt_at,approved_at,canceled_at)
                VALUES (:id,:workspace,:plan,:amount,:created,:end,:kind,:original,:previous,:status,:fail,:payload,
                  :scheme,:version,:environment,:cycle,:attempt,:firstFailure,:next,:approved,:canceled)
                ON CONFLICT (id) DO UPDATE SET status=EXCLUDED.status,payload_encrypted=EXCLUDED.payload_encrypted,
                  encryption_scheme=EXCLUDED.encryption_scheme,key_version=EXCLUDED.key_version,lease_until=NULL,
                    sync_requested=false,cycle_ends_at=EXCLUDED.cycle_ends_at,
                    first_failure_at=EXCLUDED.first_failure_at,next_attempt_at=EXCLUDED.next_attempt_at,
                    approved_at=EXCLUDED.approved_at,canceled_at=EXCLUDED.canceled_at
                """.trimIndent(),
            ).param(
                "id",
                order.id,
            ).param("environment", order.environment)
            .param("cycle", order.cycleId)
            .param("attempt", order.attempt)
            .param("firstFailure", order.firstFailureAt?.atOffset(ZoneOffset.UTC))
            .param("next", order.nextAttemptAt.atOffset(ZoneOffset.UTC))
            .param("approved", order.payment?.approvedAt?.atOffset(ZoneOffset.UTC))
            .param("canceled", order.payment?.canceledAt?.atOffset(ZoneOffset.UTC))
            .param("workspace", order.workspaceId)
            .param("plan", order.planId)
            .param("amount", order.amount)
            .param(
                "created",
                order.createdAt.atOffset(ZoneOffset.UTC),
            ).param("end", order.cycleEndsAt.atOffset(ZoneOffset.UTC))
            .param("kind", order.kind)
            .param("original", order.originalId)
            .param("previous", order.previousRemaining)
            .param("status", order.status)
            .param("fail", order.simulateFailure)
            .param("payload", encrypted.bytes)
            .param("scheme", encrypted.scheme)
            .param("version", encrypted.keyVersion)
            .update()
    }

    override fun pending(workspace: UUID): Boolean =
        jdbc
            .sql(
                "SELECT sum(n) FROM (SELECT count(*) AS n FROM toss_billing_orders " +
                    "WHERE workspace_id=:workspace AND status IN " +
                    "('pending','processing','manual_review','suspend_pending','scheduled') " +
                    "UNION ALL SELECT count(*) FROM admin_billing_operations " +
                    "WHERE workspace_id=:workspace AND status='pending') AS pending_operations",
            ).param("workspace", workspace)
            .query(Int::class.java)
            .single() > 0

    override fun claim(
        id: UUID,
        now: Instant,
    ): BillingOrder? {
        val changed =
            jdbc
                .sql(
                    """
                    UPDATE toss_billing_orders SET lease_until=:lease,
                      status=CASE WHEN status IN ('pending','scheduled') THEN 'processing' ELSE status END
                    WHERE id=:id AND (lease_until IS NULL OR lease_until <= :now)
                      AND (status NOT IN ('pending','scheduled','suspend_pending') OR next_attempt_at<=:now)
                    """.trimIndent(),
                ).param(
                    "id",
                    id,
                ).param(
                    "now",
                    now.atOffset(ZoneOffset.UTC),
                ).param("lease", now.plusSeconds(LEASE_SECONDS).atOffset(ZoneOffset.UTC))
                .update()
        return if (changed == 1) order(id) else null
    }

    override fun release(
        id: UUID,
        nextAttempt: Instant,
    ) {
        jdbc
            .sql(
                "UPDATE toss_billing_orders SET lease_until=NULL,next_attempt_at=:next WHERE id=:id",
            ).param("id", id)
            .param("next", nextAttempt.atOffset(ZoneOffset.UTC))
            .update()
    }

    override fun candidates(now: Instant): List<UUID> =
        jdbc
            .sql(
                """
                SELECT id FROM toss_billing_orders WHERE ((status IN ('pending','processing','suspend_pending','scheduled') AND
                  next_attempt_at<=:now) OR sync_requested OR (status='paid' AND kind IN ('charge','renewal') AND next_attempt_at<=:now))
                  AND (lease_until IS NULL OR lease_until<=:now) ORDER BY next_attempt_at LIMIT 50
                """.trimIndent(),
            ).param("now", now.atOffset(ZoneOffset.UTC))
            .query(UUID::class.java)
            .list()
            .filterNotNull()

    override fun requestSync(id: UUID) {
        jdbc
            .sql(
                "UPDATE toss_billing_orders SET sync_requested=true WHERE id=:id AND kind IN ('charge','renewal')",
            ).param("id", id)
            .update()
    }

    override fun refundAuthorized(operation: UUID): Boolean =
        jdbc
            .sql(
                """
                SELECT EXISTS (
                    SELECT 1 FROM admin_billing_operations
                    WHERE operation_id=:operation AND status='pending' AND policy_checked
                )
                """.trimIndent(),
            ).param("operation", operation)
            .query(Boolean::class.java)
            .single()

    override fun refundRecoveryPending(workspace: UUID): Boolean =
        jdbc
            .sql(
                """
                SELECT EXISTS (
                    SELECT 1 FROM workspace_credit_accounts
                    WHERE workspace_id=:workspace AND refund_closed_payment_id IS NOT NULL AND reserved > 0
                )
                """.trimIndent(),
            ).param("workspace", workspace)
            .query(Boolean::class.java)
            .single()

    override fun savePayment(
        order: BillingOrder,
        payment: TossPayment,
    ) {
        val refunded = payment.amount - payment.remainingAmount
        val status =
            when {
                payment.remainingAmount == 0 -> "refunded"
                payment.remainingAmount < payment.amount -> "partially_refunded"
                else -> "paid"
            }
        // The legal record must be durable in the same transaction as the live payment row.
        // Read the old refund total before the upsert so a replay archives only the new refund
        // delta.  If archiving fails, this method throws before subscription_payments is written.
        val previousRefundedAmount =
            jdbc
                .sql(
                    "SELECT refunded_amount FROM subscription_payments " +
                        "WHERE workspace_id=:workspace AND id=:id",
                ).param("workspace", order.workspaceId)
                .param("id", order.id)
                .query { rs, _ -> rs.getInt("refunded_amount") }
                .optional()
                .orElse(0)
        retainedTransactionArchiver.archivePayment(
            order = order,
            payment = payment,
            previousRefundedAmount = previousRefundedAmount,
            customerEmail = null,
            consent = null,
        )
        jdbc
            .sql(
                """
                INSERT INTO subscription_payments
                  (workspace_id,id,plan_id,amount,status,created_at,simulated_failure,provider,refunded_amount)
                VALUES (:workspace,:id,:plan,:amount,:status,:created,:fail,:provider,:refunded)
                ON CONFLICT (workspace_id,id) DO UPDATE SET
                  status=EXCLUDED.status,refunded_amount=EXCLUDED.refunded_amount
                """.trimIndent(),
            ).param(
                "workspace",
                order.workspaceId,
            ).param("id", order.id)
            .param("plan", order.planId)
            .param("amount", payment.amount)
            .param(
                "status",
                status,
            ).param("created", (payment.approvedAt ?: order.createdAt).atOffset(ZoneOffset.UTC))
            .param("provider", order.environment)
            .param("fail", order.simulateFailure)
            .param("refunded", refunded)
            .update()
        if (refunded > previousRefundedAmount) refundSettlement.apply(order, previousRefundedAmount, refunded)
    }

    override fun cleanupCandidates(): List<UUID> =
        jdbc
            .sql(
                "SELECT workspace_id FROM toss_billing_sessions WHERE state='revoking' " +
                    "OR (state IN ('active','needs_card') AND cleanup_pending) LIMIT 50",
            ).query(UUID::class.java)
            .list()
            .filterNotNull()

    override fun authorizationCandidates(retryCutoff: Instant): List<UUID> =
        jdbc
            .sql(
                "SELECT workspace_id FROM toss_billing_sessions " +
                    "WHERE state='issuing' " +
                    "ORDER BY expires_at LIMIT 50",
            ).query(UUID::class.java)
            .list()
            .filterNotNull()

    /** Update only the envelope, and only if the ciphertext read is still current. Never resets a payment lease. */
    fun rotateSecrets() {
        listOf(EncryptedField.BILLING_SESSION, EncryptedField.BILLING_ORDER).forEach { field ->
            val table = field.wireName.substringBefore('.')
            val rows =
                jdbc
                    .sql(
                        "SELECT id,payload_encrypted,encryption_scheme,key_version FROM $table WHERE " +
                            "key_version<>:version",
                    ).param("version", cipher.writeKeyVersion)
                    .query { rs, _ ->
                        rs.getObject("id", UUID::class.java) to
                            EncryptedContent(
                                rs.getBytes("payload_encrypted"),
                                rs.getString("encryption_scheme"),
                                rs.getInt("key_version"),
                            )
                    }.list()
            rows.forEach { (id, old) ->
                val updated = codec.rotate(old, id, field)
                val count =
                    jdbc
                        .sql(
                            "UPDATE $table SET " +
                                "payload_encrypted=:payload,encryption_scheme=:scheme," +
                                "key_version=:version " +
                                "WHERE id=:id AND payload_encrypted=:old",
                        ).param(
                            "payload",
                            updated.bytes,
                        ).param("scheme", updated.scheme)
                        .param("version", updated.keyVersion)
                        .param("id", id)
                        .param("old", old.bytes)
                        .update()
                check(count == 1) { "Billing key rotation encountered a concurrent update; retry rotation" }
            }
        }
    }

    private fun encrypted(rs: ResultSet): EncryptedContent =
        EncryptedContent(
            rs.getBytes("payload_encrypted"),
            rs.getString("encryption_scheme"),
            rs.getInt("key_version"),
        )

    private companion object {
        const val LEASE_SECONDS = 120L
    }

    private fun instant(
        rs: ResultSet,
        key: String,
    ): Instant = rs.getObject(key, OffsetDateTime::class.java).toInstant()
}
