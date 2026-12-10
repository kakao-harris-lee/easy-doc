# 실결제 전환 · 마케팅 준비 · 나라장터 등록 — 2026-12-10

운영자 통지(2026-12-10): 토스페이먼츠 카드 거래 심사가 승인되어 빌링(정기결제)을 쓸 수 있게 됐다. 심사용 테스트 계정은 더 필요 없다. 이 문서는 그 뒤에 할 세 가지를 한 곳에 정리한다.

1. Start 정기결제를 `toss_test`에서 `toss_live`로 바꾸는 절차(§2)
2. 유료 판매를 시작하기 위한 마케팅 준비(§3, 문안 초안은 [판매 키트 초안](2026-12-10-b2g-sales-kit-draft.md))
3. 나라장터 등록 절차와 우리가 탈 수 있는 조달 경로(§4)

이 문서는 계획이다. 운영 서버 설정 변경, 라이브 키 주입, 실결제·환불은 이 문서를 쓰면서 수행하지 않았다. 결제 엔진과 출시 관문의 정본은 그대로 [`docs/pilot-runbook.md`](../pilot-runbook.md) 「Production Start 출시 게이트」와 [`2026-10-06-toss-live-release.md`](2026-10-06-toss-live-release.md), [`2026-10-11-paid-release-readiness.md`](2026-10-11-paid-release-readiness.md)다. 여기서는 그 문서들이 "나중"으로 남긴 것 중 지금 닫아야 할 것과 순서만 적는다.

## 1. 확인한 현재 상태 (2026-12-10)

| 항목 | 상태 | 확인 방법 |
|---|---|---|
| 운영 서버 | chaebee.net(115.68.192.50)에서 응답. `/api/health`의 `database`·`queue` 모두 true, `/` 200 | 공인 DNS(`dig @1.1.1.1`)와 `curl --resolve`로 직접 확인 |
| DNS | `easydoc.kr`·`www.easydoc.kr` A 레코드 모두 115.68.192.50 | `dig @1.1.1.1` |
| TLS 인증서 | `CN=easydoc.kr`, 만료 2027-03-11 | `openssl s_client` |
| 운영 이미지와 main | 백엔드 `prod-20261118`(커밋 `1308237f`) 이후 `backend-kotlin/` 변경은 `ClientIpResolver.kt`의 주석뿐이다. 프런트 `prod-20261203-53b45c33` 이후 `frontend/` 변경은 없다. **전환에 재빌드가 필요 없다** | `git diff 1308237f origin/main -- backend-kotlin`, `git diff 53b45c33 origin/main -- frontend` |
| 결제 설정 | 2026-12-03 이관 기록 기준 `EASYDOC_RUNTIME_PROFILE=local`, `toss_test` | **오늘 다시 읽지 못했다**(§6) |
| 실결제 시각 관문 | `LegalSnapshot.EFFECTIVE_AT` = 2026-11-01 00:00 KST. 이미 지났다 | `TossBillingService` |
| 약관 | `terms-2026-11-17` 게시 중. 제9조가 Start 가격·해지·환불 산식을 담는다 | `frontend/src/content/legal/terms-of-service.md` |
| 사업자 표시 | 통신판매업 신고번호·전화번호가 푸터와 약관에 있다 | `frontend/src/config/company.ts` |
| 개인정보처리방침 §4 | **사실과 다르다.** "회사가 국내에서 직접 운영하는 장비", "가비아(이전 예정)"로 적혀 있는데 서비스는 12월 3일에 chaebee.net 서버로 옮겼다 | `frontend/src/content/legal/privacy-policy.md` 100~113행 |
| 분석 도구 | 없다. 방침 §9가 "광고·분석 쿠키를 사용하지 않습니다"라고 적는다 | `frontend/` 검색 |
| 마케팅 수신 동의 | 가입 절차에 항목이 없다 | `frontend/src`, `backend-kotlin` 검색 |

`production` 프로필로 바꿀 때 결제 외에 달라지는 것은 fake 계열 차단뿐이다. `local`·`test`에서만 허용되는 것은 fake LLM provider, `action-guide-fake`·`action-guide-analysis-fake`·`illustration-generation-fake` 프로필, mock 결제, `toss_test`다. 운영은 실제 provider(OpenAI)를 쓰고 fake 프로필을 켜지 않으므로 영향이 없어야 한다. 어긋난 값이 있으면 기동 검증이 실패로 알려 준다.

## 2. 실결제 전환

### 2.1 전환 전에 닫을 것

| # | 항목 | 왜 전환 전인가 | 담당 |
|---|---|---|---|
| B1 | **개인정보처리방침 §4 개정** — 호스팅 수탁자를 실제 사업자로 적고 "직접 운영 장비"·"가비아 이전 예정" 문장을 고친다 | 방침이 "이전 전에 이 절을 개정한 뒤 전환"한다고 약속했는데 이전이 먼저 일어났다. 돈을 받기 시작하면 거래 기록 5년 보존분이 그 서버에 쌓인다. 유료 판매와 판매 자료(§3)가 모두 이 문장에 기대므로 가장 먼저 고친다 | 운영자가 사실 제공(§2.1.1) → 실행 에이전트가 새 방침 버전 PR |
| B2 | **라이브 키와 웹훅** — 빌링 MID의 `live_ck_`·`live_sk_`(API 개별 연동 키, 결제위젯 키 아님), 개발자센터 웹훅 `https://easydoc.kr/api/payments/toss/webhook`에 `PAYMENT_STATUS_CHANGED`·`BILLING_DELETED` 등록 | 키가 없으면 기동 검증이 막는다. 웹훅은 실결제 전에 도달을 확인해야 한다 | 운영자 |
| B3 | **심사 계정과 테스트 결제 데이터 정리** (§2.2 1단계) | 한 프로세스는 한 결제 환경만 처리한다. `toss_live`로 바꾼 뒤에는 테스트 빌링키를 해지할 수 없다. `EASYDOC_PAYMENT_ALLOWED_WORKSPACES`에 값이 남아 있으면 라이브 기동이 막힌다 | 운영자 |
| B4 | **외부 백업 여부 결정** — 지금 백업은 같은 서버의 6시간 주기·7일 보관뿐이다(`POSTGRES_BACKUP_REMOTE_ENABLED` 꺼짐, 2026-10-23 확인) | 실결제 뒤에는 법정 보존 기록이 생긴다. 서버 한 대가 유일한 사본이다. [2026-10-11 계획](2026-10-11-paid-release-readiness.md)이 외부 선행 조건으로 적었다 | 운영자 결정. 추천은 첫 실결제 전에 켜는 것이고, 미루더라도 일반 구매 개방 전에는 켠다 |

카드사 심사는 카드사별로 끝나는 날이 다를 수 있다. 상점관리자에서 모든 카드사가 승인됐는지, 일부만 열렸는지 확인한다. 일부만 열렸으면 사용량 화면의 안내 문구를 손볼지 따로 판단한다.

#### 2.1.1 B1에 필요한 사실 (운영자)

- 서버를 제공하는 호스팅 사업자의 정식 상호와 서비스 이름(가상서버인지 물리서버인지)
- 그 사업자가 자체 스냅샷·백업을 하는지, 한다면 주기와 보관 기간
- 사업자 기술지원이 서버 디스크에 접근할 수 있는 범위와 재위탁 여부
- 데이터센터 위치(국내 여부)
- 같은 서버를 쓰는 다른 서비스의 운영 주체가 운영자 본인뿐인지([`production-runbook.md`](../production-runbook.md) §12의 미확인 항목)

### 2.2 전환 절차 (운영 서버에서 운영자가 실행)

모든 명령은 `deploy@chaebee.net:~/project/easy-doc`에서 세 파일을 함께 쓴다.

```bash
cd ~/project/easy-doc
COMPOSE="-f compose.yml -f compose.pilot.yml -f compose.production.yml"
q() { docker compose $COMPOSE exec -T postgres sh -ec 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -F"|" -c "$1"' sh "$1"; }
```

**0단계 — 현재 값 기록.** 비밀값은 접두사만 본다.

```bash
grep -E '^(EASYDOC_RUNTIME_PROFILE|EASYDOC_WORKER_PROFILES_INCLUDE|EASYDOC_PAYMENT_(PROVIDER|MOCK_ENABLED|PURCHASE_ENABLED|AUTO_CHARGE_ENABLED)|BACKEND_IMAGE|FRONTEND_IMAGE)=' .env
grep -c '^EASYDOC_PAYMENT_ALLOWED_WORKSPACES=.' .env    # 1이면 심사 작업 공간이 남아 있다
sed -n 's/^\(EASYDOC_TOSS_\(CLIENT\|SECRET\)_KEY\)=\(.\{8\}\).*/\1 \3/p' .env    # test_ck_ / test_sk_
```

**1단계 — 테스트 데이터 정리(아직 `toss_test`인 상태에서).**

1. 심사 계정(`toss-review@easydoc.kr`)으로 로그인해 사용량 화면에서 「구독 갱신 중단」을 누른다. worker가 다음 주기(60초 간격)에 테스트 빌링키를 해지하고 구독을 만료시킨다. 11월 18일 기록으로는 이 계정에 주기가 끝난 `toss_test` Start 구독이 `active`로 남아 있었다.
2. 아래 조회로 남은 테스트 결제 상태를 확인한다. 기대값은 `toss_test`의 `active`·`canceling` 구독 0건, 세션은 `needs_card`·`revoked`뿐이고 `cleanup_pending`이 false, 진행 중 주문 0건이다.
3. 심사 계정을 계정 설정에서 탈퇴시킨다. 테스트 결제 기록은 보존 대상(`toss_live`)이 아니므로 계정과 함께 지워진다. 활성 구독이 남아 있으면 탈퇴가 409로 막히므로 1번이 먼저다.
4. 운영자 본인 계정에 테스트 구독이 있으면 같은 방법으로 갱신을 중단한다. 계정은 지우지 않는다.

```bash
q "select provider, status, count(*) from workspace_subscriptions group by 1,2 order by 1,2"
q "select environment, state, cleanup_pending, count(*) from toss_billing_sessions group by 1,2,3 order by 1,2"
q "select environment, kind, status, count(*) from toss_billing_orders group by 1,2,3 order by 1,2,3"
q "select state, count(*) from conversion_jobs group by 1"    # 진행 중 변환이 없는 시각에 전환한다
```

**2단계 — 백업.**

```bash
ts=$(date -u +%Y%m%dT%H%M%SZ)
docker compose $COMPOSE exec -T postgres sh -ec 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' \
  > backups/postgres/pre-golive-$ts.dump
sha256sum backups/postgres/pre-golive-$ts.dump | tee backups/postgres/pre-golive-$ts.dump.sha256
cp -p .env .env.bak-$ts
```

**3단계 — 구매를 닫은 채 라이브로 기동.** `.env`에서 아래 줄을 바꾼다. 프로필 두 줄은 반드시 함께 바꾼다.

```dotenv
EASYDOC_RUNTIME_PROFILE=production
EASYDOC_WORKER_PROFILES_INCLUDE=production
EASYDOC_PAYMENT_PROVIDER=toss_live
EASYDOC_PAYMENT_MOCK_ENABLED=false
EASYDOC_PAYMENT_PURCHASE_ENABLED=false
EASYDOC_PAYMENT_AUTO_CHARGE_ENABLED=false
EASYDOC_PAYMENT_ALLOWED_WORKSPACES=
EASYDOC_TOSS_CLIENT_KEY=<live_ck_…>
EASYDOC_TOSS_SECRET_KEY=<live_sk_…>
```

```bash
docker compose $COMPOSE config --quiet
docker compose $COMPOSE up -d --wait backend-api backend-worker
docker compose $COMPOSE ps
curl -s https://easydoc.kr/api/health
docker inspect easy-doc-backend-api-1 --format '{{join .Args " "}}'       # …active=api,production
docker compose $COMPOSE logs --since=5m backend-api backend-worker | grep -c ' ERROR '
```

`up --wait`가 실패하면 로그의 설정 검증 메시지를 읽고, 바로 고칠 수 없으면 `.env.bak-$ts`를 되돌려 같은 `up` 명령을 다시 실행한다. 아직 라이브 거래가 없는 이 시점에만 허용되는 되돌림이다. 프런트 이미지는 건드리지 않는다. 구매 가능 여부는 서버 응답으로 결정되므로 화면은 "구독 서비스 준비 중"으로 남는다.

이 상태에서 확인한다.

- 토스 개발자센터에서 웹훅 테스트 전송 또는 등록 확인. 서버가 응답하고 결제 상태가 바뀌지 않는다.
- 카드 등록 콜백 `https://easydoc.kr/api/payments/toss/billing/callback`이 밖에서 도달한다.
- 거래 알림 메일이 실제로 도착한다(SMTP).

**4단계 — 구매를 열고 운영자가 첫 실결제.** 두 플래그를 `true`로 바꾸고 같은 `up -d --wait` 명령을 실행한다. `toss_live`에서는 허용 목록이 없으므로 이 순간부터 모든 로그인 사용자가 살 수 있다. 사용자가 적은 시각에 연다.

운영자가 본인 카드로 Start 99,000원을 결제하고 [출시 게이트](../pilot-runbook.md)의 마지막 네 항목을 대조한다. 승인 시각, 구독 기간, 50크레딧 지급, 원장, 카드 영수증, 알림 메일을 본 뒤 같은 거래를 관리자 결제 관리에서 환불하고 환불 결과, 크레딧 회수, 갱신 중단, 알림을 본다. 에이전트는 실결제와 환불을 실행하지 않는다.

**5단계 — 감시.** 첫 유료 고객의 첫 갱신(승인일 + 1개월)까지 미확정 주문, 재시도, 알림 상태를 본다. 결과가 불명확하면 새 주문을 만들지 않고 기존 주문을 조회한다.

### 2.3 장애 대응

라이브 거래가 생긴 뒤에는 `toss_test`·`stub`·이전 프로필로 되돌리지 않는다. 신규 구매만 멈추려면 `EASYDOC_PAYMENT_PURCHASE_ENABLED=false`, 갱신 청구만 멈추려면 `EASYDOC_PAYMENT_AUTO_CHARGE_ENABLED=false`로 바꾸고 `up -d`한다. 두 플래그를 꺼도 조회·환불·카드 삭제는 유지된다. 나머지는 [2026-10-06 문서](2026-10-06-toss-live-release.md) 「장애 대응」을 따른다.

### 2.4 전환 뒤 저장소 정리 (별도 PR)

- `ops/toss-billing-review/`(심사 자료 캡처·PPT·심사 계정 비밀번호 재설정) 제거. 심사 계정이 사라지면 쓸 곳이 없다. 저장소 루트의 미추적 `final/`(운영자가 찍은 제출본)은 운영자가 보관 위치를 정한다.
- [`docs/pilot-runbook.md`](../pilot-runbook.md) 프로필 표의 "출시 전 파일럿(현재)"와 [`docs/production-runbook.md`](../production-runbook.md) 도입부("지금 서비스는 다른 호스트에서 돌고")를 현재 상태로 고친다.
- 전환 결과(시각, 이미지, 확인 항목, 첫 실결제·환불 대조)를 `docs/reports/`에 기록한다.
- `toss_test` 코드 경로와 E2E는 그대로 둔다. 로컬·자동화 검증이 쓴다([2026-10-26 설계](../superpowers/specs/2026-10-26-production-start-billing-design.md) 확정 요구사항 5).

### 2.5 유료 운영으로 넘어가며 다시 볼 것

- **메일 발송.** 지금은 다음(Daum) 소비자 메일 계정의 SMTP다([실행서](../pilot-runbook.md) 전제). 결제 알림이 고객에게 나가기 시작하면 발송 한도와 스팸 분류가 문제가 된다. SES 전환 시점을 정한다.
- **원가 재확인.** [가격 문서](2026-09-13-service-pricing.md)가 30일 운영 원장으로 크레딧당 원가와 재변환 비중을 다시 보기로 했다. 첫 유료 고객 뒤 30일에 한다.
- **인증서.** 2027-03-11 만료. 2월에 갱신한다.

## 3. 마케팅 준비

### 3.1 지금 팔 수 있는 것

| 항목 | 내용 |
|---|---|
| 상품 | Start 월 99,000원(VAT 포함), 월 50크레딧(공백 포함 원문 5만 자, 약 25쪽). Basic·Pro는 팔지 않는다 |
| 결제 | 신용·체크카드 월 정기결제. 증빙은 카드매출전표. 세금계산서, 계좌이체, 연간 선결제, 후불은 없다 |
| 체험 | 가입과 휴대폰 인증 뒤 5크레딧, 한 달 |
| 입력·출력 | 붙여넣기·DOCX·HWPX·PDF, 한 번에 20,000자, 10MB. DOCX·HWPX는 같은 형식으로, 나머지는 TXT로 받는다 |
| 데이터 | 30일 뒤 자동 삭제, 저장 암호화(AES-256-GCM), 본문은 해외 AI(OpenAI)로 전송, 개인정보가 든 문서는 금지 |
| 없는 것 | CSAP·GS 인증, 팀 계정, 기관 단위 관리, 당사자 감수 |

### 3.2 이미 정해진 표현 규칙

- "법으로 의무화"라고 쓰지 않는다. 발달장애인법 제10조와 조례·평가 지표에 근거가 있다고 쓴다([master-plan](../master-plan.md) §1.2).
- 정확도 우위, 의미 완전 보존, 시간 절감 수치를 광고하지 않는다. 측정한 적이 없다([2026-10-20 계획](2026-10-20-seo-discovery.md)).
- 결과는 초안이고 사람이 확인해야 한다는 고지를 뺀 자료를 만들지 않는다.
- 전문 제작 기관과 당사자 감수의 대체재가 아니라 일상 안내문 영역의 보완재라고 쓴다(master-plan §1.1).
- 사이트 문구의 독자는 넓게 유지한다(2026-10-07 결정 "누구나"). 기관을 겨냥한 말은 기관용 자료와 기관용 페이지에만 쓴다.

### 3.3 법적 제약 — 광고성 정보 전송

전자우편·문자·팩스로 영리 목적 광고를 보내려면 받는 사람의 사전 동의가 있어야 한다(정보통신망법 제50조). 지금 가입 절차에는 마케팅 수신 동의가 없으므로 **기존 가입자에게 판촉 메일을 보낼 수 없다.** 기관 대표 메일이나 담당자 업무 메일로 보내는 제안 메일도 같은 규율을 받을 수 있다. 그래서 첫 접촉은 우편, 전화, 대면, 문의 응대로 하고 메일은 상대가 자료를 요청했을 때 보낸다. 기관 대상 제안 메일의 허용 범위는 법률 자문으로 확정한다(미확인).

마케팅 수신 동의 항목을 가입 절차에 넣을지는 §3.7의 결정 사항이다. 넣으면 약관 동의 화면, 계약 파일, 방침이 함께 바뀐다([가입 동의 계획](2026-09-10-signup-consent.md)이 자리를 남겨 두었다).

### 3.4 첫 고객군 (추천)

master-plan §2의 1단계는 소액 구매가 가능한 기관이다. 월 99,000원은 부서 법인카드로 결제할 수 있는 크기다. 구매 결정이 빠른 순서로 접촉한다.

1. **안내문을 직접 쉽게 써야 하는 복지 현장** — 발달장애인지원센터, 장애인복지관, 종합사회복지관, 장애인 단체. 필요가 분명하고 결재선이 짧다.
2. **쉬운 글 관련 조례가 있는 지자체의 장애인복지·홍보·민원 부서.** 조례 보유 지자체 목록은 자치법규정보시스템에서 직접 검색해 만든다. 이 문서는 어느 지자체에 조례가 있는지 확인하지 않았다.
3. **학교와 교육지원청** — 가정통신문.
4. 검색으로 들어오는 일반 이용자. 따로 접촉하지 않고 사이트와 가이드가 받는다.

첫 사례는 제주에서 만든다. 사업장이 제주에 있어 대면이 가능하고, 사례가 하나 있어야 다른 지역 기관에 보여 줄 것이 생긴다.

### 3.5 준비물

| # | 자산 | 상태 | 담당 |
|---|---|---|---|
| M1 | 서비스 소개서 1쪽, 기관 도입 FAQ, 견적서 항목 | [초안 작성](2026-12-10-b2g-sales-kit-draft.md). 운영자 문안 확인 필요 | 세션 모델 초안 → 운영자 확정 |
| M2 | 소개서 PDF(인쇄·첨부용) | M1 확정 뒤 제작 | 에이전트 |
| M3 | 사이트 「기관 도입 안내」 페이지 — 구매 방법, 증빙, 데이터 처리, 견적 문의 | 없음. M1 문안 확정과 B1(방침 개정) 뒤 구현 | 실행 에이전트(프런트) |
| M4 | 제출 서류 묶음 — 사업자등록증, 통장 사본, 통신판매업 신고증, 견적서 | 운영자 보유 서류 | 운영자 |
| M5 | 접촉 대상 목록 — 제주 10곳, 전국 복지 현장·조례 지자체 40곳 | 없음 | 에이전트가 공개 자료로 초안 → 운영자 검토 |
| M6 | 유입·전환 측정 — 방문은 구글 서치 콘솔·네이버 서치어드바이저(2026-10-02 등록), 가입 뒤는 DB 집계(가입 → 휴대폰 인증 → 첫 변환 → 구독) | 검색 도구는 등록됨. DB 집계 질의는 없음 | 실행 에이전트 |
| M7 | 읽을거리 — 쉬운 글이 무엇인지, 근거 법령과 조례, 안내문을 쉽게 쓰는 법 | 없음. 게시 채널은 §3.7 결정 | 운영자 결정 뒤 |

M6에서 제3자 분석 스크립트는 넣지 않는 것을 추천한다. 방침 §9가 분석 도구를 쓰지 않는다고 적고 있어 넣으려면 방침 개정이 따라오고, 지금 규모에서는 검색 도구와 DB 집계로 충분하다.

### 3.6 순서 (추천)

| 주 | 할 일 |
|---|---|
| 1주 | B1 방침 개정, 실결제 전환(§2), M1 문안 확정, 나라장터 등록 신청(§4) |
| 2주 | M2 소개서 PDF, M3 기관 도입 안내 페이지 배포, M4 서류 묶음, M5 목록 |
| 3주 | 제주 기관 5곳 전화·방문, 전국 목록에 우편 발송 |
| 4주 | M6 집계 확인, 문의 내용으로 FAQ와 문안 보완, 다음 달 계획 |

### 3.7 운영자가 정할 것

| 결정 | 추천 | 이유 |
|---|---|---|
| 기관이 연간 선결제나 세금계산서를 요구할 때 | 지금은 "월 카드 결제와 카드매출전표만"으로 답하고 요구 건수를 기록한다. 세 곳 이상에서 막히면 연간 결제 구현을 계획한다 | 2026-09-12에 카드 전용으로 정했다. 수요를 확인하기 전에 되돌리지 않는다 |
| 광고비(네이버 검색광고 등) | 첫 달은 쓰지 않는다 | 전환 측정(M6)이 없는 상태의 광고비는 판단 근거를 남기지 못한다 |
| 읽을거리 게시 채널 | 사이트의 `/guide` 아래에 둔다 | 검색 유입이 서비스 도메인에 쌓인다. 외부 블로그는 그다음이다 |
| 마케팅 수신 동의 항목 추가 | 기관 도입 안내 페이지와 같은 시기에 넣는다 | 동의를 받기 시작한 날부터의 가입자에게만 보낼 수 있다. 늦을수록 대상이 준다 |
| Basic·Pro 판매 시점 | 첫 유료 고객 30일 원가 확인 뒤(§2.5) | [가격 문서](2026-09-13-service-pricing.md)의 원가 방어선이 운영 수치를 기다리고 있다 |
