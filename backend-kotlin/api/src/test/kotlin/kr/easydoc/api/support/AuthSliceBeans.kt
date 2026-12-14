package kr.easydoc.api.support

import kr.easydoc.api.illustration.IllustrationAccessGuard
import kr.easydoc.application.accesslog.PersonalDataAccessLogEntry
import kr.easydoc.application.accesslog.PersonalDataAccessLogWriter
import kr.easydoc.application.accesslog.RecordPersonalDataAccess
import kr.easydoc.application.account.AccountDeletionRepository
import kr.easydoc.application.account.DeleteAccountService
import kr.easydoc.application.account.LockedAccount
import kr.easydoc.application.admin.AdminAccessRepository
import kr.easydoc.application.admin.AdminConversionQueryRepository
import kr.easydoc.application.admin.AdminConversionRow
import kr.easydoc.application.admin.AdminCreditAdjustmentService
import kr.easydoc.application.admin.AdminCreditBalance
import kr.easydoc.application.admin.AdminErrorRow
import kr.easydoc.application.admin.AdminFailureCount
import kr.easydoc.application.admin.AdminGrantService
import kr.easydoc.application.admin.AdminGuard
import kr.easydoc.application.admin.AdminMonthUsage
import kr.easydoc.application.admin.AdminProviderFailureCount
import kr.easydoc.application.admin.AdminQueryService
import kr.easydoc.application.admin.AdminWorkspaceQueryRepository
import kr.easydoc.application.admin.AdminWorkspaceRow
import kr.easydoc.application.admin.AdminWorkspaceSearchResult
import kr.easydoc.application.admin.Announcement
import kr.easydoc.application.admin.AnnouncementRepository
import kr.easydoc.application.admin.AnnouncementService
import kr.easydoc.application.auth.AccessTokens
import kr.easydoc.application.auth.AuthService
import kr.easydoc.application.auth.ConsumedOAuthState
import kr.easydoc.application.auth.EmailVerificationService
import kr.easydoc.application.auth.IssuedAccessToken
import kr.easydoc.application.auth.OAuthChallenge
import kr.easydoc.application.auth.OAuthStateStore
import kr.easydoc.application.auth.PasswordHasher
import kr.easydoc.application.auth.PasswordResetCodeStore
import kr.easydoc.application.auth.PasswordResetService
import kr.easydoc.application.auth.PasswordService
import kr.easydoc.application.auth.SocialIdentity
import kr.easydoc.application.auth.SocialLoginProvider
import kr.easydoc.application.auth.SocialLoginProviderId
import kr.easydoc.application.auth.SocialLoginRepositories
import kr.easydoc.application.auth.SocialLoginService
import kr.easydoc.application.auth.TransactionRunner
import kr.easydoc.application.auth.UserIdentity
import kr.easydoc.application.auth.UserIdentityRepository
import kr.easydoc.application.auth.UserRepository
import kr.easydoc.application.auth.VerificationCodeStore
import kr.easydoc.application.auth.WorkspaceDeletionState
import kr.easydoc.application.auth.WorkspaceRepository
import kr.easydoc.application.conversion.ConvertDocumentUseCase
import kr.easydoc.application.conversion.LlmCallLedger
import kr.easydoc.application.conversion.ReconvertUnitService
import kr.easydoc.application.credit.CreditAccountRepository
import kr.easydoc.application.credit.CreditAccountRow
import kr.easydoc.application.credit.CreditAccountService
import kr.easydoc.application.credit.CreditConsistencyViolation
import kr.easydoc.application.credit.CreditTransactionView
import kr.easydoc.application.credit.ReservationResult
import kr.easydoc.application.crypto.ContentCipher
import kr.easydoc.application.dictionary.DictionaryAttribution
import kr.easydoc.application.dictionary.DictionaryAttributionProvider
import kr.easydoc.application.dictionary.LookupRateLimiter
import kr.easydoc.application.dictionary.TermCandidateSource
import kr.easydoc.application.dictionary.TermLookupService
import kr.easydoc.application.document.ConversionExportService
import kr.easydoc.application.document.ConversionFeedbackService
import kr.easydoc.application.document.ConversionQueryService
import kr.easydoc.application.document.ConversionReviewService
import kr.easydoc.application.document.DefaultSegmentMapDerivation
import kr.easydoc.application.document.DocumentExporter
import kr.easydoc.application.document.DocumentService
import kr.easydoc.application.document.DocumentSourceService
import kr.easydoc.application.document.DocumentStorage
import kr.easydoc.application.document.DocumentTextExtractor
import kr.easydoc.application.document.ExportRendering
import kr.easydoc.application.document.OriginalReflection
import kr.easydoc.application.document.SegmentMapDerivation
import kr.easydoc.application.document.StoredOriginalReader
import kr.easydoc.application.document.WorkspaceLookup
import kr.easydoc.application.invoice.InvoiceRequestCreation
import kr.easydoc.application.invoice.InvoiceRequestHandling
import kr.easydoc.application.invoice.InvoiceRequestPage
import kr.easydoc.application.invoice.InvoiceRequestRepository
import kr.easydoc.application.invoice.InvoiceRequestRow
import kr.easydoc.application.invoice.InvoiceRequestService
import kr.easydoc.application.mail.MailSender
import kr.easydoc.application.notification.OperatorNotifications
import kr.easydoc.application.usage.UsageQueryService
import kr.easydoc.application.usage.UsageReadRepository
import kr.easydoc.application.usage.UsageReportRepository
import kr.easydoc.application.usage.UsageReportRow
import kr.easydoc.application.usage.UsageReportService
import kr.easydoc.application.usage.WorkspaceUsage
import kr.easydoc.application.workspace.DUPLICATE_WORKSPACE_NAME_MESSAGE
import kr.easydoc.application.workspace.WorkspaceService
import kr.easydoc.core.credit.CreditReason
import kr.easydoc.core.credit.CreditTransactionKind
import kr.easydoc.core.credit.Credits
import kr.easydoc.core.dictionary.DictionaryExample
import kr.easydoc.core.dictionary.ReplaceStrategy
import kr.easydoc.core.dictionary.RiskLevel
import kr.easydoc.core.dictionary.TermCandidate
import kr.easydoc.core.dictionary.TermMatchKind
import kr.easydoc.core.dictionary.TermQuery
import kr.easydoc.core.easyread.ExportFormat
import kr.easydoc.core.easyread.exportFileOf
import kr.easydoc.core.easyread.renderTxt
import kr.easydoc.core.exceptions.ConflictException
import kr.easydoc.core.exceptions.EmailAlreadyRegisteredException
import kr.easydoc.core.exceptions.ExternalServiceUnavailableException
import kr.easydoc.core.exceptions.InvalidCredentialsException
import kr.easydoc.core.exceptions.InvalidInputException
import kr.easydoc.core.exceptions.RateLimitedException
import kr.easydoc.core.invoice.InvoiceRequestStatus
import kr.easydoc.core.text.EditDistanceBudget
import kr.easydoc.core.user.PasswordHash
import kr.easydoc.core.user.StoredUser
import kr.easydoc.core.user.User
import kr.easydoc.core.workspace.DEFAULT_WORKSPACE_NAME
import kr.easydoc.core.workspace.Workspace
import kr.easydoc.core.workspace.WorkspaceListing
import kr.easydoc.infrastructure.dictionary.InMemorySlidingWindowLookupRateLimiter
import kr.easydoc.infrastructure.dictionary.NoTermCandidateSource
import kr.easydoc.infrastructure.document.FeedbackProperties
import kr.easydoc.infrastructure.mail.FakeMailSender
import kr.easydoc.infrastructure.mail.defaultNotificationMailFactory
import org.springframework.boot.test.context.TestConfiguration
import org.springframework.context.annotation.Bean
import java.math.BigDecimal
import java.time.Clock
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.Locale
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

/** `@WebMvcTest` 슬라이스가 쓰는 인증 배선. */
@TestConfiguration(proxyBeanMethods = false)
class AuthSliceBeans {
    @Bean
    fun adminMonthlyReportService(): kr.easydoc.application.admin.AdminMonthlyReportService =
        org.mockito.Mockito.mock(kr.easydoc.application.admin.AdminMonthlyReportService::class.java)

    @Bean
    fun adminMetricsService(): kr.easydoc.application.admin.AdminMetricsService =
        org.mockito.Mockito.mock(kr.easydoc.application.admin.AdminMetricsService::class.java)

    @Bean
    fun guideWorkflowQuery(
        analyses: kr.easydoc.application.actionguide.ActionGuideAnalysisService,
        jobs: kr.easydoc.application.actionguide.ActionGuideJobService,
        drafts: kr.easydoc.application.actionguide.GuideDraftService,
    ): kr.easydoc.application.actionguide.GuideWorkflowQuery =
        kr.easydoc.application.actionguide
            .DefaultGuideWorkflowQuery(analyses, jobs, drafts)

    @Bean
    fun guideAnalysisIntakeService(): kr.easydoc.application.actionguide.GuideAnalysisIntakeService =
        org.mockito.Mockito.mock(kr.easydoc.application.actionguide.GuideAnalysisIntakeService::class.java)

    @Bean
    fun guideAnalysisReviewService(): kr.easydoc.application.actionguide.GuideAnalysisReviewService =
        org.mockito.Mockito.mock(kr.easydoc.application.actionguide.GuideAnalysisReviewService::class.java)

    @Bean
    fun guideDraftService(): kr.easydoc.application.actionguide.GuideDraftService =
        org.mockito.Mockito.mock(kr.easydoc.application.actionguide.GuideDraftService::class.java)

    @Bean
    fun guideDraftApplyService(): kr.easydoc.application.actionguide.GuideDraftApplyService =
        org.mockito.Mockito.mock(kr.easydoc.application.actionguide.GuideDraftApplyService::class.java)

    @Bean
    fun actionGuideJobService(): kr.easydoc.application.actionguide.ActionGuideJobService =
        org.mockito.Mockito.mock(kr.easydoc.application.actionguide.ActionGuideJobService::class.java)

    @Bean
    fun actionGuideContentService(): kr.easydoc.application.actionguide.ActionGuideContentService =
        org.mockito.Mockito.mock(kr.easydoc.application.actionguide.ActionGuideContentService::class.java)

    @Bean
    fun actionGuideAnalysisService(): kr.easydoc.application.actionguide.ActionGuideAnalysisService =
        org.mockito.Mockito.mock(kr.easydoc.application.actionguide.ActionGuideAnalysisService::class.java)

    @Bean
    fun reviewSupportService(): kr.easydoc.application.document.ReviewSupportService =
        org.mockito.Mockito.mock(kr.easydoc.application.document.ReviewSupportService::class.java)

    @Bean
    fun reviewHistoryService(): kr.easydoc.application.document.ReviewHistoryService =
        org.mockito.Mockito.mock(kr.easydoc.application.document.ReviewHistoryService::class.java)

    @Bean
    fun explanationsService(): kr.easydoc.application.document.ExplanationsService =
        org.mockito.Mockito.mock(kr.easydoc.application.document.ExplanationsService::class.java)

    @Bean
    fun illustrationsService(): kr.easydoc.application.illustration.IllustrationsService =
        org.mockito.Mockito.mock(kr.easydoc.application.illustration.IllustrationsService::class.java)

    @Bean
    fun illustrationAccessGuard(): IllustrationAccessGuard =
        org.mockito.Mockito.mock(
            IllustrationAccessGuard::class.java,
            org.mockito.stubbing.Answer { invocation ->
                if (invocation.method.name == "allows") {
                    true
                } else {
                    org.mockito.Answers.RETURNS_DEFAULTS
                        .answer(invocation)
                }
            },
        )

    @Bean
    fun illustrationPlacementService(): kr.easydoc.application.illustration.IllustrationPlacementService =
        org.mockito.Mockito.mock(kr.easydoc.application.illustration.IllustrationPlacementService::class.java)

    @Bean
    fun illustrationSuggestionJobService():
        kr.easydoc.application.illustration.suggestion.IllustrationSuggestionJobService =
        org.mockito.Mockito.mock(
            kr.easydoc.application.illustration.suggestion.IllustrationSuggestionJobService::class.java,
        )

    @Bean
    fun illustrationSuggestionResultService():
        kr.easydoc.application.illustration.suggestion.IllustrationSuggestionResultService =
        org.mockito.Mockito.mock(
            kr.easydoc.application.illustration.suggestion.IllustrationSuggestionResultService::class.java,
        )

    @Bean
    fun illustrationGenerationJobService():
        kr.easydoc.application.illustration.generation.IllustrationGenerationJobService =
        org.mockito.Mockito.mock(
            kr.easydoc.application.illustration.generation.IllustrationGenerationJobService::class.java,
        )

    @Bean
    fun generatedIllustrationAssetService():
        kr.easydoc.application.illustration.generation.GeneratedIllustrationAssetService =
        org.mockito.Mockito.mock(
            kr.easydoc.application.illustration.generation.GeneratedIllustrationAssetService::class.java,
        )

    @Bean
    fun phoneVerificationService(): kr.easydoc.application.auth.PhoneVerificationService =
        org.mockito.Mockito.mock(kr.easydoc.application.auth.PhoneVerificationService::class.java)

    @Bean
    fun tossBillingService(): kr.easydoc.application.subscription.TossBillingService =
        org.mockito.Mockito.mock(kr.easydoc.application.subscription.TossBillingService::class.java)

    @Bean
    fun tossBillingCallbackService(): kr.easydoc.application.subscription.TossBillingCallbackService =
        org.mockito.Mockito.mock(kr.easydoc.application.subscription.TossBillingCallbackService::class.java)

    @Bean
    fun retainedTransactionAdminService(): kr.easydoc.application.retention.RetainedTransactionAdminService =
        org.mockito.Mockito.mock(kr.easydoc.application.retention.RetainedTransactionAdminService::class.java)

    @Bean
    fun adminBillingService(): kr.easydoc.application.admin.AdminBillingService =
        org.mockito.Mockito.mock(kr.easydoc.application.admin.AdminBillingService::class.java)

    @Bean
    fun subscriptionService(): kr.easydoc.application.subscription.SubscriptionService =
        org.mockito.Mockito.mock(kr.easydoc.application.subscription.SubscriptionService::class.java)

    @Bean
    fun adminOperationsQuery(): kr.easydoc.application.admin.AdminOperationsQuery =
        org.mockito.Mockito.mock(kr.easydoc.application.admin.AdminOperationsQuery::class.java)

    @Bean
    fun adminFeedbackQuery(): kr.easydoc.application.admin.AdminFeedbackQuery =
        object : kr.easydoc.application.admin.AdminFeedbackQuery {
            override fun list(
                page: Int,
                size: Int,
            ): kr.easydoc.application.admin.AdminFeedbackPage =
                kr.easydoc.application.admin
                    .AdminFeedbackPage(emptyList(), 0)
        }

    @Bean
    fun inMemoryUsers(): InMemoryUserRepository = InMemoryUserRepository()

    @Bean
    fun inMemoryWorkspaces(): InMemoryWorkspaceRepository = InMemoryWorkspaceRepository()

    @Bean
    fun stubPasswordHasher(): StubPasswordHasher = StubPasswordHasher()

    @Bean
    fun stubAccessTokens(): StubAccessTokens = StubAccessTokens()

    @Bean
    fun directTransactionRunner(): TransactionRunner =
        object : TransactionRunner {
            override fun <T> inTransaction(block: () -> T): T = block()
        }

    @Bean
    fun operatorNotifications(): OperatorNotifications = OperatorNotifications { }

    /** 조립 지점의 매개변수 수는 협력자의 수다 — 제품 조립(`AuthConfiguration`)과 같은 근거로 억제한다. */
    @Suppress("LongParameterList")
    @Bean
    fun authService(
        users: InMemoryUserRepository,
        workspaces: InMemoryWorkspaceRepository,
        hasher: StubPasswordHasher,
        tokens: StubAccessTokens,
        transaction: TransactionRunner,
        emailVerification: EmailVerificationService,
        credits: CreditAccountService,
        operatorNotifications: OperatorNotifications,
    ): AuthService =
        AuthService(users, workspaces, hasher, tokens, transaction, emailVerification, credits, operatorNotifications)

    @Bean
    fun fakeMailSender(): FakeMailSender = FakeMailSender()

    @Bean
    fun inMemoryVerificationCodes(): InMemoryVerificationCodeStore = InMemoryVerificationCodeStore()

    /** 유스케이스도 실물이다 — 제품 조립(`AuthConfiguration.emailVerificationService`)과 같은 모양이다. */
    @Bean
    fun emailVerificationService(
        users: InMemoryUserRepository,
        codes: InMemoryVerificationCodeStore,
        mail: FakeMailSender,
        transaction: TransactionRunner,
    ): EmailVerificationService =
        EmailVerificationService(
            users = users,
            codes = codes,
            mail = mail,
            transaction = transaction,
            codeTtl = Duration.ofMinutes(10),
            resendCooldown = Duration.ofSeconds(60),
            maxAttempts = 5,
            mailFactory = defaultNotificationMailFactory(),
        )

    /** `POST /auth/password` 슬라이스 배선 — 제품 조립(`AuthConfiguration.passwordService`)과 같은 모양이다. */
    @Bean
    fun passwordService(
        users: InMemoryUserRepository,
        hasher: StubPasswordHasher,
        mail: FakeMailSender,
        transaction: TransactionRunner,
    ): PasswordService = PasswordService(users, hasher, mail, transaction, defaultNotificationMailFactory())

    @Bean
    fun inMemoryPasswordResetCodes(): InMemoryPasswordResetCodeStore = InMemoryPasswordResetCodeStore()

    /**
     * `POST /auth/password-reset/{request,confirm}` 슬라이스 배선 — 제품 조립
     * (`AuthConfiguration.passwordResetService`)과 같은 모양이다.
     */
    @Suppress("LongParameterList")
    @Bean
    fun passwordResetService(
        users: InMemoryUserRepository,
        codes: InMemoryPasswordResetCodeStore,
        mail: FakeMailSender,
        hasher: StubPasswordHasher,
        tokens: StubAccessTokens,
        transaction: TransactionRunner,
    ): PasswordResetService =
        PasswordResetService(
            users = users,
            codes = codes,
            mail = mail,
            passwords = hasher,
            accessTokens = tokens,
            transaction = transaction,
            codeTtl = Duration.ofMinutes(10),
            resendCooldown = Duration.ofSeconds(60),
            maxAttempts = 5,
            mailFactory = defaultNotificationMailFactory(),
        )

    /** `POST /auth/me/deletion`(2.27.0) 슬라이스 배선. */
    @Bean
    fun inMemoryAccountDeletion(users: InMemoryUserRepository): InMemoryAccountDeletionRepository =
        InMemoryAccountDeletionRepository(users)

    @Bean
    fun deleteAccountService(
        accounts: InMemoryAccountDeletionRepository,
        hasher: StubPasswordHasher,
        transaction: TransactionRunner,
        mail: FakeMailSender,
        operatorNotifications: OperatorNotifications,
    ): DeleteAccountService =
        DeleteAccountService(
            accounts = accounts,
            passwords = hasher,
            transaction = transaction,
            mail = mail,
            operatorEmail = "",
            operatorNotifications = operatorNotifications,
            clock = Clock.systemUTC(),
        )

    @Bean
    fun inMemoryUserIdentities(): InMemoryUserIdentityRepository = InMemoryUserIdentityRepository()

    @Bean
    fun inMemoryOAuthStates(): InMemoryOAuthStateStore = InMemoryOAuthStateStore()

    @Bean
    fun fakeGoogleProvider(): FakeGoogleSocialLoginProvider = FakeGoogleSocialLoginProvider()

    /** 카카오 대역 — backlog §1.4, 계약 2.13.0. [FakeGoogleSocialLoginProvider] 와 같은 방식. */
    @Bean
    fun fakeKakaoProvider(): FakeKakaoSocialLoginProvider = FakeKakaoSocialLoginProvider()

    /** 네이버 대역 — backlog §1.4, 계약 2.15.0. [FakeKakaoSocialLoginProvider] 와 같은 방식. */
    @Bean
    fun fakeNaverProvider(): FakeNaverSocialLoginProvider = FakeNaverSocialLoginProvider()

    /** `SocialLoginService` 생성자 매개변수 상한을 지키려고 저장소 셋을 묶는다(그 클래스 KDoc). */
    @Bean
    fun socialLoginRepositories(
        users: InMemoryUserRepository,
        identities: InMemoryUserIdentityRepository,
        workspaces: InMemoryWorkspaceRepository,
    ): SocialLoginRepositories = SocialLoginRepositories(users, identities, workspaces)

    /**
     * `SocialLoginService` 는 실물이다 — 계약이 정한 판정 순서(state → 신원 → 이메일 규칙)를
     * 슬라이스가 실제로 밟아야 한다. google·kakao·naver 셋을 등록한다(제품 조립과 같은
     * 모양, 네이버는 계약 2.15.0).
     */
    @Suppress("LongParameterList")
    @Bean
    fun socialLoginService(
        google: FakeGoogleSocialLoginProvider,
        kakao: FakeKakaoSocialLoginProvider,
        naver: FakeNaverSocialLoginProvider,
        states: InMemoryOAuthStateStore,
        repositories: SocialLoginRepositories,
        tokens: StubAccessTokens,
        transaction: TransactionRunner,
        emailVerification: EmailVerificationService,
        credits: CreditAccountService,
        operatorNotifications: OperatorNotifications,
    ): SocialLoginService =
        SocialLoginService(
            providers =
                mapOf(
                    SocialLoginProviderId.GOOGLE to google,
                    SocialLoginProviderId.KAKAO to kakao,
                    SocialLoginProviderId.NAVER to naver,
                ),
            states = states,
            repositories = repositories,
            accessTokens = tokens,
            transaction = transaction,
            stateTtl = java.time.Duration.ofMinutes(10),
            emailVerification = emailVerification,
            credits = credits,
            operatorNotifications = operatorNotifications,
        )

    /**
     * `@WebMvcTest` 는 컨트롤러를 전부 슬라이스에 넣는다. `WorkspaceController` 가
     * 생긴 순간부터 이 빈이 없으면 `/auth` 만 겨누는 테스트도 컨텍스트 조립에서 멈춘다.
     */
    @Bean
    fun workspaceService(
        workspaces: InMemoryWorkspaceRepository,
        transaction: TransactionRunner,
        credits: CreditAccountService,
    ): WorkspaceService = WorkspaceService(workspaces, transaction, credits)

    /**
     * 크레딧 계정(C1) — `CreditController`도 `@WebMvcTest` 슬라이스에 전부 들어가므로
     * 위 `workspaceService`와 같은 이유로 필요하다. `enforced = false` 가 기본값과 같은
     * 이유는 이 대역을 주입받는 기존 업로드 슬라이스(`DocumentContractTest` 등)가 잔액을
     * 미리 채우지 않기 때문이다 — 집행이 꺼져 있으면 예약이 항상 성공한다.
     */
    @Bean
    fun inMemoryCreditAccounts(): InMemoryCreditAccountRepository = InMemoryCreditAccountRepository()

    @Bean
    fun creditAccountService(repository: InMemoryCreditAccountRepository): CreditAccountService =
        CreditAccountService(repository, enforced = false)

    /**
     * 사용량 집계(2.20.0, U2)도 `WorkspaceController`가 물고 있어 `@WebMvcTest`가 컨트롤러를
     * 전부 슬라이스에 넣는 대상이다 — 위 `workspaceService`와 같은 이유. 기간 경계 계산은
     * `UsageQueryServiceTest`(순수 단위)·`JdbcUsageReadRepositoryTest`(실 DB)가 이미 재므로,
     * 이 슬라이스는 HTTP 배선(상태 코드·바디 모양·404)만 잰다 — 그래서 대역은 기간을 보지
     * 않고 소유자·워크스페이스만 맞으면 심어 둔 값을 그대로 돌려준다.
     */
    @Bean
    fun inMemoryUsage(): FakeUsageReadRepository = FakeUsageReadRepository()

    @Bean
    fun usageQueryService(usage: FakeUsageReadRepository): UsageQueryService =
        UsageQueryService(usage, ZoneId.of("Asia/Seoul"), Clock.systemUTC())

    /**
     * 세금계산서 요청 기록(2.24.0)도 `InvoiceRequestController`가 `@WebMvcTest` 슬라이스에
     * 전부 들어가므로 위 `workspaceService`와 같은 이유로 필요하다. 운영자 주소는 빈 문자열
     * 이다 — 이 슬라이스는 메일 발송 성공/실패를 재지 않는다(실물 발송·경고 로그는
     * `InvoiceRequestReachTest`가 실 DB로 잰다).
     */
    @Bean
    fun inMemoryInvoiceRequests(): InMemoryInvoiceRequestRepository = InMemoryInvoiceRequestRepository()

    @Bean
    fun invoiceRequestService(
        repository: InMemoryInvoiceRequestRepository,
        mail: FakeMailSender,
    ): InvoiceRequestService =
        InvoiceRequestService(repository = repository, mail = mail, operatorEmail = "", clock = Clock.systemUTC())

    /**
     * 어드민 최소(A1, 2.25.0) 배선 — `AdminAccessInterceptor`가 `@WebMvcTest` 슬라이스에도
     * 걸리므로(그 애너테이션은 `HandlerInterceptor` 빈을 전부 슬라이스에 넣는다) 이 빈이
     * 없으면 `/admin/…`을 겨누지 않는 테스트도 컨텍스트 조립에서 멈춘다 —
     * `workspaceService`와 같은 이유.
     */
    @Bean
    fun inMemoryAdminAccess(): InMemoryAdminAccessRepository = InMemoryAdminAccessRepository()

    @Bean
    fun adminGuard(repository: InMemoryAdminAccessRepository): AdminGuard = AdminGuard(repository)

    /**
     * 접속기록(계획 `docs/plans/2026-09-11-access-log-retention.md`) 배선 — `AdminAccessInterceptor`
     * 가 이제 [RecordPersonalDataAccess]도 받으므로 `inMemoryAdminAccess`와 같은 이유로
     * 이 빈이 없으면 컨텍스트 조립이 멈춘다.
     */
    @Bean
    fun inMemoryPersonalDataAccessLogWriter(): InMemoryPersonalDataAccessLogWriter =
        InMemoryPersonalDataAccessLogWriter()

    @Bean
    fun recordPersonalDataAccess(writer: InMemoryPersonalDataAccessLogWriter): RecordPersonalDataAccess =
        RecordPersonalDataAccess(writer, Clock.systemUTC())

    @Bean
    fun adminGrantService(
        users: InMemoryUserRepository,
        access: InMemoryAdminAccessRepository,
    ): AdminGrantService = AdminGrantService(users, access)

    @Bean
    fun inMemoryAdminWorkspaceQuery(): InMemoryAdminWorkspaceQueryRepository = InMemoryAdminWorkspaceQueryRepository()

    @Bean
    fun inMemoryAdminConversionQuery(): InMemoryAdminConversionQueryRepository =
        InMemoryAdminConversionQueryRepository()

    /** `AdminUsageController`가 처음으로 `UsageReportService`를 HTTP에 노출한다 — 그 전에는 `usage-report` CLI 전용이었다. */
    @Bean
    fun inMemoryUsageReport(): InMemoryUsageReportRepository = InMemoryUsageReportRepository()

    @Bean
    fun usageReportService(repository: InMemoryUsageReportRepository): UsageReportService =
        UsageReportService(repository, ZoneId.of("Asia/Seoul"), Clock.systemUTC())

    @Suppress("LongParameterList")
    @Bean
    fun adminQueryService(
        workspaces: InMemoryAdminWorkspaceQueryRepository,
        creditAccounts: CreditAccountService,
        usage: UsageQueryService,
        invoiceRequests: InMemoryInvoiceRequestRepository,
        conversions: InMemoryAdminConversionQueryRepository,
        usageReport: UsageReportService,
    ): AdminQueryService =
        AdminQueryService(
            workspaces = workspaces,
            creditAccounts = creditAccounts,
            usage = usage,
            invoiceRequests = invoiceRequests,
            conversions = conversions,
            usageReport = usageReport,
            zone = ZoneId.of("Asia/Seoul"),
            clock = Clock.systemUTC(),
        )

    @Bean
    fun adminCreditAdjustmentService(
        repository: InMemoryCreditAccountRepository,
        service: CreditAccountService,
    ): AdminCreditAdjustmentService = AdminCreditAdjustmentService(repository, service)

    @Bean
    fun inMemoryAnnouncements(): InMemoryAnnouncementRepository = InMemoryAnnouncementRepository()

    @Bean
    fun announcementService(repository: InMemoryAnnouncementRepository): AnnouncementService =
        AnnouncementService(repository, Clock.systemUTC())

    @Bean
    fun inMemoryDocuments(): InMemoryDocumentRepository = InMemoryDocumentRepository()

    @Bean
    fun inMemoryConversions(
        documents: InMemoryDocumentRepository,
        originals: InMemoryDocumentOriginalRepository,
    ): InMemoryConversionRepository = InMemoryConversionRepository(documents, originals)

    @Bean
    fun recordingQueue(): RecordingConversionQueue = RecordingConversionQueue()

    @Bean
    fun inMemoryWorkspaceLookup(workspaces: InMemoryWorkspaceRepository): WorkspaceLookup =
        InMemoryWorkspaceLookup(workspaces)

    @Bean
    fun stubContentCipher(): ContentCipher = StubContentCipher()

    @Bean
    fun stubTextExtractor(): DocumentTextExtractor = StubDocumentTextExtractor()

    /**
     * 업로드가 한 트랜잭션에서 쓰는 네 저장소를 제품 조립과 같은 모양으로 묶는다
     * (`DocumentConfiguration.documentStorage`). 셋을 유스케이스에 따로 넘기면 그중
     * 하나만 다른 경계에 두는 배선이 타입으로 막히지 않는다.
     */
    @Bean
    fun documentOriginalRepository(documents: InMemoryDocumentRepository): InMemoryDocumentOriginalRepository =
        InMemoryDocumentOriginalRepository(documents)

    @Bean
    fun documentStorage(
        documents: InMemoryDocumentRepository,
        originals: InMemoryDocumentOriginalRepository,
        conversions: InMemoryConversionRepository,
        queue: RecordingConversionQueue,
    ): DocumentStorage =
        DocumentStorage(
            documents = documents,
            originals = originals,
            conversions = conversions,
            queue = queue,
        )

    /**
     * 유스케이스는 실물이다 — 계약이 정한 검사 순서를 슬라이스가 실제로 밟아야 한다.
     * 매개변수 수는 협력자의 수다 — 제품 조립(`DocumentConfiguration`)과 같은 근거로 억제한다.
     */
    @Suppress("LongParameterList")
    @Bean
    fun documentService(
        storage: DocumentStorage,
        workspaceLookup: WorkspaceLookup,
        cipher: ContentCipher,
        extractor: DocumentTextExtractor,
        transaction: TransactionRunner,
        users: InMemoryUserRepository,
        credits: CreditAccountService,
    ): DocumentService =
        DocumentService(
            storage = storage,
            workspaces = workspaceLookup,
            cipher = cipher,
            extractor = extractor,
            transaction = transaction,
            users = users,
            credits = credits,
        )

    /** 원문 조회 유스케이스도 실물이다. 협력자는 저장소 하나와 암호 하나뿐이다. */
    @Bean
    fun documentSourceService(
        documents: InMemoryDocumentRepository,
        cipher: ContentCipher,
    ): DocumentSourceService = DocumentSourceService(documents = documents, cipher = cipher)

    /**
     * `segment_map` 계산 — 조회·내보내기 슬라이스 빈이 **같은 인스턴스**를 주입받는다(계획
     * §10.2 결정 1, 제품 조립 `DocumentConfiguration.segmentMapDerivation` 과 같은 모양).
     */
    @Bean
    fun segmentMapDerivation(cipher: ContentCipher): SegmentMapDerivation = DefaultSegmentMapDerivation(cipher = cipher)

    /** 조회 유스케이스도 실물이다 — 제품 조립과 같은 모양으로 나눈다. */
    @Suppress("LongParameterList")
    @Bean
    fun conversionQueryService(
        conversions: InMemoryConversionRepository,
        cipher: ContentCipher,
        original: OriginalReflection,
        documents: InMemoryDocumentRepository,
        segmentMapDerivation: SegmentMapDerivation,
        transaction: TransactionRunner,
    ): ConversionQueryService =
        ConversionQueryService(
            conversions = conversions,
            cipher = cipher,
            original = original,
            documents = documents,
            segmentMapDerivation = segmentMapDerivation,
            transaction = transaction,
        )

    /** 원본을 여는 쪽과 반영하는 쪽 한 묶음. 제품 조립과 같은 모양이다. */
    @Bean
    fun originalReflection(
        originals: InMemoryDocumentOriginalRepository,
        cipher: ContentCipher,
        reflector: SliceOriginalReflector,
    ): OriginalReflection = OriginalReflection(StoredOriginalReader(originals, cipher), reflector)

    /** 슬라이스의 원본 반영 대역. 케이스가 갈래를 고를 수 있게 **구체 타입으로** 노출한다. */
    @Bean
    fun sliceOriginalReflector(): SliceOriginalReflector = SliceOriginalReflector()

    /** 검수 저장 유스케이스도 실물이다. 응답 조립은 조회 유스케이스를 그대로 쓴다. */
    @Bean
    fun conversionReviewService(
        conversions: InMemoryConversionRepository,
        cipher: ContentCipher,
        query: ConversionQueryService,
        transaction: TransactionRunner,
    ): ConversionReviewService =
        ConversionReviewService(
            conversions = conversions,
            cipher = cipher,
            query = query,
            transaction = transaction,
        )

    /** 재변환 슬라이스의 LLM 대역 — 테스트가 [ControllableLlmProvider.willReturn] 으로 응답을 정한다. */
    @Bean
    fun controllableLlmProvider(): ControllableLlmProvider = ControllableLlmProvider()

    @Bean
    fun convertDocumentUseCaseForReconversion(provider: ControllableLlmProvider): ConvertDocumentUseCase =
        ConvertDocumentUseCase(provider)

    /** 재변환 유스케이스도 실물이다 — 제품 조립(`DocumentConfiguration.reconvertUnitService`)과 같은 모양이다. */
    @Suppress("LongParameterList")
    @Bean
    fun reconvertUnitService(
        conversions: InMemoryConversionRepository,
        documents: InMemoryDocumentRepository,
        cipher: ContentCipher,
        convert: ConvertDocumentUseCase,
        transaction: TransactionRunner,
        creditAccountService: CreditAccountService,
        segmentMapDerivation: SegmentMapDerivation,
    ): ReconvertUnitService =
        ReconvertUnitService(
            conversions = conversions,
            documents = documents,
            cipher = cipher,
            convert = convert,
            transaction = transaction,
            callBudget = SLICE_RECONVERSION_CALL_BUDGET,
            concurrencyLimit = SLICE_RECONVERSION_CONCURRENCY,
            // 슬라이스 테스트는 원장을 재지 않는다 — no-op 대역.
            ledger = LlmCallLedger { },
            credits = creditAccountService,
            segmentMapDerivation = segmentMapDerivation,
        )

    @Bean
    fun inMemoryConversionFeedback(): InMemoryConversionFeedbackRepository = InMemoryConversionFeedbackRepository()

    /**
     * 파일럿 피드백 유스케이스도 실물이다 — 제품 조립(`DocumentConfiguration`)과 같은 모양이다.
     * `@WebMvcTest` 는 컨트롤러를 전부 슬라이스에 넣으므로 이 빈이 없으면 `/auth` 만 겨누는
     * 테스트도 컨텍스트 조립에서 멈춘다.
     */
    @Bean
    fun conversionFeedbackService(
        feedback: InMemoryConversionFeedbackRepository,
        cipher: ContentCipher,
        query: ConversionQueryService,
        transaction: TransactionRunner,
    ): ConversionFeedbackService =
        ConversionFeedbackService(
            feedback = feedback,
            cipher = cipher,
            query = query,
            transaction = transaction,
            editDistanceBudget = EditDistanceBudget(FeedbackProperties.DEFAULT_EDIT_DISTANCE_CELL_BUDGET),
        )

    /**
     * 슬라이스의 파일 조립. TXT 는 제품 함수, 나머지 형식은 본문 바이트만 담아 헤더·파일명을 잰다.
     * 실제 zip 은 `PackagedDocumentExporterTest` 와 실경로 테스트가 본다.
     */
    @Bean
    fun documentExporter(): DocumentExporter =
        DocumentExporter { title, body, format ->
            if (format == ExportFormat.TXT) {
                renderTxt(title, body)
            } else {
                exportFileOf(title, format, body.toByteArray(Charsets.UTF_8))
            }
        }

    /** 파일을 만드는 두 갈래 묶음. 제품 조립과 같은 모양이다. */
    @Bean
    fun exportRendering(
        reflection: OriginalReflection,
        exporter: DocumentExporter,
    ): ExportRendering = ExportRendering(reflection = reflection, exporter = exporter)

    @Suppress("LongParameterList")
    @Bean
    fun conversionExportService(
        conversions: InMemoryConversionRepository,
        cipher: ContentCipher,
        rendering: ExportRendering,
        documents: InMemoryDocumentRepository,
        segmentMapDerivation: SegmentMapDerivation,
        transaction: TransactionRunner,
    ): ConversionExportService =
        ConversionExportService(
            conversions = conversions,
            cipher = cipher,
            rendering = rendering,
            documents = documents,
            segmentMapDerivation = segmentMapDerivation,
            transaction = transaction,
        )

    /**
     * 사전 조회(2.11.0, P0-5)도 `@WebMvcTest` 가 컨트롤러를 전부 슬라이스에 넣는 대상이다 —
     * 이 빈이 없으면 `/auth` 만 겨누는 테스트도 컨텍스트 조립에서 멈춘다(위 피드백 유스케이스와
     * 같은 주석).
     */
    @Bean
    fun fakeTermCandidateSource(): FakeTermCandidateSource = FakeTermCandidateSource()

    @Bean
    fun termLookupService(source: FakeTermCandidateSource): TermLookupService = TermLookupService(source)

    /**
     * 실물이다 — 60/분 기본 한도로 61번째 호출이 실제로 429 인지를 슬라이스가 직접 잰다
     * (`DictionaryLookupContractTest`). `Clock.systemUTC()` 를 쓴다 — 60초 창 안에서 시험이
     * 끝나므로 실제 시계로도 결정적이다.
     */
    @Bean
    fun lookupRateLimiter(): LookupRateLimiter =
        InMemorySlidingWindowLookupRateLimiter(limitPerMinute = LOOKUP_RATE_LIMIT_PER_MINUTE, clock = Clock.systemUTC())

    @Bean
    fun dictionaryAttributionProvider(): DictionaryAttributionProvider =
        DictionaryAttributionProvider {
            DictionaryAttribution(
                name = "테스트 사전",
                license = "테스트 라이선스",
                schemaVersion = "1.0.0",
            )
        }

    private companion object {
        /** 계약·`DictionaryLookupProperties.DEFAULT_RATE_LIMIT_PER_MINUTE` 와 같은 값. */
        const val LOOKUP_RATE_LIMIT_PER_MINUTE = 60

        /** 계약·`ReconversionProperties.DEFAULT_CALL_BUDGET` 과 같은 값. */
        const val SLICE_RECONVERSION_CALL_BUDGET = 20

        /** 계약·`ReconversionProperties.DEFAULT_CONCURRENCY` 와 같은 값. */
        const val SLICE_RECONVERSION_CONCURRENCY = 4
    }
}

/** 유일성을 키 일치로 판정한다 — `ix_users_email` 과 같은 축이다. */
class InMemoryUserRepository : UserRepository {
    private val byEmail = ConcurrentHashMap<String, StoredUser>()
    private val byId = ConcurrentHashMap<UUID, StoredUser>()

    override fun findByEmail(email: String): StoredUser? = byEmail[email]

    override fun findById(id: UUID): User? = byId[id]?.user

    /** 슬라이스는 단일 스레드로 도는 `MockMvc` 요청뿐이라 실제 잠금이 필요 없다 — `findById` 와 같다. */
    override fun lockForUpdate(id: UUID): User? = findById(id)

    override fun exists(id: UUID): Boolean = byId.containsKey(id)

    override fun create(
        email: String,
        passwordHash: PasswordHash,
    ): User = insert(email, passwordHash, emailVerified = false)

    override fun createWithoutPassword(
        email: String,
        emailVerified: Boolean,
    ): User = insert(email, passwordHash = null, emailVerified = emailVerified)

    private fun insert(
        email: String,
        passwordHash: PasswordHash?,
        emailVerified: Boolean,
    ): User {
        val verifiedAt = if (emailVerified) Instant.EPOCH else null
        val user = User(UUID.randomUUID(), email, Instant.EPOCH, verifiedAt, hasPassword = passwordHash != null)
        val stored = StoredUser(user, passwordHash)
        if (byEmail.putIfAbsent(email, stored) != null) {
            throw EmailAlreadyRegisteredException("이미 가입된 이메일입니다")
        }
        byId[stored.user.id] = stored
        return stored.user
    }

    override fun updatePasswordHash(
        userId: UUID,
        passwordHash: PasswordHash,
    ) {
        val existing = byId[userId] ?: return
        // `hasPassword`도 함께 뒤집는다 — 실물(`JdbcUserRepository.toUser`)은 매 조회마다
        // `password_hash IS NOT NULL`을 다시 읽어 항상 최신이지만, 이 대역은 `User`를
        // 스냅샷으로 캐시하므로 여기서 갱신하지 않으면 비밀번호가 없던 계정이 `PasswordService.set`
        // 뒤에도 `has_password: false`로 굳어 있는다(재해시 경로만 부르던 예전에는 이미
        // 비밀번호가 있는 계정만 거쳤으므로 이 간극이 드러나지 않았다).
        val replaced = StoredUser(existing.user.copy(hasPassword = true), passwordHash)
        byId[userId] = replaced
        byEmail[existing.user.email] = replaced
    }

    override fun markEmailVerified(userId: UUID): Boolean {
        val existing = byId[userId] ?: return false
        val eligible = existing.user.emailVerifiedAt == null
        if (eligible) {
            val replaced = StoredUser(existing.user.copy(emailVerifiedAt = Instant.EPOCH), existing.passwordHash)
            byId[userId] = replaced
            byEmail[existing.user.email] = replaced
        }
        return eligible
    }

    /** 슬라이스 테스트가 실물 인증 흐름을 건너뛰고 곧장 인증 완료로 만드는 자리. */
    fun verifyEmailFor(email: String) {
        byEmail[email]?.let { markEmailVerified(it.user.id) }
    }

    /** 비밀번호 해시까지 함께 읽는다 — `InMemoryAccountDeletionRepository` 전용. */
    fun storedById(id: UUID): StoredUser? = byId[id]

    /** 계정 삭제 시나리오(M-3)를 위한 자리. 토큰은 유효한데 계정이 없는 상태를 만든다. */
    fun remove(userId: UUID) {
        val existing = byId.remove(userId) ?: return
        byEmail.remove(existing.user.email)
    }
}

/**
 * 회원 탈퇴(2.27.0) 저장소 대역. 관리자 판정은 [InMemoryUserRepository] 의
 * `User.isAdmin`(항상 `false`, 그 필드에 세터가 없다)을 재지 않는다 — [markAdmin] 으로
 * 별도로 추적한다(`InMemoryCreditAccountRepository`와 같은 "소유 판정은 재지 않는다" 관행).
 * 실 FK 동작(CASCADE·NO ACTION 통과, `llm_calls` SET NULL)은 실 PostgreSQL로만 잴 수 있어
 * `JdbcAccountDeletionRepositoryTest`가 맡는다.
 */
class InMemoryAccountDeletionRepository(private val users: InMemoryUserRepository) : AccountDeletionRepository {
    private val admins = mutableSetOf<UUID>()
    val pending: MutableMap<UUID, MutableList<UUID>> = mutableMapOf()
    val usersDeleted: MutableList<UUID> = mutableListOf()
    val feedbackDeletedFor: MutableList<UUID> = mutableListOf()

    fun markAdmin(userId: UUID) {
        admins += userId
    }

    override fun lockForDeletion(userId: UUID): LockedAccount? {
        val stored = users.storedById(userId) ?: return null
        return LockedAccount(isAdmin = userId in admins, passwordHash = stored.passwordHash, email = stored.user.email)
    }

    override fun pendingInvoiceRequestIds(userId: UUID): List<UUID> = pending[userId] ?: emptyList()

    override fun deleteConversionFeedback(userId: UUID) {
        feedbackDeletedFor += userId
    }

    override fun deleteUser(userId: UUID) {
        usersDeleted += userId
        users.remove(userId)
    }
}

/** 작업 공간 저장소의 가짜. */
class InMemoryWorkspaceRepository : WorkspaceRepository {
    private data class Row(
        val id: UUID,
        val ownerId: UUID,
        val name: String,
        val createdAt: Instant,
    )

    private val rows = mutableListOf<Row>()

    /** 테스트가 문서 수를 심는 자리. 실물에서는 `documents` 테이블이 답한다. */
    val documentCounts: MutableMap<UUID, Int> = mutableMapOf()

    override fun createDefault(userId: UUID): UUID = insert(userId, DEFAULT_WORKSPACE_NAME).id

    override fun listOwned(ownerId: UUID): List<WorkspaceListing> =
        rows
            .filter { it.ownerId == ownerId }
            .sortedWith(compareBy({ it.createdAt }, { it.id }))
            .map { WorkspaceListing(it.toWorkspace(), documentCounts[it.id] ?: 0) }

    override fun findDefaultId(ownerId: UUID): UUID? =
        rows
            .filter { it.ownerId == ownerId }
            .sortedWith(compareBy({ it.createdAt }, { it.id }))
            .firstOrNull()
            ?.id

    override fun create(
        ownerId: UUID,
        name: String,
    ): Workspace = insert(ownerId, name).toWorkspace()

    override fun rename(
        ownerId: UUID,
        workspaceId: UUID,
        name: String,
    ): Workspace? {
        val index = rows.indexOfFirst { it.id == workspaceId && it.ownerId == ownerId }

        if (index < 0) {
            return null
        }
        requireUniqueName(ownerId, name, exceptId = workspaceId)
        val renamed = rows[index].copy(name = name)
        rows[index] = renamed
        return renamed.toWorkspace()
    }

    override fun lockForDeletion(
        ownerId: UUID,
        workspaceId: UUID,
    ): WorkspaceDeletionState? {
        val owned = rows.filter { it.ownerId == ownerId }
        if (owned.none { it.id == workspaceId }) {
            return null
        }
        return WorkspaceDeletionState(owned.size, documentCounts[workspaceId] ?: 0)
    }

    override fun delete(
        ownerId: UUID,
        workspaceId: UUID,
    ): Boolean = rows.removeIf { it.id == workspaceId && it.ownerId == ownerId }

    private fun insert(
        ownerId: UUID,
        name: String,
    ): Row {
        requireUniqueName(ownerId, name, exceptId = null)
        val row = Row(UUID.randomUUID(), ownerId, name, Instant.EPOCH.plusSeconds(rows.size.toLong()))
        rows += row
        return row
    }

    /** `uq_workspaces_user_id_name` 과 같은 축이다. */
    private fun requireUniqueName(
        ownerId: UUID,
        name: String,
        exceptId: UUID?,
    ) {
        if (rows.any { it.ownerId == ownerId && it.name == name && it.id != exceptId }) {
            throw ConflictException(DUPLICATE_WORKSPACE_NAME_MESSAGE)
        }
    }

    private fun Row.toWorkspace(): Workspace = Workspace(id, name, createdAt)
}

/**
 * 크레딧 계정(C1) 대역 — 소유 판정은 재지 않는다(계정 존재 여부만 본다). 소유권이 걸린
 * 404 는 `CreditsReachTest`(실 PostgreSQL)가 잰다 — 이 슬라이스는 실물
 * `CreditAccountService` 가 예약·소비·해제·부여 로직을 그대로 밟는지, HTTP 배선(상태
 * 코드·헤더·바디 모양)이 맞는지만 본다.
 */
class InMemoryCreditAccountRepository : CreditAccountRepository {
    private class Account {
        var balance: BigDecimal = BigDecimal.ZERO
        var reserved: BigDecimal = BigDecimal.ZERO

        // ownerOf(C2)를 흉내 내는 데만 쓴다 — 이 슬라이스는 소유 판정을 재지 않는다(클래스
        // KDoc), 그래서 처음 만난 ownerId를 그대로 고정해 둔다.
        var ownerId: UUID? = null
        val transactions: MutableList<CreditTransactionView> = mutableListOf()

        // 가입 크레딧 후속(§7) — 이 슬라이스는 신호 배선만 재므로 이메일 인증은 항상
        // 됐다고 본다(`CreditsReachTest`가 실 DB 로 가림 여부를 잰다).
        var signupGrantSkipped: Boolean = false

        // 크레딧 주기(V21) — 이 슬라이스는 배선만 재므로 기본값은 "주기 없음"이다.
        var allowance: BigDecimal = BigDecimal.ZERO
        var cycleEndsAt: Instant? = null
    }

    private val accounts = mutableMapOf<UUID, Account>()

    override fun ensureAccount(workspaceId: UUID) {
        accounts.getOrPut(workspaceId) { Account() }
    }

    override fun reserve(
        ownerId: UUID,
        workspaceId: UUID,
        documentId: UUID,
        amount: Credits,
        enforced: Boolean,
    ): ReservationResult {
        val account = accounts.getOrPut(workspaceId) { Account() }
        account.ownerId = account.ownerId ?: ownerId
        val available = account.balance - account.reserved
        if (enforced && available < amount.amount) {
            return ReservationResult.Insufficient(available)
        }
        account.reserved += amount.amount
        account.transactions +=
            CreditTransactionView(
                id = UUID.randomUUID(),
                kind = CreditTransactionKind.RESERVE,
                balanceDelta = BigDecimal.ZERO,
                reservedDelta = amount.amount,
                reason = CreditReason.CONVERSION,
                note = null,
                documentId = documentId,
                createdAt = Instant.now(),
            )
        return ReservationResult.Reserved(account.balance, account.reserved)
    }

    override fun consume(
        workspaceId: UUID,
        ownerId: UUID,
        documentId: UUID,
        conversionId: UUID,
        amount: Credits,
    ) {
        val account = accounts.getOrPut(workspaceId) { Account() }
        account.balance -= amount.amount
        account.reserved -= amount.amount
        account.transactions +=
            CreditTransactionView(
                id = UUID.randomUUID(),
                kind = CreditTransactionKind.CONSUME,
                balanceDelta = -amount.amount,
                reservedDelta = -amount.amount,
                reason = CreditReason.CONVERSION,
                note = null,
                documentId = documentId,
                createdAt = Instant.now(),
            )
    }

    override fun release(
        workspaceId: UUID,
        ownerId: UUID,
        documentId: UUID,
        conversionId: UUID,
        amount: Credits,
    ) {
        val account = accounts.getOrPut(workspaceId) { Account() }
        account.reserved -= amount.amount
        account.transactions +=
            CreditTransactionView(
                id = UUID.randomUUID(),
                kind = CreditTransactionKind.RELEASE,
                balanceDelta = BigDecimal.ZERO,
                reservedDelta = -amount.amount,
                reason = CreditReason.CONVERSION,
                note = null,
                documentId = documentId,
                createdAt = Instant.now(),
            )
    }

    override fun grant(
        workspaceId: UUID,
        ownerUserId: UUID,
        credits: BigDecimal,
        reason: CreditReason,
        note: String?,
        actorUserId: UUID?,
    ): BigDecimal {
        val account = accounts.getOrPut(workspaceId) { Account() }
        account.ownerId = account.ownerId ?: ownerUserId
        account.balance += credits
        val kind = if (credits.signum() >= 0) CreditTransactionKind.GRANT else CreditTransactionKind.ADJUST
        account.transactions +=
            CreditTransactionView(
                id = UUID.randomUUID(),
                kind = kind,
                balanceDelta = credits,
                reservedDelta = BigDecimal.ZERO,
                reason = reason,
                note = note,
                documentId = null,
                createdAt = Instant.now(),
            )
        return account.balance
    }

    override fun setAllowance(
        workspaceId: UUID,
        ownerUserId: UUID,
        allowance: BigDecimal,
        cycleEndsAt: Instant,
        renews: Boolean,
        reason: CreditReason,
        note: String?,
        actorUserId: UUID?,
    ): BigDecimal {
        val account = accounts.getOrPut(workspaceId) { Account() }
        account.ownerId = account.ownerId ?: ownerUserId
        val delta = allowance - account.balance
        account.balance = allowance
        account.allowance = allowance
        account.cycleEndsAt = cycleEndsAt
        account.transactions +=
            CreditTransactionView(
                id = UUID.randomUUID(),
                kind = CreditTransactionKind.CYCLE_SET,
                balanceDelta = delta,
                reservedDelta = BigDecimal.ZERO,
                reason = reason,
                note = note,
                documentId = null,
                createdAt = Instant.now(),
            )
        return account.balance
    }

    override fun read(
        ownerId: UUID,
        workspaceId: UUID,
    ): CreditAccountRow? {
        val account = accounts[workspaceId] ?: return null
        return CreditAccountRow(
            workspaceId = workspaceId,
            balance = account.balance,
            reserved = account.reserved,
            transactions = account.transactions.sortedByDescending { it.createdAt }.take(TRANSACTION_HISTORY_LIMIT),
            signupGrantSkipped = account.signupGrantSkipped,
            emailVerified = true,
            allowance = account.allowance,
            cycleEndsAt = account.cycleEndsAt,
        )
    }

    override fun consistencyViolations(): List<CreditConsistencyViolation> = emptyList()

    override fun ownerOf(workspaceId: UUID): UUID? = accounts[workspaceId]?.ownerId

    override fun markSignupGrantSkipped(workspaceId: UUID) {
        accounts.getOrPut(workspaceId) { Account() }.signupGrantSkipped = true
    }

    private companion object {
        const val TRANSACTION_HISTORY_LIMIT = 50
    }
}

/**
 * 사용량 집계(2.20.0, U2) 대역. 기간(`from`/`to`)은 보지 않는다 — 그 계산은
 * `UsageQueryServiceTest`·`JdbcUsageReadRepositoryTest`가 이미 재므로, 이 슬라이스는
 * `(ownerId, workspaceId)`가 [seed]로 심은 값과 맞는지만 본다. 심지 않은 조합은 `null`
 * (404) — 남의 워크스페이스와 없는 워크스페이스를 슬라이스에서도 구분하지 못하게 한다.
 */
class FakeUsageReadRepository : UsageReadRepository {
    private data class Row(
        val ownerId: UUID,
        val workspaceId: UUID,
        val usage: WorkspaceUsage,
    )

    private val rows = mutableListOf<Row>()

    fun seed(
        ownerId: UUID,
        workspaceId: UUID,
        usage: WorkspaceUsage,
    ) {
        rows.removeIf { it.ownerId == ownerId && it.workspaceId == workspaceId }
        rows += Row(ownerId, workspaceId, usage)
    }

    override fun aggregate(
        ownerId: UUID,
        workspaceId: UUID,
        from: Instant,
        toExclusive: Instant,
    ): WorkspaceUsage? = rows.firstOrNull { it.ownerId == ownerId && it.workspaceId == workspaceId }?.usage
}

/**
 * 세금계산서 요청(2.24.0) 대역 — 소유 판정은 재지 않는다(`InMemoryCreditAccountRepository`와
 * 같은 이유). 소유권이 걸린 404·부분 유니크 색인 409는 `InvoiceRequestReachTest`(실
 * PostgreSQL)가 잰다 — 이 슬라이스는 실물 `InvoiceRequestService`가 검증 순서를 그대로
 * 밟는지, HTTP 배선(상태 코드·바디 모양)이 맞는지만 본다.
 */
class InMemoryInvoiceRequestRepository : InvoiceRequestRepository {
    private val rows = mutableListOf<InvoiceRequestRow>()

    @Suppress("LongParameterList")
    override fun create(
        id: UUID,
        ownerId: UUID,
        workspaceId: UUID,
        businessNumber: String,
        companyName: String,
        representativeName: String?,
        contactEmail: String,
        address: String?,
        periodFrom: LocalDate,
        periodTo: LocalDate,
        requestedAt: Instant,
    ): InvoiceRequestCreation {
        val row =
            InvoiceRequestRow(
                id = id,
                workspaceId = workspaceId,
                ownerUserId = ownerId,
                businessNumber = businessNumber,
                companyName = companyName,
                representativeName = representativeName,
                contactEmail = contactEmail,
                address = address,
                periodFrom = periodFrom,
                periodTo = periodTo,
                status = InvoiceRequestStatus.REQUESTED,
                operatorNote = null,
                requestedAt = requestedAt,
                handledAt = null,
            )
        rows += row
        return InvoiceRequestCreation.Created(row)
    }

    override fun listForOwner(
        ownerId: UUID,
        workspaceId: UUID,
        limit: Int,
    ): List<InvoiceRequestRow> =
        rows
            .filter { it.ownerUserId == ownerId && it.workspaceId == workspaceId }
            .sortedByDescending { it.requestedAt }
            .take(limit)

    override fun handle(
        id: UUID,
        status: InvoiceRequestStatus,
        note: String?,
        handledAt: Instant,
        handledBy: UUID?,
    ): InvoiceRequestHandling {
        val index = rows.indexOfFirst { it.id == id }
        return when {
            index < 0 -> {
                InvoiceRequestHandling.NotFound
            }

            rows[index].status != InvoiceRequestStatus.REQUESTED -> {
                InvoiceRequestHandling.AlreadyHandled
            }

            else -> {
                val updated = rows[index].copy(status = status, operatorNote = note, handledAt = handledAt)
                rows[index] = updated
                InvoiceRequestHandling.Handled(updated)
            }
        }
    }

    override fun listAll(
        status: InvoiceRequestStatus?,
        page: Int,
        size: Int,
    ): InvoiceRequestPage {
        val filtered = rows.filter { status == null || it.status == status }.sortedByDescending { it.requestedAt }
        val offset = (page - 1) * size
        return InvoiceRequestPage(filtered.drop(offset).take(size), filtered.size)
    }
}

/** 해시를 흉내만 낸다 — Argon2 를 슬라이스 테스트에서 돌리지 않는다. */
class StubPasswordHasher : PasswordHasher {
    override fun hash(rawPassword: String): PasswordHash = PasswordHash("stub:$rawPassword")

    override fun verify(
        rawPassword: String,
        stored: PasswordHash,
    ): Boolean = stored.reveal() == "stub:$rawPassword"

    override fun needsRehash(stored: PasswordHash): Boolean = false

    /**
     * 어떤 비밀번호와도 일치하지 않는 값. [verify] 가 `"stub:"` 접두사를 요구하므로 이
     * 값으로는 절대 통과하지 않는다 — 계정 부재 경로가 실제 검증을 지나가는지를 슬라이스
     * 에서도 재려면 「일치하지 않음」이 성질로 성립해야 한다.
     */
    override fun dummyHash(): PasswordHash = PasswordHash("stub-dummy")
}

/** 토큰 문자열을 사용자 id 그대로 쓴다. 서명·만료는 여기서 재지 않는다. */
class StubAccessTokens : AccessTokens {
    /** 설정 미비 503 은 실물 설정에서만 잴 수 있다 — `AuthUnavailableContractTest` 가 맡는다. */
    override fun ensureConfigured() = Unit

    override fun issue(userId: UUID): IssuedAccessToken = IssuedAccessToken("stub-token:$userId", STUB_LIFETIME_SECONDS)

    override fun verify(token: String): UUID {
        val subject = token.removePrefix("stub-token:")
        return runCatching { UUID.fromString(subject) }
            .getOrElse { throw InvalidCredentialsException("이메일 또는 비밀번호가 올바르지 않습니다") }
    }

    private companion object {
        /**
         * 계약값이 아니다. `expires_in` 의 계약 준수는 실물 설정에서 재야 하므로
         * `AuthEndpointReachTest` 가 맡는다 — 테스트 배선이 값을 정해 놓고 그 값을
         * 단언하면 아무것도 검증하지 않는 것이다.
         */
        const val STUB_LIFETIME_SECONDS = 1L
    }
}

/** `user_identities` 대역. */
class InMemoryUserIdentityRepository : UserIdentityRepository {
    private val byProvider = ConcurrentHashMap<Pair<SocialLoginProviderId, String>, UserIdentity>()

    override fun findByProviderIdentity(
        provider: SocialLoginProviderId,
        providerUserId: String,
    ): UserIdentity? = byProvider[provider to providerUserId]

    override fun findByUserAndProvider(
        userId: UUID,
        provider: SocialLoginProviderId,
    ): UserIdentity? = byProvider.values.firstOrNull { it.userId == userId && it.provider == provider }

    override fun findAllByUser(userId: UUID): List<UserIdentity> = byProvider.values.filter { it.userId == userId }

    override fun link(
        userId: UUID,
        provider: SocialLoginProviderId,
        providerUserId: String,
        email: String?,
        emailVerified: Boolean,
    ): UserIdentity {
        val identity = UserIdentity(UUID.randomUUID(), userId, provider, providerUserId)
        byProvider[provider to providerUserId] = identity
        return identity
    }

    override fun deleteByUserAndProvider(
        userId: UUID,
        provider: SocialLoginProviderId,
    ): Boolean {
        val key = byProvider.entries.firstOrNull { it.value.userId == userId && it.value.provider == provider }?.key
        return key != null && byProvider.remove(key) != null
    }
}

/** `oauth_states` 대역 — 실물(`JdbcOAuthStateStore`)과 같은 계약(단발 소비, `user_id` 바인딩)을 지킨다. */
class InMemoryOAuthStateStore : OAuthStateStore {
    private data class Entry(
        val provider: SocialLoginProviderId,
        val redirectUri: String,
        val nonce: String,
        val expiresAt: Instant,
        val userId: UUID?,
    )

    private val entries = ConcurrentHashMap<String, Entry>()
    private var counter = 0

    override fun issue(
        provider: SocialLoginProviderId,
        redirectUri: String,
        ttl: java.time.Duration,
        userId: UUID?,
    ): OAuthChallenge {
        val state = "state-${++counter}"
        val nonce = "nonce-$counter"
        entries[state] = Entry(provider, redirectUri, nonce, Instant.now().plus(ttl), userId)
        return OAuthChallenge(state, nonce)
    }

    override fun consume(
        provider: SocialLoginProviderId,
        state: String,
        redirectUri: String,
    ): ConsumedOAuthState? =
        entries
            .remove(state)
            ?.takeIf {
                it.provider == provider && it.redirectUri == redirectUri && Instant.now().isBefore(it.expiresAt)
            }?.let { ConsumedOAuthState(it.nonce, it.userId) }
}

/**
 * Google 어댑터 대역. 실제 네트워크를 타지 않는다 — `code` 문자열 자체가 시나리오를
 * 인코딩한다(`sub|email|verified` 형식, `email` 을 비우면 이메일 없음). 특수값
 * `reject`·`unreachable` 은 각각 401·502 갈래를 만든다. redirect_uri 허용 목록은
 * [ALLOWED_REDIRECT_URI] 하나뿐이다 — 슬라이스 테스트가 허용 목록 밖 값을 보낼 때
 * 쓰는 고정 대조값이기도 하다.
 */
class FakeGoogleSocialLoginProvider : SocialLoginProvider {
    /** 컨트롤러가 검증에서 이미 끊긴 요청은 이 카운터를 건드리지 않아야 한다("제공자를 왕복하지 않는다"). */
    var exchangeCallCount = 0
        private set

    override fun supportsRedirectUri(redirectUri: String): Boolean = redirectUri == ALLOWED_REDIRECT_URI

    override fun authorizationUrl(
        state: String,
        nonce: String,
        redirectUri: String,
    ): String = "https://accounts.google.test/o/oauth2/v2/auth?state=$state&nonce=$nonce&redirect_uri=$redirectUri"

    override fun exchange(
        code: String,
        redirectUri: String,
        nonce: String,
    ): SocialIdentity {
        exchangeCallCount++
        if (code == "reject") {
            throw InvalidCredentialsException("이메일 또는 비밀번호가 올바르지 않습니다")
        }
        if (code == "unreachable") {
            throw ExternalServiceUnavailableException("구글에 연결하지 못했습니다")
        }
        val parts = code.split("|")
        val providerUserId = parts.getOrNull(0) ?: error("잘못된 테스트 code: $code")
        val email = parts.getOrNull(1)?.ifBlank { null }
        val emailVerified = parts.getOrNull(2)?.toBooleanStrictOrNull() ?: true
        return SocialIdentity(providerUserId, email, emailVerified)
    }

    companion object {
        const val ALLOWED_REDIRECT_URI = "http://localhost:5173/auth/google/callback"
    }
}

/**
 * 카카오 어댑터 대역 — backlog §1.4, 계약 2.13.0. [FakeGoogleSocialLoginProvider] 와 같은
 * `code` 인코딩(`sub|email|verified`, `reject`·`unreachable` 특수값)을 쓴다 — 계약이 보는
 * 결과 모양은 두 제공자가 같아서(OIDC·userinfo 대체 경로는 어댑터 내부 구현일 뿐) 슬라이스
 * 테스트 대역까지 그 경로를 흉내 낼 필요는 없다.
 */
class FakeKakaoSocialLoginProvider : SocialLoginProvider {
    var exchangeCallCount = 0
        private set

    override fun supportsRedirectUri(redirectUri: String): Boolean = redirectUri == ALLOWED_REDIRECT_URI

    override fun authorizationUrl(
        state: String,
        nonce: String,
        redirectUri: String,
    ): String = "https://kauth.kakao.test/oauth/authorize?state=$state&nonce=$nonce&redirect_uri=$redirectUri"

    override fun exchange(
        code: String,
        redirectUri: String,
        nonce: String,
    ): SocialIdentity {
        exchangeCallCount++
        if (code == "reject") {
            throw InvalidCredentialsException("이메일 또는 비밀번호가 올바르지 않습니다")
        }
        if (code == "unreachable") {
            throw ExternalServiceUnavailableException("카카오에 연결하지 못했습니다")
        }
        val parts = code.split("|")
        val providerUserId = parts.getOrNull(0) ?: error("잘못된 테스트 code: $code")
        val email = parts.getOrNull(1)?.ifBlank { null }
        val emailVerified = parts.getOrNull(2)?.toBooleanStrictOrNull() ?: true
        return SocialIdentity(providerUserId, email, emailVerified)
    }

    companion object {
        const val ALLOWED_REDIRECT_URI = "http://localhost:5173/auth/kakao/callback"
    }
}

/**
 * 네이버 어댑터 대역 — backlog §1.4, 계약 2.15.0. [FakeKakaoSocialLoginProvider] 와 같은
 * `code` 인코딩(`sub|email|verified`, `reject`·`unreachable` 특수값)을 받지만, 세 번째
 * 구간(`verified`)은 **무시한다** — 실물 `NaverSocialLoginProvider` 가 네이버에는
 * `email_verified` 개념이 없어 항상 미검증으로 신원을 내는 것과 같은 규칙이다(2026-09-05
 * 결정). 그래서 이 대역으로 "네이버 신원 + 검증된 이메일"을 흉내 낼 수 없다 — 그것이
 * 정확히 실물의 계약이다.
 */
class FakeNaverSocialLoginProvider : SocialLoginProvider {
    var exchangeCallCount = 0
        private set

    override fun supportsRedirectUri(redirectUri: String): Boolean = redirectUri == ALLOWED_REDIRECT_URI

    override fun authorizationUrl(
        state: String,
        nonce: String,
        redirectUri: String,
    ): String = "https://nid.naver.test/oauth2.0/authorize?state=$state&redirect_uri=$redirectUri"

    override fun exchange(
        code: String,
        redirectUri: String,
        nonce: String,
    ): SocialIdentity {
        exchangeCallCount++
        if (code == "reject") {
            throw InvalidCredentialsException("이메일 또는 비밀번호가 올바르지 않습니다")
        }
        if (code == "unreachable") {
            throw ExternalServiceUnavailableException("네이버에 연결하지 못했습니다")
        }
        val parts = code.split("|")
        val providerUserId = parts.getOrNull(0) ?: error("잘못된 테스트 code: $code")
        val email = parts.getOrNull(1)?.ifBlank { null }
        return SocialIdentity(providerUserId, email, emailVerified = false)
    }

    companion object {
        const val ALLOWED_REDIRECT_URI = "http://localhost:5173/auth/naver/callback"
    }
}

/**
 * 이메일 인증 코드 저장소 대역 — 실물(`JdbcVerificationCodeStore`)과 같은 계약(활성 코드
 * 하나·쿨다운·시도 상한)을 인메모리로 지킨다. 슬라이스는 시간을 실제로 흘려보내지 않으므로
 * 쿨다운은 [Instant.now] 대신 발급 횟수로 흉내 낸다 — `cooldownArmed` 가 참인 동안은
 * 다음 [issue] 가 무조건 쿨다운으로 거절된다(테스트가 직접 무장한다).
 */
class InMemoryVerificationCodeStore : VerificationCodeStore {
    private data class ActiveCode(
        val code: String,
        var attempts: Int = 0,
        var voided: Boolean = false,
    )

    private val active = ConcurrentHashMap<UUID, ActiveCode>()
    private var counter = 0

    /** 다음 [issue] 를 429 로 거절하게 만든다 — 쿨다운 케이스 전용 스위치. */
    var cooldownArmed: Boolean = false

    override fun issue(
        userId: UUID,
        ttl: Duration,
        cooldown: Duration,
    ): String {
        if (cooldownArmed) {
            throw RateLimitedException("잠시 후 다시 시도해주세요", cooldown.seconds.coerceAtLeast(1))
        }
        val code = String.format(Locale.ROOT, "%06d", ++counter % 1_000_000)
        active[userId] = ActiveCode(code)
        return code
    }

    override fun revoke(
        userId: UUID,
        code: String,
    ) {
        active[userId]?.let { if (it.code == code) it.voided = true }
    }

    override fun attempt(
        userId: UUID,
        code: String,
        maxAttempts: Int,
    ): Boolean {
        val current = active[userId]
        val matched = current != null && !current.voided && current.code == code
        when {
            current == null || current.voided -> {
                Unit
            }

            matched -> {
                active.remove(userId)
            }

            else -> {
                current.attempts++
                if (current.attempts >= maxAttempts) current.voided = true
            }
        }
        return matched
    }
}

/**
 * 비밀번호 재설정 코드 저장소 대역 — [InMemoryVerificationCodeStore]와 같은 계약(활성 코드
 * 하나·쿨다운·시도 상한)을 인메모리로 지킨다. 별도 클래스인 이유는 `PasswordResetCodeStore`
 * 가 `VerificationCodeStore`와 다른 타입이라 DI가 두 빈을 구분해야 하기 때문이다
 * (`OneTimeCodeStore` KDoc).
 */
class InMemoryPasswordResetCodeStore : PasswordResetCodeStore {
    private data class ActiveCode(
        val code: String,
        var attempts: Int = 0,
        var voided: Boolean = false,
    )

    private val active = ConcurrentHashMap<UUID, ActiveCode>()
    private var counter = 0

    /** 다음 [issue] 를 쿨다운으로 거절하게 만든다 — 테스트가 직접 무장한다. */
    var cooldownArmed: Boolean = false

    override fun issue(
        userId: UUID,
        ttl: Duration,
        cooldown: Duration,
    ): String {
        if (cooldownArmed) {
            throw RateLimitedException("잠시 후 다시 시도해주세요", cooldown.seconds.coerceAtLeast(1))
        }
        val code = String.format(Locale.ROOT, "%06d", ++counter % 1_000_000)
        active[userId] = ActiveCode(code)
        return code
    }

    override fun revoke(
        userId: UUID,
        code: String,
    ) {
        active[userId]?.let { if (it.code == code) it.voided = true }
    }

    override fun attempt(
        userId: UUID,
        code: String,
        maxAttempts: Int,
    ): Boolean {
        val current = active[userId]
        val matched = current != null && !current.voided && current.code == code
        when {
            current == null || current.voided -> {
                Unit
            }

            matched -> {
                active.remove(userId)
            }

            else -> {
                current.attempts++
                if (current.attempts >= maxAttempts) current.voided = true
            }
        }
        return matched
    }
}

/**
 * 사전 조회 컨트롤러 슬라이스 대역 — 실제 색인을 올리지 않고 고정 질의로 시나리오를 만든다.
 * [disabled] 는 [InMemoryVerificationCodeStore.cooldownArmed] 와 같은 관례의 스위치다 —
 * 다음 호출을 [NoTermCandidateSource] 와 같은 422 로 만든다.
 */
class FakeTermCandidateSource : TermCandidateSource {
    var disabled: Boolean = false

    override fun candidatesFor(query: TermQuery): List<TermCandidate> {
        if (disabled) {
            throw InvalidInputException(NoTermCandidateSource.LOOKUP_DISABLED_MESSAGE)
        }
        return FIXED_CANDIDATES[query.text] ?: emptyList()
    }

    companion object {
        /** 슬라이스 테스트가 아는 유일한 질의 — 계획 §3.6 이 미리 확인해 둔 실측 값과 같다. */
        const val KNOWN_QUERY = "구비서류"

        private val FIXED_CANDIDATES: Map<String, List<TermCandidate>> =
            mapOf(
                KNOWN_QUERY to
                    listOf(
                        TermCandidate(
                            term = "구비서류",
                            easyTerm = "준비할 서류",
                            strategy = ReplaceStrategy.SUBSTITUTE,
                            risk = RiskLevel.NONE,
                            definition = "신청에 필요한 서류",
                            caution = null,
                            tags = listOf("행정"),
                            examples =
                                listOf(
                                    DictionaryExample(
                                        before = "구비서류를 지참하세요",
                                        after = "준비할 서류를 가져오세요",
                                        isGolden = true,
                                    ),
                                ),
                            matchKind = TermMatchKind.EXACT,
                            applicable = true,
                            entryId = 2165,
                        ),
                    ),
            )
    }
}

/**
 * 관리자 판정(어드민 최소, 2.25.0) 대역 — `admin_id`가 [markAdmin]으로 등록된 동안만
 * [isVerifiedAdmin]이 참이다. 실물 `AdminGuard`가 이 대역을 그대로 쓴다 — 슬라이스는
 * 관리자 축 HTTP 배선(403/200)만 잰다.
 */
class InMemoryAdminAccessRepository : AdminAccessRepository {
    private val admins = mutableSetOf<UUID>()
    private val verified = mutableSetOf<UUID>()

    /** 테스트가 이 사용자를 관리자로 만든다. [verifiedEmail]이 거짓이면 미검증 관리자를 흉내 낸다. */
    fun markAdmin(
        userId: UUID,
        verifiedEmail: Boolean = true,
    ) {
        admins += userId
        if (verifiedEmail) verified += userId else verified -= userId
    }

    override fun isVerifiedAdmin(userId: UUID): Boolean = userId in admins && userId in verified

    override fun setIsAdmin(
        userId: UUID,
        isAdmin: Boolean,
    ): Boolean {
        if (isAdmin) admins += userId else admins -= userId
        return true
    }
}

/**
 * 접속기록 삽입 대역 — `InMemoryAdminAccessRepository`와 같은 이유로 슬라이스 조립에
 * 필요하다. [seen]으로 관리자 축 HTTP 테스트가 기록 여부(성공·거절)를 확인할 수 있다.
 */
class InMemoryPersonalDataAccessLogWriter : PersonalDataAccessLogWriter {
    val seen = mutableListOf<PersonalDataAccessLogEntry>()

    override fun insert(entry: PersonalDataAccessLogEntry) {
        seen += entry
    }
}

/**
 * 관리자 워크스페이스 검색 대역(2.25.0) — `AdminWorkspaceController`가 `@WebMvcTest`
 * 슬라이스에 전부 들어가므로 필요하다(`inMemoryAdminAccess`와 같은 이유).
 */
class InMemoryAdminWorkspaceQueryRepository : AdminWorkspaceQueryRepository {
    private data class Row(
        val workspaceId: UUID,
        val ownerId: UUID,
        val ownerEmail: String,
        val name: String,
        val createdAt: Instant,
    )

    private val rows = mutableListOf<Row>()

    fun seed(
        workspaceId: UUID,
        ownerId: UUID,
        ownerEmail: String,
        name: String,
        createdAt: Instant = Instant.EPOCH,
    ) {
        rows += Row(workspaceId, ownerId, ownerEmail, name, createdAt)
    }

    override fun search(
        query: String?,
        page: Int,
        size: Int,
    ): AdminWorkspaceSearchResult {
        val filtered =
            rows.filter { row ->
                query == null ||
                    row.name.contains(query, ignoreCase = true) ||
                    row.ownerEmail.contains(query, ignoreCase = true)
            }
        val offset = (page - 1) * size
        val items = filtered.drop(offset).take(size).map(::toRow)
        return AdminWorkspaceSearchResult(items, filtered.size)
    }

    override fun find(workspaceId: UUID): AdminWorkspaceRow? =
        rows.firstOrNull { it.workspaceId == workspaceId }?.let(::toRow)

    /** 이 슬라이스는 배치 조회 결과를 검사하지 않는다 — 빈 맵이면 목록 요약이 0/0/0으로 그린다. */
    override fun creditBalances(workspaceIds: Collection<UUID>): Map<UUID, AdminCreditBalance> = emptyMap()

    override fun monthUsage(
        workspaceIds: Collection<UUID>,
        from: Instant,
        toExclusive: Instant,
    ): Map<UUID, AdminMonthUsage> = emptyMap()

    private fun toRow(row: Row): AdminWorkspaceRow =
        AdminWorkspaceRow(row.workspaceId, row.ownerId, row.ownerEmail, row.name, row.createdAt)
}

/**
 * 관리자 최근 변환·오류 집계 대역(2.25.0) — 실 DB 집계는 `JdbcAdminConversionQueryRepositoryTest`
 * 가 잰다. 이 슬라이스는 빈 결과로도 HTTP 배선(200·바디 모양)을 잴 수 있다.
 */
class InMemoryAdminConversionQueryRepository : AdminConversionQueryRepository {
    override fun recentForWorkspace(
        workspaceId: UUID,
        limit: Int,
    ): List<AdminConversionRow> = emptyList()

    override fun failureCounts(
        from: Instant,
        toExclusive: Instant,
    ): List<AdminFailureCount> = emptyList()

    override fun recentFailures(
        from: Instant,
        toExclusive: Instant,
        limit: Int,
    ): List<AdminErrorRow> = emptyList()

    override fun providerFailureCounts(
        from: Instant,
        toExclusive: Instant,
    ): List<AdminProviderFailureCount> = emptyList()
}

/** 운영 리포트(U3) 대역 — `AdminUsageController`가 처음으로 이 서비스를 HTTP에 노출한다. */
class InMemoryUsageReportRepository : UsageReportRepository {
    override fun reportRows(
        fromInstant: Instant,
        toExclusiveInstant: Instant,
    ): List<UsageReportRow> = emptyList()
}

/** 공지(어드민 최소, 2.25.0) 대역 — `AdminAnnouncementController`·`AnnouncementController` 공용. */
class InMemoryAnnouncementRepository : AnnouncementRepository {
    private val rows = mutableListOf<Announcement>()

    override fun create(
        id: UUID,
        body: String,
        createdBy: UUID,
        createdAt: Instant,
    ): Announcement {
        val created =
            Announcement(id, body, active = true, createdBy = createdBy, createdAt = createdAt, updatedAt = createdAt)
        rows += created
        return created
    }

    override fun listAll(): List<Announcement> = rows.sortedByDescending { it.createdAt }

    override fun find(id: UUID): Announcement? = rows.firstOrNull { it.id == id }

    override fun update(
        id: UUID,
        body: String?,
        active: Boolean?,
        updatedAt: Instant,
    ): Announcement? {
        val index = rows.indexOfFirst { it.id == id }
        if (index < 0) return null
        val existing = rows[index]
        val updated =
            existing.copy(
                body = body ?: existing.body,
                active = active ?: existing.active,
                updatedAt = updatedAt,
            )
        rows[index] = updated
        return updated
    }

    override fun listActive(limit: Int): List<Announcement> =
        rows.filter { it.active }.sortedByDescending { it.createdAt }.take(limit)
}
