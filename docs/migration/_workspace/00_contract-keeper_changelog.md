# 외부 계약 변경 기록

## 2026-12-14 · 2.58.0 · 관리자 월별 지표 및 처리 우선순위

- G2를 적용했다. [관리자 UX 개선 계획](../../plans/2026-12-14-admin-ux/README.md)에 근거한다.
- 관리자 전용 `GET /admin/metrics`를 추가했다. 선택 월을 포함한 세 달의 지표를 전체 또는 개별 작업공간으로 조회하고, 선택 월의 작업공간 이용량을 페이지로 제공한다.
- 현재 월 집계 기준 시각과 환경 또는 발생일이 미상인 결제 금액을 별도로 반환한다. 작업공간 번호를 생략하면 전체를 조회하고 빈 값은 거절한다.
- `GET /admin/operations`에 선택 중요도 필터와 페이지 분리 전 확인 필요 건수를 추가했다. React는 이전 서버에서 집계를 내려주지 않으면 미상으로 처리한다.
- Kotlin 관리자 계약 테스트와 React `src/api/admin.test.ts`에서 조회 형식과 권한을 검증한다.

## 2026-12-14 · 2.57.0 · 관리자 환불 정산

- G2를 적용했다. [결제 환불과 크레딧 정산 개선 계획](../../plans/2026-12-14-payment-refund-settlement.md)에 근거한다.
- 관리자 전용 `GET /admin/workspaces/{workspace_id}/payments/{id}/refund-preview`를 추가했다. 환불 실행은 기존 요청 필드를 미리보기 확인값으로 받고, 서버 산정 결과와 다르면 409로 응답한다.
- 종료 예정 구독의 새 카드 변경은 409로 거절한다. 이미 시작된 카드 등록은 갱신을 재개하지 않는다.
- Kotlin `AdminBillingController`와 React `src/api/subscriptions.ts`, `PaymentActions.tsx`를 같은 변경에 적용한다. 기존 화면과 함께 배포하면 환불 실행 요청이 거절될 수 있다.
- `AuthenticationCoverageContractTest`와 `TossReachTest`에서 경로, 접근 권한 및 환불 동작을 검증한다.

## 2026-10-07 · 2.51.0 · 관리자 운영 복구

- 근거: G2, [승인된 구현 계획](../../plans/2026-10-07-admin-operations-improvements.md).
- 변경: 처리할 일·메일 확인/재발송·금융 요청 상태·오류 상세 API, 의견 필터,
  금융 조치 가능 여부/감사, 목록 결제·환불 요약, 특정 세금계산서/메일 조회.
- 호환성: 기존 경로와 필드는 보존하며 새 경로·선택 필터·응답 필드를 추가한다.
  기존 금융 관리 요청의 revision은 선택적이며 새 프런트는 확인한 값을 보낸다.
- 영향 검증: AdminMonthlyReachTest, BillingNotificationSchedulerTest,
  JdbcAdminBillingStoreTest, JdbcAdminWorkspaceQueryRepositoryTest,
  FeedbackJoinStorageTest와 React 관리자·API 테스트, 기존 Toss Playwright.
- 통합: Kotlin 실행 담당과 React 실행 담당에 경로·타입·시각·상태 의미를 공유했다.
  Kotlin/React만 대상이며 Python 및 parity 구현은 만들지 않는다.
- 실제 통과 여부와 리뷰 결과: [검증·리뷰 기록](../../reviews/2026-10-07-admin-operations-claude-review.md).

## 2026-10-08 · 2.53.0 · 최신 main 통합

- 읽기 수준 3단계의 계약 2.52.0과 관리자 복구 API를 함께 유지한다.
- 기존 읽기 수준 V46은 변경하지 않고 관리자 복구를 V47로 추가한다.
- 환불 작업이 pending이고 공급자 주문이 manual_review이면 작업 큐도 manual_review/심각도2로 분류한다.
- 기존 계약 스키마와 조치 상태 저장은 유지하며 조회 투영·필터·다음 조치만 보완한다.
- 회귀: JdbcAdminBillingStoreTest, AdminOperationsTab.test.tsx 및 통합 전체 검증.
