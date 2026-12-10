# 실결제 전환 · 마케팅 준비 — 2026-12-10

운영자 통지(2026-12-10): 토스페이먼츠 카드 거래 심사가 승인되어 빌링(정기결제)을 쓸 수 있게 됐다. 심사용 테스트 계정은 더 필요 없다. 이 문서는 그 뒤에 할 두 가지를 한 곳에 정리한다.

1. Start 정기결제를 `toss_test`에서 `toss_live`로 바꾸는 절차(§2)
2. 유료 판매를 시작하기 위한 마케팅 준비(§3, 문안 초안은 [판매 키트 초안](2026-12-10-b2g-sales-kit-draft.md))

나라장터 등록은 조사했으나 운영자 결정으로 진행하지 않는다(§4).

이 문서는 계획이다. 운영 서버 설정 변경, 라이브 키 주입, 실결제·환불은 이 문서를 쓰면서 수행하지 않았다. 결제 엔진과 출시 관문의 정본은 그대로 [`docs/pilot-runbook.md`](../pilot-runbook.md) 「Production Start 출시 게이트」와 [`2026-10-06-toss-live-release.md`](2026-10-06-toss-live-release.md), [`2026-10-11-paid-release-readiness.md`](2026-10-11-paid-release-readiness.md)다. 여기서는 그 문서들이 "나중"으로 남긴 것 중 지금 닫아야 할 것과 순서만 적는다.

## 1. 확인한 현재 상태 (2026-12-10)

| 항목 | 상태 | 확인 방법 |
|---|---|---|
| 운영 서버 | chaebee.net(115.68.192.50)에서 응답. `/api/health`의 `database`·`queue` 모두 true, `/` 200 | 공인 DNS(`dig @1.1.1.1`)와 `curl --resolve`로 직접 확인 |
| DNS | `easydoc.kr`·`www.easydoc.kr` A 레코드 모두 115.68.192.50 | `dig @1.1.1.1` |
| TLS 인증서 | `CN=easydoc.kr`, 만료 2027-03-11 | `openssl s_client` |
| 운영 이미지와 main | 2026-12-10 13:56 KST 배포로 운영 이미지는 main `2696bf6a`에서 만든 `easy-doc-backend:prod-20261210-2696bf6a`·`easy-doc-frontend:prod-20261210-2696bf6a`다. **결제 전환에는 재빌드가 필요 없다** | 서버 `docker compose ps`, 이미지 안의 방침 스냅샷과 화면 번들 대조 |
| 결제 설정 | `EASYDOC_RUNTIME_PROFILE=local`, worker 프로필 `local,illustration-suggestion-fake`, `toss_test`, 구매·자동청구 꺼짐, 허용 목록에 값이 남아 있다. 컨테이너 5개 정상, Flyway V51 | 2026-12-10 운영자의 배포 지시 뒤 서버 `.env`의 비밀값이 아닌 줄과 컨테이너 상태를 읽었다 |
| 실결제 시각 관문 | `LegalSnapshot.EFFECTIVE_AT` = 2026-11-01 00:00 KST. 이미 지났다 | `TossBillingService` |
| 약관 | `terms-2026-11-17` 게시 중. 제9조가 Start 가격·해지·환불 산식을 담는다 | `frontend/src/content/legal/terms-of-service.md` |
| 사업자 표시 | 통신판매업 신고번호·전화번호가 푸터와 약관에 있다 | `frontend/src/config/company.ts` |
| 개인정보처리방침 §4 | 2026-12-10 오전까지 "회사가 국내에서 직접 운영하는 장비", "가비아(이전 예정)"로 적혀 사실과 달랐다. `privacy-2026-12-11`로 정정해(PR #236) 같은 날 배포했다 | 공개 주소의 `/privacy` 번들, 백엔드 이미지 안의 `legal/privacy-2026-12-11.md`(화면 원본과 바이트 동일) |
| 분석 도구 | 없다. 방침 §9가 "광고·분석 쿠키를 사용하지 않습니다"라고 적는다 | `frontend/` 검색 |
| 마케팅 수신 동의 | 가입 절차에 항목이 없다 | `frontend/src`, `backend-kotlin` 검색 |

`production` 프로필로 바꿀 때 결제 외에 달라지는 것은 fake 계열 차단뿐이다. `local`·`test`에서만 허용되는 것은 fake LLM provider, `action-guide-fake`·`action-guide-analysis-fake`·`illustration-generation-fake` 프로필, mock 결제, `toss_test`다. 운영은 변환에 실제 provider(OpenAI)를 쓴다. fake 프로필은 `illustration-suggestion-fake` 하나를 켜고 있다(그림 제안 무료 테스트, [파일럿 실행서](../pilot-runbook.md) 「문맥 기반 그림 무료 테스트」). 이 프로필은 `production`에서 막히지 않고, 전환 때 worker 프로필 줄에 그대로 남겨야 한다(§2.2 3단계). 어긋난 값이 있으면 기동 검증이 실패로 알려 준다.

## 2. 실결제 전환

### 2.1 전환 전에 닫을 것

| # | 항목 | 왜 전환 전인가 | 담당 |
|---|---|---|---|
| B1 | **개인정보처리방침 §4 개정** — 호스팅 수탁자를 실제 사업자로 적고 "직접 운영 장비"·"가비아 이전 예정" 문장을 고친다 | 방침이 "이전 전에 이 절을 개정한 뒤 전환"한다고 약속했는데 이전이 먼저 일어났다. 돈을 받기 시작하면 거래 기록 5년 보존분이 그 서버에 쌓인다. 유료 판매와 판매 자료(§3)가 모두 이 문장에 기대므로 가장 먼저 고친다 | 사실 확인 완료(§2.1.1). 새 판 `privacy-2026-12-11`은 PR #236이다(2026-12-10 머지, 배포 전). 프런트 문안, 백엔드 스냅샷 `legal/privacy-2026-12-11.md`, `LegalSnapshot.PRIVACY_VERSIONS`를 함께 바꾼다. 셋 중 하나라도 빠지면 결제 동의 증빙이 종전 판을 담거나 불완전해진다. 이미 하고 있는 처리를 사실대로 바로잡는 정정이라 방침 §10의 단서에 따라 7일 공고 없이 시행한다. 새 판의 시행 시각은 12월 11일 00:00 KST다. 백엔드는 동의 시각에 시행 중인 판을 증빙에 넣으므로, 그 시각 전에 실결제 동의가 들어오면 화면은 새 문안인데 증빙에는 종전 판이 들어간다. 증빙은 `toss_live` 결제 동의에서만 만들어지므로 구매가 닫혀 있는 동안의 배포는 어긋남을 만들지 않는다. 운영자 지시로 2026-12-10에 배포했다. **구매 개방(§2.2 4단계)은 12월 11일 00:00 KST 이후에 한다** |
| B2 | **라이브 키와 웹훅** — 빌링 MID의 `live_ck_`·`live_sk_`(API 개별 연동 키, 결제위젯 키 아님), 개발자센터 웹훅 `https://easydoc.kr/api/payments/toss/webhook`에 `PAYMENT_STATUS_CHANGED`·`BILLING_DELETED` 등록 | 키가 없으면 기동 검증이 막는다. 웹훅은 실결제 전에 도달을 확인해야 한다 | 운영자 |
| B3 | **심사 계정과 테스트 결제 데이터 정리** (§2.2 1단계) | 한 프로세스는 한 결제 환경만 처리한다. `toss_live`로 바꾼 뒤에는 테스트 빌링키를 해지할 수 없다. `EASYDOC_PAYMENT_ALLOWED_WORKSPACES`에 값이 남아 있으면 라이브 기동이 막힌다 | 운영자. 2026-12-10 조회로는 해지할 테스트 빌링키가 남아 있지 않다(§2.2 1단계) |
| B4 | **외부 백업 여부 결정** — 지금 백업은 같은 서버의 6시간 주기·7일 보관뿐이다. 지금 서버 `.env`에 `POSTGRES_BACKUP_REMOTE_ENABLED` 줄이 없어 원격 백업은 꺼져 있다(2026-12-10 확인) | 실결제 뒤에는 법정 보존 기록이 생긴다. 호스팅 사업자 쪽 백업·스냅샷도 신청하지 않았으므로(§2.1.1) 가상서버 한 대가 유일한 사본이다. [2026-10-11 계획](2026-10-11-paid-release-readiness.md)이 외부 선행 조건으로 적었다 | 운영자 결정. 추천은 첫 실결제 전에 켜는 것이고, 미루더라도 일반 구매 개방 전에는 켠다. 켜면 방침 §3.2·§4와 판매 키트의 "백업본은 같은 서버 안에" 문장이 틀리게 되므로 **켜기 전에 방침을 새 판으로 고친다.** 보관처가 해외 사업자이면 §4의 「위 수탁자는 국내 사업자입니다 — 이 경로에는 국외이전이 없습니다」 문장까지 고쳐야 하므로 국내 보관처를 추천한다([2026-10-11 계획](2026-10-11-paid-release-readiness.md)의 같은 조건) |

카드사 심사는 카드사별로 끝나는 날이 다를 수 있다. 상점관리자에서 모든 카드사가 승인됐는지, 일부만 열렸는지 확인한다. 일부만 열렸으면 사용량 화면의 안내 문구를 손볼지 따로 판단한다.

#### 2.1.1 B1의 근거 사실 (2026-12-10 확인)

| 사실 | 값 | 출처 |
|---|---|---|
| 호스팅 사업자 | 주식회사 스마일서브, 서비스 이름 iwinv(가상서버) | 운영자 통지, iwinv 누리집 하단 사업자 정보 |
| 서버 소재지 | 사업자가 공개한 소재지는 서울 금천구 가산동 데이터센터. 가용영역별 실제 위치는 확인하지 못했다 | iwinv 누리집 |
| 사업자의 백업·스냅샷 | 가상서버 기본 제공 백업은 없다. 스냅샷·DR 백업은 유료 부가서비스이고 **우리는 신청하지 않았다** | iwinv 상품 안내, 운영자 답변 |
| 기술지원의 접근 | 고객이 신청한 경우에 이루어진다(사업자 약관 제21조·제26조) | iwinv 이용약관 |
| 재위탁 | 사업자 방침(2026-03-17 개정)의 위탁 목록에 서버 인프라 운영 위탁은 없다. 없다고 사업자가 명시한 것은 아니다 | iwinv 개인정보처리방침 |
| 서버 접근자 | 운영자 본인뿐이다. 같은 장비에서 운영자의 chaebee.net을 한동안 함께 운영한다 | 운영자 답변 |

[`production-runbook.md`](../production-runbook.md) §12의 "이 서버에 다른 사용자가 몇 명 있는지"는 이것으로 닫힌다(운영자 1인). 같은 장비를 함께 쓴다는 사실은 방침에 적지 않았다. 위탁도 제3자 제공도 아니고, 접근자가 한 명이라는 사실을 방침 §4에 적는 것으로 충분하다고 보았다.

### 2.2 전환 절차 (운영 서버에서 운영자가 실행)

모든 명령은 `deploy@chaebee.net:~/project/easy-doc`에서 세 파일을 함께 쓴다.

```bash
cd ~/project/easy-doc
COMPOSE="-f compose.yml -f compose.pilot.yml -f compose.production.yml"
q() { docker compose $COMPOSE exec -T postgres sh -ec 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -F"|" -c "$1"' sh "$1"; }
```

**0단계 — 현재 값 기록.** 비밀값은 접두사만 본다.

```bash
grep -E '^(EASYDOC_RUNTIME_PROFILE|EASYDOC_WORKER_PROFILES_INCLUDE|EASYDOC_PAYMENT_(PROVIDER|MOCK_ENABLED|PURCHASE_ENABLED|AUTO_CHARGE_ENABLED)|BACKEND_IMAGE|FRONTEND_IMAGE|POSTGRES_BACKUP_REMOTE_ENABLED)=' .env
grep -c '^EASYDOC_PAYMENT_ALLOWED_WORKSPACES=.' .env    # 1이면 심사 작업 공간이 남아 있다
sed -n 's/^\(EASYDOC_TOSS_\(CLIENT\|SECRET\)_KEY\)=\(.\{8\}\).*/\1 \3/p' .env    # test_ck_ / test_sk_
```

**1단계 — 테스트 데이터 정리(아직 `toss_test`인 상태에서).**

2026-12-10 14시(KST) 조회 결과는 이렇다. 구독은 심사 작업 공간의 `toss_test` 1건이고 `expired`다. 세션은 같은 작업 공간의 1건으로 `authorizing`(카드 등록 창을 열기만 하고 마치지 않은 상태, 12월 8일에 만료)이고 카드 키가 없다. 주문은 `toss_test`의 결제 완료 1건뿐이다. 그래서 아래 1번과 4번은 할 일이 없고 해지할 테스트 빌링키도 없다. 남은 일은 3번(심사 계정 탈퇴)과 허용 목록 비우기(3단계)다. `toss_test` 세션 행이 있는 작업 공간은 심사 작업 공간 하나뿐이라 운영자 본인 작업 공간에서 첫 실결제를 할 수 있다. 전환 직전에 아래 조회를 다시 돌려 그대로인지 확인한다.

남은 `toss_test` 주문 1건은 결제가 끝난 것이지만 그대로 두고 전환하면 안 된다. worker의 후보 조회는 `paid`인 charge·renewal 주문도 집는다(`JdbcTossBillingStore.candidates`). 이 행이 전환 뒤에도 남아 있으면 라이브 worker가 결제 환경이 달라 처리하지 않고, 재시도 간격(기본 30초)마다 집었다가 미루기를 되풀이한다(`TossBillingService.deferClaimedOrder`). 외부 호출은 없고 쓸데없는 쓰기만 생긴다. 그래서 3번 탈퇴를 전환 전에 하고, 주문 행이 작업 공간과 함께 지워졌는지 2번 조회로 확인한다.

1. 심사 계정(`toss-review@easydoc.kr`)으로 로그인해 사용량 화면에서 「구독 갱신 중단」을 누른다. worker가 다음 주기(60초 간격)에 테스트 빌링키를 해지하고 구독을 만료시킨다. 11월 18일 기록으로는 이 계정에 주기가 끝난 `toss_test` Start 구독이 `active`로 남아 있었다.
2. 아래 조회로 남은 테스트 결제 상태를 확인한다. 기대값은 `toss_test`의 `active`·`canceling` 구독 0건, 세션은 `needs_card`·`revoked`이거나 카드 키가 없는 `authorizing`이고 `cleanup_pending`이 false, 진행 중 주문 0건이다.
3. 심사 계정의 세션이 `revoked`가 됐거나 카드 키가 없는 것을 2번에서 본 뒤에 계정 설정에서 탈퇴시킨다. 테스트 결제 기록은 보존 대상(`toss_live`)이 아니므로 계정과 함께 지워진다. 순서를 지키는 이유는 탈퇴 가드(`BillingDeletionGuard`)가 `toss_test` 세션을 보지 않기 때문이다. 구독이 `active`만 아니면 테스트 빌링키가 살아 있어도 탈퇴가 통과하고, 그 키는 토스에 남는다.
4. 운영자 본인 계정에 테스트 구독이 있으면 같은 방법으로 갱신을 중단한다. 계정은 지우지 않는다.

**`toss_test` 세션 행이 남은 작업 공간에서는 라이브 카드 등록을 시작할 수 없다.** 카드 등록은 작업 공간의 이전 세션이 다른 결제 환경이면 409 「결제 환경이 일치하지 않습니다」로 거절한다(`BillingRegistrationValidation.kt`의 `validatePreviousSession`). 해지가 끝난 `revoked` 행도 행 자체는 남고, 세션 행은 작업 공간이나 계정을 지울 때만 사라진다. 그래서 아래 마지막 조회에 나온 작업 공간은 전환 뒤 구매 화면에서 막힌다. 4단계의 첫 실결제는 이 목록에 없는 작업 공간에서 한다. 운영자 계정의 작업 공간이 목록에 있으면 새 작업 공간을 만들어 거기서 결제한다. 세션 행을 SQL로 직접 지우지 않는다.

```bash
q "select provider, status, count(*) from workspace_subscriptions group by 1,2 order by 1,2"
q "select environment, state, cleanup_pending, count(*) from toss_billing_sessions group by 1,2,3 order by 1,2"
q "select environment, kind, status, count(*) from toss_billing_orders group by 1,2,3 order by 1,2,3"
q "select state, count(*) from conversion_jobs group by 1"    # 진행 중 변환이 없는 시각에 전환한다
q "select workspace_id, state, key_fingerprint is not null as has_key from toss_billing_sessions where environment='toss_test' order by 1"    # 전환 뒤 라이브 구매가 막히는 작업 공간. has_key가 t이면 테스트 빌링키가 아직 있다
```

**2단계 — 백업.**

```bash
ts=$(date -u +%Y%m%dT%H%M%SZ)
docker compose $COMPOSE exec -T postgres sh -ec 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' \
  > backups/postgres/pre-golive-$ts.dump
sha256sum backups/postgres/pre-golive-$ts.dump | tee backups/postgres/pre-golive-$ts.dump.sha256
cp -p .env .env.bak-$ts
```

**3단계 — 구매를 닫은 채 라이브로 기동.** `.env`에서 아래 줄을 바꾼다. 프로필 두 줄은 반드시 함께 바꾼다. [출시 게이트](../pilot-runbook.md)는 두 구매 플래그가 `true`일 것을 요구하는데, 여기서는 그 항목을 4단계로 미룬다. 기동 검증은 두 플래그를 보지 않으므로 `false`인 채로도 라이브 기동은 통과한다.

```dotenv
EASYDOC_RUNTIME_PROFILE=production
EASYDOC_WORKER_PROFILES_INCLUDE=production,illustration-suggestion-fake
EASYDOC_PAYMENT_PROVIDER=toss_live
EASYDOC_PAYMENT_MOCK_ENABLED=false
EASYDOC_PAYMENT_PURCHASE_ENABLED=false
EASYDOC_PAYMENT_AUTO_CHARGE_ENABLED=false
EASYDOC_PAYMENT_ALLOWED_WORKSPACES=
EASYDOC_TOSS_CLIENT_KEY=<live_ck_…>
EASYDOC_TOSS_SECRET_KEY=<live_sk_…>
```

worker 프로필 줄은 `local`만 `production`으로 바꾸고 나머지 항목은 그대로 둔다. 2026-12-10 서버 값은 `local,illustration-suggestion-fake`이고 그림 제안 무료 테스트가 켜져 있다(`EASYDOC_ILLUSTRATION_SUGGESTIONS_ENABLED=true`, `EASYDOC_ILLUSTRATION_SUGGESTIONS_WORKER_ENABLED=true`, 단가 0). `illustration-suggestion-fake`를 빼면 worker가 실제 provider 구성으로 뜨려다가 단가 0을 거부해 기동에 실패한다(`IllustrationSuggestionConfiguration.kt`의 `ProviderIllustrationSuggestionWorkerConfiguration`). 유료 서비스에서 이 테스트를 끄려면 두 토글을 `false`로 바꾸고 프로필에서 빼는데, 그것은 운영자가 따로 정한다.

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

운영자가 `toss_test` 세션 이력이 없는 작업 공간(1단계 마지막 조회)에서 본인 카드로 Start 99,000원을 결제하고 [출시 게이트](../pilot-runbook.md)의 실결제·환불 두 항목을 대조한다. 콜백 도달 항목은 3단계에서, 첫 갱신 관찰 항목은 5단계에서 본다. 승인 시각, 구독 기간, 50크레딧 지급, 원장, 카드 영수증, 알림 메일을 본 뒤 같은 거래를 관리자 결제 관리에서 환불하고 환불 결과, 크레딧 회수, 갱신 중단, 알림을 본다. 에이전트는 실결제와 환불을 실행하지 않는다.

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
- **테스트 결제 이력이 있는 작업 공간.** 전환 뒤에도 `toss_test` 세션 행이 남은 작업 공간은 라이브 구매가 막힌다(§2.2 1단계). 그 목록에 운영자·심사 계정이 아닌 작업 공간이 있으면 안내하거나 정리할 경로를 정한다. 제품을 고친다면 카드 키가 남지 않은 다른 환경의 세션을 새 등록이 대체하게 하는 변경이고, 결제 경로라 별도 설계와 리뷰가 필요하다.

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
| 1주 | B1 방침 개정, 실결제 전환(§2), M1 문안 확정 |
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

## 4. 나라장터 — 진행하지 않는다 (2026-12-10 운영자 결정)

처음 물음은 나라장터에 웹 서비스를 광고할 수 있는가였다. 조사에서 광고 상품은 찾지 못했다. 기관 담당자에게 서비스가 보이는 길로 확인한 것은 쇼핑몰 등재뿐이고, 등재는 계약 절차다. 디지털서비스몰은 CSAP 인증서를, 상용 소프트웨어 다수공급자 계약은 GS 인증을 요구하고, 벤처나라는 벤처·창업기업 지정이 필요하다. 입찰참가자격 등록은 견적 공고에 응할 자격을 줄 뿐 노출을 만들지 않는다. 나라장터 계약 대금은 계좌 입금과 세금계산서로 받는데 제품은 카드 정기결제만 받는다.

첫 매출은 기관 카드 결제로 만든다(§3). 등록과 조달 경로는 이 계획에서 뺐다. 조사 내용(등록 절차, 경로별 요건, 출처)은 이 문서의 이전 판(커밋 `3630b48f`)에 남아 있다.

## 5. 작업 목록

| # | 작업 | 담당 | 선행 | 상태 |
|---|---|---|---|---|
| 1 | 방침 `privacy-2026-12-11` PR #236(§4 호스팅 수탁자, 백엔드 스냅샷과 `LegalSnapshot`, 런북의 근거 사실 표 포함) | 실행 에이전트, 리뷰는 다른 패스 | — | 머지(2026-12-10, `0508f542`). 배포 전 |
| 2 | 1번 배포(백엔드·프런트 이미지 빌드·적재, 서버 태그 변경) | 운영자 지시(2026-12-10) | 1 | 완료(2026-12-10 13:56 KST). 배포 전 덤프 `backups/postgres/predeploy-20261210T045546Z-2696bf6a.dump`(54개 테이블, sha256 기록), 종전 설정 `.env.bak-20261210-2696bf6a`. 기동 뒤 health ok, 오류·경고 로그 0건, `/privacy`가 새 판을 내려 준다. 구매 개방(§2.2 4단계)은 12월 11일 00:00 KST 이후. iwinv 콘솔의 인스턴스 존은 운영자 확인이 남았다([운영 실행서](../production-runbook.md) §12) |
| 3 | 라이브 키 확보, 웹훅 등록, 카드사별 승인 범위 확인 | 운영자 | — | 대기 |
| 4 | 외부 백업을 켤지 결정 | 운영자 | — | 대기 |
| 5 | 심사 계정 정리 → 백업 → 라이브 기동 → 첫 실결제·환불(§2.2) | 운영자 | 2, 3 | 대기 |
| 6 | 전환 뒤 정리 PR(§2.4)과 전환 기록 | 실행 에이전트 | 5 | 대기 |
| 7 | 판매 키트 문안 확정 | 운영자 | — | 초안 있음 |
| 8 | 소개서 PDF, 기관 도입 안내 페이지, 가입 뒤 전환 집계 | 실행 에이전트 | 2, 7 | 대기 |
| 9 | 접촉 대상 목록 초안 | 에이전트(공개 자료) | 7 | 대기 |
| 10 | master-plan §1.1의 제10조 요약(조문은 대상을 "권리와 의무에 중대한 영향을 미치는 법령과 각종 복지지원 등 중요한 정책정보"로 한정한다) 고치기. §2의 소액 수의계약 한도 숫자도 현행과 다르다는 조사 결과가 있으나 조문을 확인하지 못했다. 고칠 때 확인한다. §2 Phase 2의 「CSAP 하등급 → 디지털서비스몰」 서술도 2026-04-20 CSAP 개편 발표(2027년 하반기 시행 예정) 뒤의 요건이 나오면 다시 쓴다 | 세션 모델 | — | 대기 |

## 6. 이 문서에서 확인하지 못한 것

- 운영 서버 `.env`의 Toss 키 종류. 비밀값 줄은 읽지 않았다. §2.2 0단계의 접두사 확인이 그것이다.
- 토스 상점의 라이브 MID 계약 범위와 카드사별 승인 상태.
- 휴대폰 인증 체험 크레딧이 실제로 지급되는지. 설정은 맞다 — 서버 `.env`에 `EASYDOC_PHONE_VERIFICATION_TRIAL_CREDITS` 줄이 없어 기본값 5가 적용되고, 가입 부여(`EASYDOC_CREDITS_SIGNUP_GRANT`)는 정책대로 0이다. 새 계정으로 인증해 지급을 본 것은 아니다.
- 새 공인 IP에서 Toss·SENS·SMTP 발신이 제한 없이 되는지([`production-runbook.md`](../production-runbook.md) §12).
- §3.3의 광고성 정보 규율이 기관 대상 제안 메일에 어디까지 미치는지.
