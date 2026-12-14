package kr.easydoc.api

import kr.easydoc.api.support.ContractSpec
import kr.easydoc.application.admin.AdminMetricsRepository
import kr.easydoc.application.admin.AdminMetricsService
import kr.easydoc.infrastructure.PostgresTestSupport
import org.assertj.core.api.Assertions.assertThat
import org.junit.jupiter.api.Test
import org.springframework.beans.factory.annotation.Autowired
import org.springframework.boot.test.context.SpringBootTest
import org.springframework.boot.test.web.server.LocalServerPort
import org.springframework.test.context.DynamicPropertyRegistry
import org.springframework.test.context.DynamicPropertySource
import tools.jackson.databind.ObjectMapper
import java.net.URI
import java.net.http.HttpClient
import java.net.http.HttpRequest
import java.net.http.HttpResponse
import java.time.Clock
import java.time.Instant
import java.time.YearMonth
import java.time.ZoneId
import java.util.UUID

@SpringBootTest(
    webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
    properties = ["easydoc.auth.jwt-secret=$ADMIN_REACH_TEST_SECRET"],
)
class AdminMonthlyReachTest {
    @LocalServerPort
    private var port: Int = 0

    @Autowired
    private lateinit var metricsRepository: AdminMetricsRepository

    private val json = ObjectMapper()

    @Suppress("LongMethod")
    @Test
    fun `monthly admin endpoints enforce access and serialize their full declared schemas`() {
        val admin = account(true)
        val owner = account(false)
        val workspace = ((body(get(owner, "/workspaces"))["items"] as List<*>).single() as Map<*, *>)["id"].toString()
        database.execute(
            """
            INSERT INTO credit_transactions(id,workspace_id,owner_user_id,kind,reason,balance_delta,reserved_delta)
            SELECT gen_random_uuid(),id,user_id,'grant','manual',1,0 FROM workspaces WHERE id='$workspace'
            """.trimIndent(),
        )
        database.execute("UPDATE workspace_credit_accounts SET balance=balance+1 WHERE workspace_id='$workspace'")
        val month = YearMonth.now(ZoneId.of("Asia/Seoul"))
        val base = "/admin/workspaces/$workspace"
        val endpoints =
            listOf(
                "monthly-summary?month=$month",
                "monthly-history?year=${month.year}",
                "credit-transactions?month=$month",
                "payments?month=$month",
            )
        endpoints.forEach { endpoint ->
            assertThat(get(null, "$base/$endpoint").statusCode()).isEqualTo(401)
            assertThat(get(owner, "$base/$endpoint").statusCode()).isEqualTo(403)
            val response = get(admin, "$base/$endpoint")
            assertThat(response.statusCode()).describedAs(response.body()).isEqualTo(200)
            assertThat(response.headers().firstValue("Cache-Control").orElse("")).contains("no-store")
        }
        val summary = body(get(admin, "$base/monthly-summary?month=$month"))
        assertThat(
            summary.keys.map {
                it.toString()
            },
        ).containsExactlyInAnyOrderElementsOf(ContractSpec.schemaRequired("AdminMonthlySummary"))
        val current = summary["current"] as Map<*, *>
        assertThat(
            current.keys.map {
                it.toString()
            },
        ).containsExactlyInAnyOrderElementsOf(ContractSpec.schemaRequired("AdminCurrentCredits"))
        val usage = summary["usage"] as Map<*, *>
        assertThat(
            usage.keys.map {
                it.toString()
            },
        ).containsExactlyInAnyOrderElementsOf(ContractSpec.schemaRequired("AdminMonthlyUsage"))
        assertThat(usage["known_cost_usd"]).isNull()
        database.execute(
            """
            INSERT INTO llm_calls(id,workspace_id,user_id,document_id,purpose,provider,model,input_tokens,
                output_tokens,char_count,document_char_count,estimated_cost_usd,outcome,called_at)
            SELECT gen_random_uuid(),id,user_id,gen_random_uuid(),'convert','anthropic','test',10,
                5,10,10,0.001,'completed',now() FROM workspaces WHERE id='$workspace'
            """.trimIndent(),
        )
        val costUsage = body(get(admin, "$base/monthly-summary?month=$month"))["usage"] as Map<*, *>
        assertThat(costUsage["known_cost_usd"]).isInstanceOf(String::class.java)
        val transactions = body(get(admin, "$base/credit-transactions?month=$month"))["items"] as List<*>
        assertThat(transactions).isNotEmpty()
        assertThat((transactions.first() as Map<*, *>).keys.map { it.toString() })
            .containsExactlyInAnyOrderElementsOf(ContractSpec.schemaRequired("AdminCreditLedgerItem"))
        val history = body(get(admin, "$base/monthly-history?year=${month.year}"))["items"] as List<*>
        assertThat(history).hasSize(month.monthValue)
        val listing = body(get(admin, "/admin/workspaces?month=$month"))
        assertThat(listing["timezone"]).isEqualTo("Asia/Seoul")
        assertThat(listing["current_month"]).isEqualTo(month.toString())
        val selected = ((listing["items"] as List<*>).first() as Map<*, *>)["selected_month"] as Map<*, *>
        assertThat(selected["month"]).isEqualTo(month.toString())
        assertThat(get(admin, "$base/monthly-summary?month=${month.plusMonths(1)}").statusCode()).isEqualTo(422)
        assertThat(get(admin, "$base/monthly-summary?month=bad").statusCode()).isEqualTo(422)
        assertThat(get(admin, "$base/credit-transactions?size=101").statusCode()).isEqualTo(422)
        assertThat(get(admin, "$base/credit-transactions?kind=unknown").statusCode()).isEqualTo(422)
        assertThat(get(admin, "/admin/workspaces/${UUID.randomUUID()}/monthly-summary").statusCode()).isEqualTo(404)
    }

    @Test
    fun `operations APIs reject non administrators and return safe paged metadata`() {
        val admin = account(true)
        val owner = account(false)
        val workspace = ((body(get(owner, "/workspaces"))["items"] as List<*>).single() as Map<*, *>)["id"].toString()
        val endpoints =
            mapOf(
                "/admin/operations" to "AdminOperationsResponse",
                "/admin/notifications" to "AdminNotificationsResponse",
                "/admin/errors/events" to "AdminErrorEventsResponse",
            )
        endpoints.forEach { (path, schema) ->
            assertThat(get(null, path).statusCode()).isEqualTo(401)
            assertThat(get(owner, path).statusCode()).isEqualTo(403)
            val response = get(admin, path)
            assertThat(response.statusCode()).describedAs(response.body()).isEqualTo(200)
            assertThat(response.headers().firstValue("Cache-Control").orElse("")).contains("no-store")
            assertThat(body(response).keys.map { it.toString() }).containsAll(ContractSpec.schemaRequired(schema))
            assertThat(get(admin, "$path?size=101").statusCode()).isEqualTo(422)
        }
        val operation = UUID.randomUUID()
        val requestPath = "/admin/workspaces/$workspace/billing/requests/$operation"
        assertThat(get(owner, requestPath).statusCode()).isEqualTo(403)
        assertThat(get(admin, requestPath).statusCode()).isEqualTo(404)
        val payload =
            json.writeValueAsString(
                mapOf(
                    "operation_id" to operation,
                    "expected_revision" to 0,
                    "reason" to "확인",
                    "resolution" to "not_delivered",
                ),
            )
        listOf("resolve", "retry").forEach { action ->
            assertThat(send("/admin/notifications/1/$action", null, payload).statusCode()).isEqualTo(401)
            assertThat(send("/admin/notifications/1/$action", owner, payload).statusCode()).isEqualTo(403)
        }
        val billing = get(admin, "/admin/workspaces/$workspace/billing")
        assertThat(billing.statusCode()).describedAs(billing.body()).isEqualTo(200)
        assertThat(body(billing).keys.map { it.toString() }).contains("revision", "allowed_actions", "audit")
        assertThat(billing.body()).doesNotContain("payload_encrypted", "billing_key", "provider_response")
    }

    @Test
    fun `admin metrics enforce permissions and validate monthly period and pagination`() {
        val admin = account(true)
        val owner = account(false)
        val path = "/admin/metrics?month=2024-01"

        assertThat(get(null, path).statusCode()).isEqualTo(401)
        assertThat(get(owner, path).statusCode()).isEqualTo(403)
        assertThat(get(admin, "/admin/metrics").statusCode()).isEqualTo(422)
        assertThat(get(admin, "/admin/metrics?month=0001-02").statusCode()).isEqualTo(422)
        assertThat(get(admin, "/admin/metrics?month=9999-12").statusCode()).isEqualTo(422)
        assertThat(get(admin, "$path&page=0").statusCode()).isEqualTo(422)
        assertThat(get(admin, "$path&size=101").statusCode()).isEqualTo(422)
        listOf("", "%20", "1-1-1-1-1", "invalid").forEach { invalid ->
            val response = get(admin, "$path&workspace_id=$invalid")
            assertThat(response.statusCode()).isEqualTo(422)
            val error = (body(response)["detail"] as List<*>).single() as Map<*, *>
            assertThat(error["loc"]).isEqualTo(listOf("query", "workspace_id"))
        }
        assertThat(get(admin, "$path&workspace_id=${UUID.randomUUID()}").statusCode()).isEqualTo(404)
        assertThat(get(admin, "/admin/operations?severity=3").statusCode()).isEqualTo(422)

        val response = get(admin, "$path&page=100000&size=1")
        assertThat(response.statusCode()).describedAs(response.body()).isEqualTo(200)
        assertThat(response.headers().firstValue("Cache-Control").orElse("")).contains("no-store")
        val payload = body(response)
        assertThat(payload.keys.map { it.toString() })
            .containsExactlyInAnyOrderElementsOf(ContractSpec.schemaRequired("AdminMetricsResponse"))
        assertThat(payload["timezone"]).isEqualTo("Asia/Seoul")
        assertThat(payload["workspace_id"]).isNull()
        assertThat(payload["items"] as List<*>).isEmpty()
        assertThat((payload["total"] as Number).toLong()).isPositive()
    }

    @Test
    fun `admin metrics count confirmed month events and distinct documents without multiplying ledger rows`() {
        val admin = account(true)
        val owner = account(false)
        val workspace =
            ((body(get(owner, "/workspaces"))["items"] as List<*>).single() as Map<*, *>)["id"].toString()
        addMetricsFixture(workspace)
        val path = "/admin/metrics?month=2024-01"
        val response = get(admin, "$path&workspace_id=$workspace&size=1")
        assertThat(response.statusCode()).describedAs(response.body()).isEqualTo(200)
        val metrics = body(response)
        assertThat(metrics["workspace_id"]).isEqualTo(workspace)
        assertThat((metrics["total"] as Number).toLong()).isEqualTo(1)
        assertThat(metrics["unknown_date_paid_krw"]).isEqualTo(290000)
        assertThat(metrics["unknown_date_refund_krw"]).isEqualTo(0)
        assertThat(metrics["test_unknown_date_paid_krw"]).isEqualTo(0)
        assertThat(metrics["test_unknown_date_refund_krw"]).isEqualTo(0)
        assertThat(metrics["unknown_environment_unknown_date_paid_krw"]).isEqualTo(70)
        assertThat(metrics["unknown_environment_unknown_date_refund_krw"]).isEqualTo(0)
        val months = (metrics["months"] as List<*>).map { it as Map<*, *> }
        assertThat(months.map { it["month"] }).containsExactly("2024-01", "2023-12", "2023-11")
        val january = months.first()
        assertThat(january.keys.map { it.toString() })
            .containsExactlyInAnyOrderElementsOf(ContractSpec.schemaRequired("AdminMetricMonth"))
        assertThat(january["paid_krw"]).isEqualTo(0)
        assertThat(january["refunded_krw"]).isEqualTo(99000)
        assertThat(january["test_paid_krw"]).isEqualTo(190000)
        assertThat(january["test_refunded_krw"]).isEqualTo(1000)
        assertThat(january["unknown_environment_paid_krw"]).isEqualTo(80)
        assertThat(january["unknown_environment_refunded_krw"]).isEqualTo(90)
        assertThat(january["consumed"].toString().toBigDecimal()).isEqualByComparingTo("2.5")
        assertThat(january["documents"]).isEqualTo(1)
        assertThat(january["known_cost_usd"]).isInstanceOf(String::class.java)
        assertThat(january["known_cost_usd"].toString().toBigDecimal()).isEqualByComparingTo("0.01")
        assertThat(january["unknown_cost_calls"]).isEqualTo(1)
        assertThat(months[1]["paid_krw"]).isEqualTo(99000)
        assertThat(months[2]["known_cost_usd"]).isNull()
        val item = (metrics["items"] as List<*>).single() as Map<*, *>
        assertThat(item.keys.map { it.toString() })
            .containsExactlyInAnyOrderElementsOf(ContractSpec.schemaRequired("AdminWorkspaceMetric"))
        assertThat(item["workspace_id"]).isEqualTo(workspace)
        assertThat(item["documents"]).isEqualTo(january["documents"])
        val allJanuary = (body(get(admin, path))["months"] as List<*>).first() as Map<*, *>
        assertThat(allJanuary["consumed"].toString().toBigDecimal()).isEqualByComparingTo("5.5")
    }

    @Test
    fun `metrics cutoff excludes future events from both monthly totals and workspace rows`() {
        val owner = account(false)
        val workspace =
            ((body(get(owner, "/workspaces"))["items"] as List<*>).single() as Map<*, *>)["id"].toString()
        val zone = ZoneId.of("Asia/Seoul")
        val asOf = Instant.parse("2022-02-01T15:00:00Z")
        val future = asOf.plusSeconds(1)
        database.execute(
            """
            INSERT INTO subscription_payment_events(payment_id,workspace_id,kind,amount_krw,is_test,occurred_at,operation_key)
            VALUES(gen_random_uuid(),'$workspace','refund',90000,false,'$future',gen_random_uuid()::text);
            INSERT INTO credit_transactions(id,workspace_id,owner_user_id,kind,reason,balance_delta,reserved_delta,created_at)
            SELECT gen_random_uuid(),id,user_id,'consume','manual',-50,0,'$future' FROM workspaces WHERE id='$workspace';
            INSERT INTO llm_calls(id,workspace_id,user_id,document_id,purpose,provider,model,input_tokens,
                output_tokens,char_count,document_char_count,estimated_cost_usd,outcome,called_at)
            SELECT gen_random_uuid(),id,user_id,gen_random_uuid(),'convert','fake','test',10,5,10,10,1,'completed','$future'
            FROM workspaces WHERE id='$workspace';
            """.trimIndent(),
        )
        val service = AdminMetricsService(metricsRepository, zone, Clock.fixed(asOf, zone))
        val metrics = service.report("2022-02", UUID.fromString(workspace), 1, 20)
        val selected = metrics.snapshot.months.first()
        val item = metrics.snapshot.items.single()
        assertThat(metrics.asOf).isEqualTo(asOf)
        assertThat(selected.amounts.unknownEnvironmentRefundedKrw).isZero()
        assertThat(selected.usage.consumed).isZero()
        assertThat(selected.usage.documents).isZero()
        assertThat(selected.usage.knownCostUsd).isNull()
        assertThat(item.usage).isEqualTo(selected.usage)
    }

    private fun addMetricsFixture(workspace: String) {
        val document = UUID.randomUUID()
        database.execute(
            """
            INSERT INTO subscription_payments(workspace_id,id,plan_id,amount,status,provider,created_at,simulated_failure)
            VALUES ('$workspace','00000000-0000-0000-0000-000000000001','start',99000,'failed','toss_live',now(),false),
                   ('$workspace','00000000-0000-0000-0000-000000000002','basic',190000,'failed','toss_test',now(),false),
                   ('$workspace','00000000-0000-0000-0000-000000000003','basic',290000,'failed','legacy',now(),false);
            INSERT INTO subscription_payment_events(payment_id,workspace_id,kind,amount_krw,is_test,occurred_at,operation_key)
            SELECT ('00000000-0000-0000-0000-00000000000'||payment)::uuid,'$workspace',kind,amount,
                   is_test,occurred_at::timestamptz,gen_random_uuid()::text
            FROM (VALUES
                (1,'payment',99000,false,'2023-12-31 14:59:59+00'),
                (1,'refund',99000,false,'2023-12-31 15:00:00+00'),
                (2,'payment',190000,true,'2024-01-10 00:00:00+00'),
                (2,'refund',1000,true,'2024-01-12 00:00:00+00'),
                (1,'payment',290000,false,NULL),
                (3,'payment',70,false,NULL),
                (4,'payment',80,false,'2024-01-10 00:00:00+00'),
                (2,'refund',90,false,'2024-01-12 00:00:00+00')
            ) AS sample(payment,kind,amount,is_test,occurred_at);
            INSERT INTO credit_transactions(id,workspace_id,owner_user_id,kind,reason,balance_delta,reserved_delta,created_at)
            SELECT gen_random_uuid(),sample.workspace_id,w.user_id,sample.kind,'manual',sample.delta,0,'2024-01-10 00:00:00+00'
            FROM workspaces w CROSS JOIN (VALUES
                ('$workspace'::uuid,'consume',-2.5),
                ('$workspace'::uuid,'grant',20),
                (NULL::uuid,'consume',-3)
            ) AS sample(workspace_id,kind,delta) WHERE w.id='$workspace';
            INSERT INTO llm_calls(id,workspace_id,user_id,document_id,purpose,provider,model,input_tokens,
                output_tokens,char_count,document_char_count,estimated_cost_usd,outcome,called_at)
            SELECT gen_random_uuid(),w.id,w.user_id,'$document',sample.purpose,'fake','test',10,
                5,10,10,sample.cost,'completed','2024-01-10 00:00:00+00'
            FROM workspaces w CROSS JOIN (VALUES ('convert',0.01),('repair',NULL)) AS sample(purpose,cost)
            WHERE w.id='$workspace';
            """.trimIndent(),
        )
    }

    @Test
    fun `admin notification resolution deserializes and preserves UUID replay and numeric identity`() {
        val admin = account(true)
        val workspace = ((body(get(admin, "/workspaces"))["items"] as List<*>).single() as Map<*, *>)["id"].toString()
        val key = "reach-${UUID.randomUUID()}"
        database.execute(
            """
            INSERT INTO billing_notifications(workspace_id,event_key,event_type,state,environment)
            VALUES ('$workspace','$key','charge_failed','manual_review','toss_test')
            """.trimIndent(),
        )
        val id =
            database
                .queryFirstColumn(
                    "SELECT id FROM billing_notifications WHERE event_key='$key'",
                ).single()
                .toLong()
        val request =
            mapOf(
                "operation_id" to UUID.randomUUID(),
                "expected_revision" to 0,
                "reason" to "미전달 확인",
                "resolution" to "not_delivered",
            )
        val payload = json.writeValueAsString(request)
        val response = send("/admin/notifications/$id/resolve", admin, payload)
        assertThat(response.statusCode()).describedAs(response.body()).isEqualTo(200)
        val notification = body(response)
        assertThat(
            notification.keys.map { it.toString() },
        ).containsAll(ContractSpec.schemaRequired("AdminNotification"))
        assertThat(notification["id"]).isInstanceOf(Number::class.java)
        assertThat(notification["resolution"]).isEqualTo("not_delivered")
        assertThat((notification["revision"] as Number).toLong()).isEqualTo(1)
        val replay = send("/admin/notifications/$id/resolve", admin, payload)
        assertThat(replay.statusCode()).describedAs(replay.body()).isEqualTo(200)
        assertThat(body(replay)["revision"]).isEqualTo(notification["revision"])
        val listed = body(get(admin, "/admin/notifications?id=$id"))["items"] as List<*>
        assertThat(listed).hasSize(1)
        assertThat(((listed.single() as Map<*, *>)["id"] as Number).toLong()).isEqualTo(id)
        val changed = json.writeValueAsString(request + ("reason" to "다른 내용"))
        assertThat(send("/admin/notifications/$id/resolve", admin, changed).statusCode()).isEqualTo(409)
        val retry =
            json.writeValueAsString(
                mapOf(
                    "operation_id" to UUID.randomUUID(),
                    "expected_revision" to 1,
                    "reason" to "재발송",
                ),
            )
        // This API fixture uses the disabled stub worker; the known test environment must not be mixed.
        assertThat(send("/admin/notifications/$id/retry", admin, retry).statusCode()).isEqualTo(409)
    }

    @Test
    fun `a billing change during projection cannot attach its newer revision to earlier rows`() {
        val workspace = UUID.randomUUID()
        val service = org.mockito.Mockito.mock(kr.easydoc.application.admin.AdminBillingService::class.java)
        val query = org.mockito.Mockito.mock(kr.easydoc.application.admin.AdminOperationsQuery::class.java)
        var revision = 1L
        org.mockito.Mockito
            .`when`(query.billingState(workspace))
            .thenAnswer { mapOf("revision" to revision) }
        org.mockito.Mockito.`when`(service.orders(workspace)).thenAnswer {
            revision = 2L // A worker commits while the multi-query projection is being assembled.
            emptyList<kr.easydoc.application.admin.AdminBillingOrder>()
        }
        org.mockito.Mockito
            .`when`(service.operations(workspace))
            .thenReturn(emptyList())
        org.mockito.Mockito
            .`when`(service.actions(workspace))
            .thenReturn(emptyList())
        val response =
            kr.easydoc.api.admin
                .AdminBillingController(service, query)
                .read(workspace)
        assertThat(revision).isEqualTo(2L)
        assertThat(response["revision"]).isEqualTo(1L)
    }

    private fun account(admin: Boolean): String {
        val email = "monthly-${UUID.randomUUID()}@example.test"
        val payload = json.writeValueAsString(mapOf("email" to email, "password" to "correct horse battery"))
        send("/auth/signup", null, payload)
        database.execute("UPDATE users SET email_verified_at=now(),is_admin=$admin WHERE email='$email'")
        return body(send("/auth/login", null, payload))["access_token"].toString()
    }

    private fun get(
        token: String?,
        path: String,
    ): HttpResponse<String> = send(path, token, null)

    private fun body(response: HttpResponse<String>): Map<*, *> = json.readValue(response.body(), Map::class.java)

    private fun send(
        path: String,
        token: String?,
        payload: String?,
    ): HttpResponse<String> {
        val builder =
            HttpRequest
                .newBuilder(
                    URI.create("http://localhost:$port$path"),
                ).header("Content-Type", "application/json")
        token?.let { builder.header("Authorization", "Bearer $it") }
        if (payload == null) builder.GET() else builder.POST(HttpRequest.BodyPublishers.ofString(payload))
        return HttpClient.newHttpClient().send(builder.build(), HttpResponse.BodyHandlers.ofString())
    }

    companion object {
        private val database by lazy { PostgresTestSupport.createEmptyDatabase("admin_monthly_reach") }

        @JvmStatic
        @DynamicPropertySource
        fun datasourceProperties(registry: DynamicPropertyRegistry) {
            registry.add("spring.datasource.url") { database.jdbcUrl }
            registry.add("spring.datasource.username") { database.username }
            registry.add("spring.datasource.password") { database.password }
        }
    }
}
