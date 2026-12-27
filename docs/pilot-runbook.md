# Kotlin Lean MVP 파일럿 실행서

## 전제

- Docker Engine과 Docker Compose v2
- `.env.example`을 복사한 `.env`
- `EASYDOC_AUTH_JWT_SECRET`, `EASYDOC_ENCRYPTION_KEY_V1`, `EASYDOC_ENCRYPTION_KCV_V1`
- 실제 변환을 확인할 때만 선택한 provider API key. 유료 호출 없이 상태만 보려면 `EASYDOC_LLM_PROVIDER=fake`(Compose가 `local` 프로필을 켠다)
- 변환 완료 메일 알림은 `EASYDOC_MAIL_PROVIDER=fake`가 기본값이라 별도 설정 없이도 뜬다(메모리 기록만, 실제 발송 없음). 실제 발송이 필요하면 `EASYDOC_MAIL_PROVIDER=smtp`(임시, Daum 등 소비자 메일 계정 — SES가 의도한 운영 provider이고 smtp는 그 전환 전까지의 임시 조치, 2026-09-04 사용자 결정)로 `EASYDOC_MAIL_SMTP_HOST`·`EASYDOC_MAIL_SMTP_PORT`·`EASYDOC_MAIL_SMTP_SSL`·`EASYDOC_MAIL_SMTP_USERNAME`·`EASYDOC_MAIL_SMTP_PASSWORD`(전부 비밀값, `.env`에만)를 채운다 — 넷 중 host·username·password·from-address 하나라도 비면 기동이 즉시 실패한다. `EASYDOC_MAIL_FROM_ADDRESS`·`EASYDOC_MAIL_TIMEOUT_MS`·`EASYDOC_APP_PUBLIC_BASE_URL`(알림 링크 기준 URL)은 `.env.example` 참고

공개 파일럿은 `compose.pilot.yml`을 반드시 함께 쓴다. 이 오버레이는 DB의 호스트 포트를
닫고, 모든 컨테이너에 `restart: unless-stopped`를 적용하며 PostgreSQL 백업 서비스를
추가한다. 공개 파일럿의 `EASYDOC_LLM_PROVIDER`는 반드시 실제 provider로 두고 `fake`를
사용하지 않는다. 이 문서 뒤쪽의 `docker compose -f compose.yml ...` 운영 명령도 공개
서버에서는 `docker compose -f compose.yml -f compose.pilot.yml ...`로 실행한다.

### 런타임 프로필 전환 (`EASYDOC_RUNTIME_PROFILE`)

오버레이는 API를 `--spring.profiles.active=api,${EASYDOC_RUNTIME_PROFILE:-production}`,
worker를 `--spring.profiles.active=worker,${EASYDOC_RUNTIME_PROFILE:-production}`으로
실행하고, worker의 일회성 운영 프로필은 `SPRING_PROFILES_INCLUDE=${EASYDOC_WORKER_PROFILES_INCLUDE:-production}`으로
포함한다. 두 변수는 반드시 같은 쪽을 가리켜야 한다 — 어긋나면 `admin-grant` 같은 일회성
명령만 다른 결제 설정으로 돈다.

| 시점 | `EASYDOC_RUNTIME_PROFILE` | `EASYDOC_WORKER_PROFILES_INCLUDE` | 결제 |
| --- | --- | --- | --- |
| 출시 전 파일럿(현재) | `local` | `local` | `toss_test` |
| 출시(2026-11-01) 이후 | `production` | `production` | `toss_live` |

기본값이 `production`이므로 두 변수를 비워 두고 배포하면 유료 결제 설정을 요구하며
기동 검증이 막는다. 즉 `main`은 언제나 배포 가능한 상태이고, 전환 시점만 운영자가 `.env`
두 줄로 정한다. `production`과 `local`/`test`를 함께 켜는 조합은 기동 단계에서 거부한다.
Toss test 결제가 `local` 프로필을 요구하므로 출시 전까지 파일럿은 `local`을 유지한다.

## Production Start 출시 게이트

- [ ] PR 리뷰와 운영자 출시 승인이 완료됐고 현재 일자가 2026년 11월 1일 이후다.
      (서버도 이 시각 전에는 `toss_live` 신규 구매를 열지 않는다 — 약관 시행일 기준.)
- [ ] `.env`의 `EASYDOC_RUNTIME_PROFILE=production`과 `EASYDOC_WORKER_PROFILES_INCLUDE=production`이
      함께 바뀌었다. 두 값이 어긋나면 일회성 운영 명령만 다른 결제 설정으로 돈다.
- [ ] `EASYDOC_PAYMENT_PROVIDER=toss_live`, `EASYDOC_PAYMENT_MOCK_ENABLED=false`다.
- [ ] `EASYDOC_PAYMENT_ALLOWED_WORKSPACES`가 비어 있다. 이 목록은 `toss_live`에서 무시되므로
      값이 남아 있으면 기동 검증이 막는다(제한 출시로 착각하는 것을 막는다).
- [ ] `EASYDOC_PAYMENT_PURCHASE_ENABLED=true`, `EASYDOC_PAYMENT_AUTO_CHARGE_ENABLED=true`다.
- [ ] Toss 라이브 MID와 `live_ck_`·`live_sk_`가 같은 상점·환경이며 Secret으로만 주입됐다.
- [ ] 공개 기준 URL과 `/api/payments/toss/billing/callback`이 같은 공개 HTTPS 출처다.
- [ ] 라이브 `PAYMENT_STATUS_CHANGED`·`BILLING_DELETED` 웹훅과 SMTP 실제 수신을 운영자가 확인했다.
- [ ] Start 99,000원·50크레딧과 2026년 11월 1일 약관·동의·스냅샷이 일치한다.
- [ ] 최초 실결제·환불은 승인된 운영자만 수행하고 에이전트는 실행하지 않는다.
- [ ] 카드 등록 콜백이 외부에서 공개 HTTPS로 도달함을 확인하고, 콜백의
  `state`·`authKey`·`customerKey`·`resume` 같은 인증값이 로그에 남지 않음을 확인했다.
- [ ] 운영자가 Start 99,000원 최초 실결제 1건을 수행하고 Toss 승인, 서버 승인 시각,
  구독 기간, 50크레딧 지급, 원장, 카드 영수증, 알림을 대조했다.
- [ ] 운영자가 같은 거래의 승인된 환불을 수행하고 Toss 환불 결과, 서버 환불 기록,
  크레딧 회수·예약 확보 해제, 다음 갱신 중단, 알림을 대조했다.
- [ ] 첫 갱신 전까지 미확정 주문·재시도·알림 상태를 관찰하고, 결과가 불명확하면 새
  주문이나 추가 청구 없이 기존 주문을 조회했다.

장애 대응 시 `EASYDOC_PAYMENT_PURCHASE_ENABLED=false`와
`EASYDOC_PAYMENT_AUTO_CHARGE_ENABLED=false`를 서로 독립적으로 설정해 신규 구매 또는 자동
갱신만 중단할 수 있다. `stub`이나 `toss_test`로 provider를 바꾸는 우회는 사용하지 않는다.
두 플래그를 꺼도 기존 결제 조회·환불·카드 삭제와 수동 복구 경로는 유지한다. 롤백은
라이브 거래와 현재 트랜잭션·DB 마이그레이션에 호환되는 수정 릴리스로만 수행하고,
`stub`·테스트 전용 이미지로 대체하거나 호환되지 않는 이전 이미지로 되돌리지 않는다.

worker는 lease를 집어 LLM 호출 → 결과 저장까지 실행한다(개인정보 마스킹은 2026-09-07에 제거됐다 — master-plan 3.2 「제품 전제」). 내보내기는
`GET /conversions/{conversion_id}/export?format=docx|txt|hwpx`다. `pdf`는 계약상 422다.

## 전체 스택

로컬 개발 스택은 기존 명령을 사용한다.

```bash
cp .env.example .env
docker compose -f compose.yml config
docker compose -f compose.yml up -d --build --wait
docker compose -f compose.yml ps
```

- 화면: `http://127.0.0.1:8080`
- API: `http://127.0.0.1:8100`
- health: `http://127.0.0.1:8100/health`

서비스 흐름은 다음과 같다.

```text
browser -> frontend/nginx -> backend-api -> PostgreSQL
                                |
                                +-> lease queue -> backend-worker
```

`backend-api`가 기동하면서 Flyway로 스키마를 적용한다. `backend-worker`는 API가 healthy 한 뒤 시작한다.

### easydoc.kr 파일럿 배포

운영 서버(iwinv 가상서버, 115.68.192.50)로 옮기는 절차(1회성 root 준비, 이미지 적재, 데이터
이관, DNS 전환, 롤백)는 [`docs/production-runbook.md`](production-runbook.md)에 따로 있다 —
그 서버는 `compose.production.yml`을 한 개 더 쓴다.

`.env`에는 운영 도메인과 강한 DB 비밀번호를 넣는다. OAuth 공급자 콘솔에도 아래 두 콜백을
공급자별로 등록해야 실제 로그인이 끝까지 동작한다.

```dotenv
EASYDOC_DEPLOYMENT_MODE=pilot
SPRING_DATASOURCE_PASSWORD=<openssl rand -hex 32 결과>
EASYDOC_APP_PUBLIC_BASE_URL=https://easydoc.kr
# 출시 전까지는 두 줄 모두 local. 출시 시점에 둘을 함께 production으로 바꾼다.
EASYDOC_RUNTIME_PROFILE=local
EASYDOC_WORKER_PROFILES_INCLUDE=local
EASYDOC_OAUTH_GOOGLE_REDIRECT_URIS=https://easydoc.kr/auth/google/callback,https://easydoc.kr/auth/google/link/callback
EASYDOC_OAUTH_KAKAO_REDIRECT_URIS=https://easydoc.kr/auth/kakao/callback,https://easydoc.kr/auth/kakao/link/callback
EASYDOC_OAUTH_NAVER_REDIRECT_URIS=https://easydoc.kr/auth/naver/callback,https://easydoc.kr/auth/naver/link/callback
```

출시 시점에는 `EASYDOC_RUNTIME_PROFILE=production`과 `EASYDOC_WORKER_PROFILES_INCLUDE=production`을
둘 다 명시한다. 오버레이 기본값이 `production`이라도 `.env.example`에서 복사한 `local` 값이
fallback을 덮어쓰기 때문에, 한 줄만 바꾸면 상시 컨테이너와 `admin-grant` 같은 일회성 운영
명령이 서로 다른 결제 설정으로 돈다. 위 「런타임 프로필 전환」 표가 두 시점의 짝이다.

호스트 nginx 설정은 `ops/nginx/easydoc.kr.conf`를 기준으로 설치한다. 업로드 10MB 허용과
OAuth·결제 query string 비기록이 기존 TLS 프록시에도 반영되어야 한다.

```bash
sudo install -m 644 ops/nginx/easydoc.kr.conf /etc/nginx/sites-available/easydoc_kr
sudo nginx -t
sudo systemctl reload nginx

docker compose -f compose.yml -f compose.pilot.yml config --quiet
docker compose -f compose.yml -f compose.pilot.yml up -d --build --wait
docker compose -f compose.yml -f compose.pilot.yml ps
curl --fail --silent https://easydoc.kr/api/health
```

`EASYDOC_DEPLOYMENT_MODE=pilot`이 설정되어 있으면 `./docker_startup.sh restart`도 위 두
Compose 파일을 함께 사용한다. `auto` 또는 미설정 상태에서도 공개 URL이면 pilot을 자동
선택하지만, 운영 서버는 의도를 명시하기 위해 `pilot`로 고정한다.

호스트 nginx는 `127.0.0.1:3100`만 보고, API와 DB는 Docker 네트워크 안에서 연결된다.
파일럿 오버레이는 브라우저가 POST에 보내는 `Origin`을 위해 `https://easydoc.kr`과
`https://www.easydoc.kr`을 백엔드 CORS 허용 목록으로 주입한다. 이 값이 빠지면 브라우저의
OAuth 시작 요청 등이 `403 Invalid CORS request`로 거절되지만 Origin 없는 `curl`은 200이라
단순 health 확인만으로는 발견되지 않는다. www는 페이지를 서빙하지 않는다 — `http://www`는
apex로 301 되고 `https://www`는 인증서에 www 이름이 없어 TLS에서 끊긴다. 그래서 www
Origin이 브라우저에서 실제로 올 일은 없고, 허용 목록의 www 항목은 쓰이지 않은 채 남아 있다.
Docker 서비스가 부팅 시 활성화되어 있으면 서버 재부팅 뒤 컨테이너도 자동으로 복구된다.
운영 중 `docker compose down`을 실행하면 컨테이너 자체가 없어져 자동 복구되지 않으므로,
일시 중단에는 `stop` 대신 가급적 재배포 명령의 `up -d`를 사용한다.

`compose.pilot.yml`의 `oom_score_adj`(backend-api·backend-worker, -500)는 `HostConfig`
값이라 컨테이너를 다시 만들 때만 반영된다. 값을 바꾸면 다음 `./docker_startup.sh restart`에서
api·worker가 재생성되며 잠깐 끊긴다. 이 값은 호스트 `/etc/default/earlyoom`의
`--prefer '^(java)$'`를 전제로 하므로 그 설정이 바뀌면 함께 다시 본다. 반영 확인:
`docker inspect easy-doc-backend-api-1 --format '{{.HostConfig.OomScoreAdj}}'` → -500.

### 읽기 수준 선택 설정

Docker 배포에서는 루트 `.env`의 `EASYDOC_READING_LEVEL_EXTRA_EASY_ENABLED` 하나로
API의 `grade_3_4` 접수와 프런트의 `더 쉽게 · 초등 3~4학년 수준` 선택지를 함께 제어한다.
기본값은 `false`다. Compose는 이 값을 API 환경과 프런트 빌드 인자
`VITE_EASYDOC_EXTRA_EASY_ENABLED` 양쪽에 전달한다. `frontend/.env.example`은 Vite 로컬
개발 예시이므로 이 파일만 바꿔서는 Docker 배포 설정이 바뀌지 않는다.

Vite 설정은 JavaScript 번들에 들어가므로 값을 바꾼 뒤에는 프런트 이미지를 다시 빌드하고,
API와 프런트 컨테이너를 재생성해야 한다. 단순 재시작만으로는 선택지가 바뀌지 않는다.
운영 활성화 전에는 [읽기 수준 출시 조건](plans/2026-09-24-reading-level-focused-review.md)의
D12 길이 상한과 ER-26 평가 상태를 함께 확인한다.

집중 검토는 `.env`의 `EASYDOC_REVIEW_SUPPORT_ENABLED=true`와
`EASYDOC_FOCUSED_REVIEW_ENABLED=true`를 함께 설정하고 API·worker를 재생성한다.
프런트는 서버가 반환하는 검토 기능 설정을 따르므로 별도 Vite 설정은 없다.

2026-09-25 사용자 활성화 지시에 따라 파일럿에서 읽기 수준 선택과 집중 검토를 켰다.
API·worker의 설정, 공개 프런트 번들의 선택지 활성화, API health와 DB·백업 상태를
확인했다. 실제 유료 LLM 호출을 통한 품질 평가와 D12 상한 결정은 별도로 남아 있다.

### 기존 그림 카탈로그 표시

`EASYDOC_ILLUSTRATIONS_ENABLED`는 기존 고정 그림 카탈로그와 줄별 수동 배치(ER-15/16)
설정이다. 문맥 기반 그림 제안·생성 설정이 아니다. 2026-09-25 사용자 지적에 따라
파일럿에서는 `false`로 바꿨다. 서버의 `review_capabilities.illustrations=false`를 받은
화면은 ‘그림 목록’과 ‘그림 배치’를 숨긴다. 저장된 배치 데이터는 삭제하지 않는다.

이 설정은 API·worker 재생성으로 적용된다. API를 재생성한 뒤 프런트 nginx도
reload 또는 재생성하여 upstream 주소를 다시 읽게 한다. 문맥 기반 흐름은
[별도 R7 구현 계획](plans/2026-09-24-contextual-illustration-correction.md)을 따르며,
기존 카탈로그 토글로 활성화할 수 없다.

### 문맥 기반 그림 무료 테스트

2026-09-25 사용자 요청으로 ER-17 제안 서버·화면을 통합하고 무료 테스트 미리보기를 추가했다.
루트 `.env`에 다음 값을 설정하고 API·worker·프런트 이미지를 배포한다.

```dotenv
EASYDOC_ILLUSTRATION_SUGGESTIONS_ENABLED=true
EASYDOC_ILLUSTRATION_SUGGESTIONS_WORKER_ENABLED=true
EASYDOC_ILLUSTRATION_SUGGESTIONS_CREDITS_PER_100_CHARS=0
EASYDOC_RUNTIME_PROFILE=local
EASYDOC_WORKER_PROFILES_INCLUDE=local,illustration-suggestion-fake
EASYDOC_ILLUSTRATIONS_ENABLED=false
```

`illustration-suggestion-fake`는 `EASYDOC_WORKER_PROFILES_INCLUDE`의 첫 항목에 런타임
프로필을 함께 적는다. 위 「런타임 프로필 전환」 표의 출시 전 파일럿 행과 짝이며,
출시 뒤에 이 테스트를 다시 켤 때는 `local` 대신 `production`을 적는다 — `production`과
`local`을 함께 켜는 조합은 기동 단계에서 거부된다.

일반 문서 변환의 `EASYDOC_LLM_PROVIDER`는 그대로 둔다. 그림 제안 전용 fake runner만
사용하며 외부 분석·이미지 생성 호출이나 크레딧 차감은 없다. 화면에도 테스트 예시임을 표시한다.
DB 변경은 이미 적용된 읽기 수준 V35 다음의 **V36**이다.

검수 화면의 ‘그림 제안 확인’ → 제안 근거·구성 확인 → ‘이 내용으로 그림 만들기’ →
대체텍스트 편집·확인 → ‘문서 미리보기에 추가’ → 제거 순서로 테스트한다.
제안 작업과 결과는 서버에 저장돼 재방문 시 복구된다. 그림은 장면 구성을 보여 주는
브라우저 내 테스트 도식이며 적용은 현재 화면의 미리보기에만 반영된다.
새로고침·화면 이동·본문 저장 시 테스트 그림은 사라지고 본문·다운로드 파일은 바뀌지 않는다.
실제 문맥 분석 품질, 이미지 provider, 생성 작업의 서버 저장·재방문 복구는 ER-18~20의
별도 구현·검증 범위다. 이 테스트를 실제 이미지 생성 출시 완료로 표시하지 않는다.

검증: Kotlin `./gradlew build`(3,555 tests), 프런트 check·837 tests·build,
기존 Playwright 그림 제안 시나리오(요청→미리보기·적용·제거→재방문→stale), Compose 구성을
통과했다. 작업 완료 시 결과 조회를 중단하던 폴링 경합도 수정하고 지연 응답 회귀 테스트를 추가했다.
운영 배포 후 V36 적용, API health, worker의 `illustration-suggestion-fake` 프로필,
공개 프런트 번들, DB·백업 정상 상태를 확인했다. 기존 그림 카탈로그는 계속 OFF다.

### PostgreSQL 영속성과 백업

원본 데이터는 `easy-doc_postgres_data` named volume에 저장되어 컨테이너 재생성·서버 재부팅에도
남는다. `postgres-backup`은 API와 DB가 healthy가 된 직후 첫 dump를 만들고, 기본 6시간마다
PostgreSQL custom-format dump와 SHA-256 파일을 `backups/postgres/`에 원자적으로 교체·추가한다.
timestamp 파일은 기본 7일 보존하며 `latest.dump`가 항상 최신 성공본을 가리킨다.

```bash
ls -l backups/postgres/
cd backups/postgres && sha256sum --check latest.dump.sha256
cd ../..
docker compose -f compose.yml -f compose.pilot.yml logs --tail=20 postgres-backup
```

백업에는 개인정보가 포함될 수 있으므로 디렉터리는 700, 파일은 600 권한으로 유지한다.
기본 백업 경로와 DB volume은 같은 서버 디스크에 있으므로 사용자 실수·논리 손상 복구에는
도움이 되지만 서버 디스크 고장까지 막지는 못한다. 외부 복제는 선택 기능이며
`POSTGRES_BACKUP_REMOTE_ENABLED=true`일 때만 켠다. 복제 대상은 비공개
`easy-doc-backups` 버킷의 `postgres/` 관리 prefix다. Supabase 프로젝트 S3 access key는
프로젝트 전체 Storage 권한을 가질 수 있으므로 이 키는 백업 컨테이너의 비밀 환경변수로만
주입하고 프런트엔드에는 전달하지 않는다. `POSTGRES_BACKUP_S3_ENDPOINT`·region·access key,
`POSTGRES_BACKUP_AGE_PUBLIC_KEY`는 `.env` 또는 관리형 secret 주입 경로에 두며 로그·문서에
실제 값을 적지 않는다. HTTP(S) proxy가 관리 환경에서 주입되면 AWS CLI가 그대로 사용한다.

원격에 올라가는 dump와 삭제 마커는 `age` 공개키로 먼저 암호화된다. 개인키/identity 파일은
이 이미지에 복사하지 않고, 별도 복구용 비밀 저장소에서 복구 작업 때만 읽는다. 원격 전송은
암호화 파일 upload → 같은 object download → SHA-256 대조 → manifest upload → latest pointer
upload 순서다. manifest와 pointer가 마지막에 검증되기 전에는 원격 성공으로 간주하지 않는다.
각 네트워크 작업은 5초 연결·30초 읽기 제한과 AWS SDK 1회, 셸 3회 재시도를 사용한다.
따라서 원격 장애 때 한 번의 시도가 수 분 걸릴 수 있지만, 로컬 6시간 dump 일정은 계속된다.

Supabase 계정의 실제 quota는 자동으로 조회하거나 유료로 늘리지 않는다. `POSTGRES_BACKUP_REMOTE_MAX_FILE_BYTES`
기본값은 Free 파일당 50MB 기준이고, `POSTGRES_BACKUP_REMOTE_CAPACITY_BYTES`는 다른 Storage
객체를 포함한 전체 계정 quota가 아니라 운영자가 백업 전용으로 배정해 확인한 예산이다.
두 값의 preflight를 통과하지 못하면 원격 작업만 명확한 오류로 건너뛰고 로컬 dump는 남긴다.
암호화 파일을 쪼개서 제한을 우회하지 않는다. 예산은 7일 dump, manifest, latest pointer와
분 단위 삭제 export(최대 약 3분 freshness)의 누적 object 수를 감당하도록 정한다.

`account_deletion_tombstones`와 `document_deletion_tombstones`의 유효한(`expires_at` 이후가
아닌) marker는 별도 JSON으로 읽어 매분 age 암호화해 export한다. dump와 삭제 export는 서로
원자적인 하나의 DB snapshot이 아니므로 삭제 직후 다음 export 전에는 짧은 lag가 있을 수 있다.
remote health는 dump가 8시간보다 오래되거나 삭제 export가 3분보다 오래되거나
`available=false`이면 fail-closed로 unhealthy가 된다. remote를 끈 경우에만 health가
`remote=disabled`를 명시하고 성공한다.

원격 설정과 상태는 다음처럼 확인한다.

```bash
docker compose -f compose.yml -f compose.pilot.yml config --quiet
docker compose -f compose.yml -f compose.pilot.yml ps postgres-backup
docker compose -f compose.yml -f compose.pilot.yml logs --tail=30 postgres-backup
docker compose -f compose.yml -f compose.pilot.yml exec postgres-backup \
  /bin/sh /usr/local/bin/easydoc-postgres-backup health
```

원격 retention은 매시간보다 자주 실행하지 않으며, `postgres/` 아래의 이름 규칙을 정확히
맞춘 Easy-Doc object만 7일 경과 후 삭제한다. `latest.json`, `deletions-latest.json`, 외부
제품 이름과 다른 prefix는 삭제하지 않는다. remote outage·quota 초과·파일 제한은 로컬
`latest.dump` 생성과 다음 예약 실행을 막지 않는다.

복구 리허설은 운영 DB를 건드리지 않는 임시 DB에서 수행한다.

```bash
docker compose -f compose.yml -f compose.pilot.yml exec -T postgres sh -ec \
  'dropdb --if-exists -U "$POSTGRES_USER" easydoc_restore_check; createdb -U "$POSTGRES_USER" easydoc_restore_check'
docker compose -f compose.yml -f compose.pilot.yml exec -T postgres sh -ec \
  'pg_restore -U "$POSTGRES_USER" -d easydoc_restore_check --no-owner --no-privileges' \
  < backups/postgres/latest.dump
docker compose -f compose.yml -f compose.pilot.yml exec -T postgres sh -ec \
  'psql -U "$POSTGRES_USER" -d easydoc_restore_check -c "select count(*) as flyway_migrations from flyway_schema_history"; dropdb -U "$POSTGRES_USER" easydoc_restore_check'
```

외부 복구는 먼저 원격 pointer와 manifest를 확인하고, 삭제 marker가 최신인지 검증한 뒤
격리 DB에만 적용한다. 복구용 host에는 `aws`, `age`, `jq`, `sha256sum`, `pg_restore`, `psql`을
준비하고 개인키는 `/secure/backup/easydoc.agekey`처럼 저장소 밖에 둔다.

```bash
set -eu
umask 077
trap 'rm -f -- /tmp/easydoc.dump /tmp/easydoc-deletions.json' EXIT
export POSTGRES_BACKUP_AGE_IDENTITY_FILE=/secure/backup/easydoc.agekey
chmod 600 "$POSTGRES_BACKUP_AGE_IDENTITY_FILE"
aws --endpoint-url "$POSTGRES_BACKUP_S3_ENDPOINT" --region "$POSTGRES_BACKUP_S3_REGION" \
  s3 cp "s3://$POSTGRES_BACKUP_S3_BUCKET/$POSTGRES_BACKUP_S3_PREFIX/latest.json" /tmp/easydoc-latest.json
DUMP_EPOCH=$(jq -er '.backup_epoch' /tmp/easydoc-latest.json)
DUMP_AGE=$(( $(date +%s) - DUMP_EPOCH ))
test "$DUMP_AGE" -ge 0
test "$DUMP_AGE" -le "${POSTGRES_BACKUP_REMOTE_MAX_AGE_SECONDS:-28800}"
DUMP_KEY=$(jq -er '.object_key' /tmp/easydoc-latest.json)
DUMP_SHA=$(jq -er '.encrypted_sha256' /tmp/easydoc-latest.json)
MANIFEST_KEY=$(jq -er '.manifest_key' /tmp/easydoc-latest.json)
case "$DUMP_KEY" in "$POSTGRES_BACKUP_S3_PREFIX"/easydoc-*.dump.age) ;; *) exit 1 ;; esac
case "$MANIFEST_KEY" in "$POSTGRES_BACKUP_S3_PREFIX"/easydoc-*.manifest.json) ;; *) exit 1 ;; esac
aws --endpoint-url "$POSTGRES_BACKUP_S3_ENDPOINT" --region "$POSTGRES_BACKUP_S3_REGION" \
  s3 cp "s3://$POSTGRES_BACKUP_S3_BUCKET/$DUMP_KEY" /tmp/easydoc.dump.age
printf '%s  %s\n' "$DUMP_SHA" /tmp/easydoc.dump.age | sha256sum -c -
aws --endpoint-url "$POSTGRES_BACKUP_S3_ENDPOINT" --region "$POSTGRES_BACKUP_S3_REGION" \
  s3 cp "s3://$POSTGRES_BACKUP_S3_BUCKET/$MANIFEST_KEY" /tmp/easydoc.manifest.json
MANIFEST_DUMP_SHA=$(jq -er '.encrypted_sha256' /tmp/easydoc.manifest.json)
test "$MANIFEST_DUMP_SHA" = "$DUMP_SHA"
age -d -i "$POSTGRES_BACKUP_AGE_IDENTITY_FILE" -o /tmp/easydoc.dump /tmp/easydoc.dump.age
PLAIN_DUMP_SHA=$(jq -er '.plain_sha256' /tmp/easydoc.manifest.json)
printf '%s  %s\n' "$PLAIN_DUMP_SHA" /tmp/easydoc.dump | sha256sum -c -
```

`latest.json`의 `backup_epoch`가 현재 시각에서 8시간 이내인지, object key가
`$POSTGRES_BACKUP_S3_PREFIX/easydoc-*.dump.age`인지 확인한다. 이어서
`deletions-latest.json`의 `captured_epoch`가 3분 이내이고 `available=true`인지 확인한다.
조건 하나라도 맞지 않으면 복구를 중단하고 더 최신 export가 생길 때까지 기다린다. 삭제
pointer의 object도 위와 같이 SHA-256을 대조한 뒤 개인키로 복호화한다.

```bash
set -eu
aws --endpoint-url "$POSTGRES_BACKUP_S3_ENDPOINT" --region "$POSTGRES_BACKUP_S3_REGION" \
  s3 cp "s3://$POSTGRES_BACKUP_S3_BUCKET/$POSTGRES_BACKUP_S3_PREFIX/deletions-latest.json" /tmp/easydoc-deletions-latest.json
DELETION_EPOCH=$(jq -er '.captured_epoch' /tmp/easydoc-deletions-latest.json)
DELETION_AVAILABLE=$(jq -er '.available' /tmp/easydoc-deletions-latest.json)
test "$DELETION_AVAILABLE" = true
DELETION_AGE=$(( $(date +%s) - DELETION_EPOCH ))
test "$DELETION_AGE" -ge 0
test "$DELETION_AGE" -le "${POSTGRES_BACKUP_DELETION_MAX_AGE_SECONDS:-180}"
DELETION_KEY=$(jq -er '.object_key' /tmp/easydoc-deletions-latest.json)
DELETION_SHA=$(jq -er '.encrypted_sha256' /tmp/easydoc-deletions-latest.json)
DELETION_MANIFEST_KEY=$(jq -er '.manifest_key' /tmp/easydoc-deletions-latest.json)
case "$DELETION_KEY" in "$POSTGRES_BACKUP_S3_PREFIX"/easydoc-deletions-*.json.age) ;; *) exit 1 ;; esac
case "$DELETION_MANIFEST_KEY" in "$POSTGRES_BACKUP_S3_PREFIX"/easydoc-deletions-*.manifest.json) ;; *) exit 1 ;; esac
aws --endpoint-url "$POSTGRES_BACKUP_S3_ENDPOINT" --region "$POSTGRES_BACKUP_S3_REGION" \
  s3 cp "s3://$POSTGRES_BACKUP_S3_BUCKET/$DELETION_KEY" /tmp/easydoc-deletions.json.age
printf '%s  %s\n' "$DELETION_SHA" /tmp/easydoc-deletions.json.age | sha256sum -c -
aws --endpoint-url "$POSTGRES_BACKUP_S3_ENDPOINT" --region "$POSTGRES_BACKUP_S3_REGION" \
  s3 cp "s3://$POSTGRES_BACKUP_S3_BUCKET/$DELETION_MANIFEST_KEY" /tmp/easydoc-deletions.manifest.json
test "$(jq -er '.encrypted_sha256' /tmp/easydoc-deletions.manifest.json)" = "$DELETION_SHA"
age -d -i "$POSTGRES_BACKUP_AGE_IDENTITY_FILE" -o /tmp/easydoc-deletions.json /tmp/easydoc-deletions.json.age
```

복호화한 dump는 기존 운영 DB가 아닌 격리 DB에 복원한다.

```bash
docker compose -f compose.yml -f compose.pilot.yml exec -T postgres sh -ec \
  'dropdb --if-exists -U "$POSTGRES_USER" easydoc_restore_check; createdb -U "$POSTGRES_USER" easydoc_restore_check'
docker compose -f compose.yml -f compose.pilot.yml exec -T postgres sh -ec \
  'pg_restore -U "$POSTGRES_USER" -d easydoc_restore_check --no-owner --no-privileges' \
  < /tmp/easydoc.dump
```

복원 시간이 180초를 넘었다면 최신 삭제 export를 다시 다운로드·검증·복호화한다.
다음 명령은 `easydoc_restore_` 접두사의 격리 DB만 허용한다. 표시를 staging table로 읽고
배열 건수를 대조한 뒤, 표시 저장과 실제 문서·계정 삭제를 한 트랜잭션으로 적용한다.
`available=false`, 오래된 export, 누락 입력 또는 삭제 대상이 남는 경우 커밋하지 않는다.

```bash
docker compose -f compose.yml -f compose.pilot.yml run --rm -T \
  -e PGDATABASE=easydoc_restore_check \
  -v /tmp/easydoc-deletions.json:/restore/deletions.json:ro \
  --entrypoint /usr/local/bin/easydoc-reapply-deletions \
  postgres-backup /restore/deletions.json --apply
rm -f -- /tmp/easydoc.dump /tmp/easydoc-deletions.json
```

표시를 넣는 것만으로는 복구 DB의 삭제 대상이 제거되지 않는다. 적용 성공 후 남은 대상이
0건인지 확인하고 나서 서비스 연결을 판단한다. 이 절차의 세 코드 블록은 같은 셸에서
실행하여 `umask`와 종료 시 평문 정리 설정을 유지한다.

실제 운영 DB 복구는 쓰기를 중단하고 별도 보존본을 만든 뒤 수행해야 하는 파괴적 절차다.
복구 시점과 대상 dump를 확정하지 않은 상태에서는 실행하지 않는다. 특히
`docker compose down -v`는 원본 DB volume을 삭제하므로 사용하지 않는다.

## 확인 순서

1. `/health`가 200인지 확인한다.
2. 가입·로그인·작업 공간 생성이 되는지 확인한다.
3. 텍스트와 지원 파일(DOCX/PDF/HWPX)의 등록 응답이 202인지 확인한다.
4. 변환 상태가 `pending`을 지나 `done` 또는 `failed`로 끝나는지 확인한다. fake provider면 본문은 고정 문장이다.
5. 로그에 문서 본문, 개인정보, API key가 없는지 확인한다.

## 로그와 종료

```bash
docker compose -f compose.yml logs -f backend-api backend-worker
docker compose -f compose.yml down
```

`down -v`는 로컬 DB 볼륨을 삭제하므로 데이터 폐기가 명시적으로 필요할 때만 사용한다.

## CI와 같은 독립 프로젝트 검증

```bash
docker compose -f compose.yml -f compose.ci.yml run --rm backend-check
docker compose -f compose.yml -f compose.ci.yml run --rm frontend-check
```

실제 LLM 호출, 외부 배포, 기관 데이터 사용은 별도 승인과 비밀값 관리 없이 실행하지 않는다.

## 키 회전 실행

낡은 세대 키로 봉인된 행(`documents`·`document_originals`·`conversions`·`conversion_feedback`)을
현재 쓰기 세대로 재봉인한다. `docs/kotlin-redevelopment-backlog.md` §1.1 「키 회전에 운영
진입점이 없음」이 이 절차로 닫혔다 — `EnvelopeRotation`(행 단위 회전 로직)을
`KeyRotationBatch`(가족 넷을 배치로 순회)가 부르고, `rotate-keys` profile 이 그 배치를
컨텍스트 기동 시 한 번 돌리고 종료한다. `migrate`와 같은 CLI one-off 다 — Compose 상시
서비스가 아니다.

**절차:**

1. `.env`(또는 배포 환경변수)에 새 키 세대를 **더한다** — 기존 `EASYDOC_ENCRYPTION_KEY_V1`은
   그대로 두고 `EASYDOC_ENCRYPTION_KEY_V2`·`EASYDOC_ENCRYPTION_KCV_V2`를 추가한 뒤,
   `EASYDOC_ENCRYPTION_WRITE_KEY_VERSION`을 `2`로 올린다. `application.yml`의
   `easydoc.encryption.keys` 목록도 새 세대를 더하도록 배포 설정을 맞춘다(옛 세대를 지우면
   그 세대로 쓴 행이 열리지 않는다 — 회전이 끝난 뒤에만 지운다).
2. 먼저 **API·워커를 새 write-key-version으로 재배포**한다 — 이 시점부터 신규 쓰기는 새
   세대로 저장되고, 옛 세대 행은 읽기만 가능한 채로 남는다.
3. 회전 배치를 돌린다:
   ```bash
   docker compose -f compose.yml run --rm backend-worker \
     java -jar /app/easy-doc-worker.jar --spring.profiles.active=rotate-keys
   ```
   (Compose에 `rotate-keys` 전용 one-shot 서비스는 없다. 위 명령처럼 `backend-worker`
   서비스의 worker jar를 운영 프로필로 바꿔 일회성으로 돌린다.)
4. 로그에서 가족별 `rotated`/`skipped`/`remaining` 집계만 확인한다(행 id·본문은 찍히지
   않는다). 종료 코드 0이면 그 실행에서 회전할 후보를 전부 처리했다는 뜻이다 — 배치가
   예외로 실패하면 0이 아닌 코드로 끝난다.
5. **멱등이다** — 다시 돌려도 안전하다. 회전할 것이 없으면 즉시 종료 코드 0으로 끝난다.
   동시 쓰기와 겹쳐 이번 실행이 놓친 행(`remaining`)은 세대가 그대로 남으므로 **다음
   실행이 처음부터 다시 훑으며 자동으로 다시 고른다** — 별도 재시도 절차가 필요 없다.
6. 전량이 회전됐음을 확인한 뒤(모든 가족 `rotated`+`skipped`가 전체 행 수와 같고
   `remaining`이 0인 실행이 한 번 나온 뒤)에만 옛 세대를 `.env`·`application.yml`에서
   지운다.

배치 크기는 `easydoc.encryption.rotation.batch-size`(환경변수
`EASYDOC_ENCRYPTION_ROTATION_BATCH_SIZE`, 기본 200)로 조정한다 — `document_originals`는
파일이 최대 10MB라 배치를 낮춰 재실행할 수 있다.

`rotate-keys`도 `migrate`와 달리 본문 암호화 키 전체 세대를 요구한다 —
`write-key-version`이 키 링에 없으면 기동 자체가 거부된다(기존 기동 자기점검을 그대로
탄다, 이 프로필만의 우회는 없다).

## 월간 사용량 확인

**2026-09-12 결정:** 유료 결제는 신용·체크카드만 허용한다. 계좌이체, 세금계산서 필요 여부 질문, 카드 취소 후 이체 재수납은 제공하지 않는다. 카드 결제 증빙은 카드매출전표로 처리한다. `/usage`의 세금계산서 요청 폼·목록·조회 호출은 제거했다. 기존 요청 데이터와 관리자 처리/API는 남아 있으며, 신규 요청 API 자체를 폐쇄한 것은 아니다. 상용 결제는 아직 열지 않았고, local/test에서는 토스 테스트 카드로 Start를 결제해 한 달 50크레딧을 적용한다. 테스트 승인과 영수증은 실제 청구·세무 증빙이 아니다.

아래 CSV는 운영·원가 확인용이며 파일럿 고객에게 청구하거나 입금을 요청하지 않는다.

`llm_calls`(V14) 원장을 사용자·워크스페이스별로 집계해 운영 CSV로 낸다.
`usage-report`는 `migrate`·`rotate-keys`와 같은 CLI one-off이며 결제를 청구하지 않는다.
계획 `docs/plans/2026-09-07-usage-ledger-and-report.md` §3 U3.

**절차:**

1. **월초에 리포트를 뽑는다.** `docker compose run --rm`은 실행이 끝나면 그 컨테이너를
   지우므로, 컨테이너 안에 CSV를 썼다가 나중에 `docker compose cp`로 꺼내려 하면 이미
   지워진 컨테이너를 가리켜 아무 파일도 호스트에 남지 않는다. **호스트 디렉터리를
   같은 실행에 바인드 마운트**해 컨테이너가 그 자리에 바로 쓰게 한다. 인자를 생략하면
   지난달 1일~마지막날이 기본이다:
   ```bash
   docker compose -f compose.yml run --rm -v "$PWD:/out" backend-worker \
     java -jar /app/easy-doc-worker.jar --spring.profiles.active=usage-report \
     --out=/out/usage-report.csv --actor-email=<이 CLI를 실행하는 운영자 이메일>
   ```
   **`--actor-email`(필수)** — 접속기록(`personal_data_access_logs`, V22) 의무 때문이다
   (개인정보의 안전성 확보조치 기준, 접속기록 1년 이상 보관·월 1회 이상 점검). 이 CLI를
   실행하는 사람(운영자) 자신의 로그인 이메일을 준다 — `admin-grant --email`과 같은
   형태이지 대상이 아니다. 등록된 계정이 아니면 exit 1이고 아무것도 쓰지 않는다.
   **`--out`을 반드시 마운트 경로(`/out/...`) 아래로 지정한다** — 생략하면 기본값
   `./usage-report.csv`가 컨테이너 안 작업 디렉터리(`/app`)에 떨어지고, 그 컨테이너는
   `--rm`으로 곧 지워지므로 파일이 호스트에 남지 않는다. 특정 기간을 지정하려면
   `--from=YYYY-MM-DD --to=YYYY-MM-DD`를 더한다(포함 상한, 366일 초과는 거절). CSV는
   UTF-8 **BOM 포함**으로 쓴다 — 엑셀이 BOM 없는 UTF-8을 열면 한글 워크스페이스 이름이
   깨져 보인다(저장소에 CSV 내보내기 선례가 없어 이번에 정했다). 행은 사용자 ×
   워크스페이스 단위이고, 워크스페이스가 나중에 삭제된 행은 `workspace_id`가 비고
   `workspace_name`이 `(삭제된 워크스페이스)`로 남는다 — 삭제 이후에도 그 달의 문서
   수·문자 수·크레딧·비용이 집계에서 빠지지 않는다. **`owner_email`이
   `(탈퇴한 계정 합계)`인 행은 개별 계정이 아니다** — 그 기간에 탈퇴한 계정 전체의
   사용량을 하나로 합친 값이다(회원 탈퇴, `docs/plans/2026-09-09-account-deletion.md`
   V19). 탈퇴한 계정은 귀속을 되돌릴 방법이 없어 누구 것인지 가릴 수 없다 — **이 줄로
   누군가에게 청구서를 보내지 않는다.**
2. **운영 지표를 확인한다.** 문서·문자·크레딧과 LLM 호출·토큰·원가 추정치는 운영 점검용이다. `estimated_cost_usd`는 고객 결제 금액이 아니다. `cost_unknown_calls`는 단가 미상, `failed_calls`는 완료되지 않은 호출 수다. 사용 이력이 없는 작업 공간은 행이 없을 수 있다. 사용자 화면에는 이번 달 문서·문자·크레딧 요약만 보여준다.
3. **기존 세금계산서 요청 기록은 관리자 화면에서 확인한다.** 카드 전용 정책으로 사용자 요청 폼은 제거되었다. 과거 기록이 남아 있으면 실제 거래·발급 여부를 확인해 처리하고, UI 제거만으로 삭제하거나 발급 완료로 바꾸지 않는다.

리포트 CSV에는 소유자 이메일·워크스페이스 이름이 실리므로 운영 확인에 필요한 동안만 보관하고,
공유 스토리지에 영구 보관하지 않는다(사용자 문서 본문·개인정보를 로그에 남기지
않는다는 원칙과 같은 이유 — 이 CSV는 로그가 아니라 운영 산출물이지만 마찬가지로
최소 보관한다).

## 크레딧 수동 조정

워크스페이스마다 크레딧 잔액을 두고, 문서 등록 때 필요한 크레딧을 예약하고 변환이
끝나면 소비하며, 잔액이 모자라면(집행이 켜졌을 때만) 등록을 거절한다(계획
`docs/plans/2026-09-07-credit-accounts.md`). 수동 조정은 운영상 정정용이며 입금이나 별도 분량 구매를 받는 경로가 아니다. 주기 제공량·초기화는 현재 정책을 따른다.

**과거 월초 수동 충전·만료 없음 절차는 폐기했다.** 현재 포함 이용량은 주기 종료 시 초기화되고 이월되지 않는다. `credit-grant`는 자동 결제나 구독 상태를 생성하지 않는다.

**절차:**

1. **조정 사유 확인.** 장애 보상·운영상 정정 등 근거를 확인한다. 결제나 입금 확인을 대신하지 않는다.
2. **`credit-grant`로 부여한다.** `usage-report` 호출과 같은 모양이다 — 바인드 마운트는
   필요 없다(파일을 쓰지 않는다). `--workspace`는 워크스페이스 uuid,
   `--credits`는 정수(운영상 수동 부여는 양수, 환급 취소 같은 조정은 음수),
   `--reason`은 `plan_monthly`(월 구독 갱신)·`manual`(수동 부여)·`refund`(환급) 중 하나,
   `--note`는 선택(200자 이내, 운영자 메모 — 워크스페이스 이름·이메일을 적지 않는다.
   표준출력·`GET .../credits` 응답 어디에도 이름·이메일은 실리지 않는다):
   ```bash
   docker compose -f compose.yml run --rm backend-worker \
     java -jar /app/easy-doc-worker.jar --spring.profiles.active=credit-grant \
     --workspace=00000000-0000-4000-8000-000000000001 --credits=50 \
     --reason=plan_monthly --note="2026년 9월 정기 충전" \
     --actor-email=<이 CLI를 실행하는 운영자 이메일>
   ```
   **`--actor-email`(필수)** — `usage-report`와 같은 이유(접속기록 의무). 이 CLI를 실행하는
   운영자 자신의 이메일이다.
   표준출력에 `workspace_id`·적용 델타·반영 뒤 `balance`/`reserved`/`available`이 한 줄로
   찍힌다. 종료 코드 0이면 반영된 것이고, 1이면 인자 오류나 존재하지 않는 워크스페이스다
   (스택트레이스 없이 메시지 한 줄만 남는다 — 로그에서 확인한다).
   **`usage-report`와 같은 이유로 이 프로필도 아무것도 면제하지 않는다** — 본문 암호화
   키 전체 세대·LLM provider 조립을 그대로 요구하므로, `docker compose run` 은 위처럼
   `backend-api` 서비스(그 환경변수 전부)로 돌려야 기동 자기점검을 통과한다.
3. **확인한다.** 인증된 그 워크스페이스 소유자로 `GET /workspaces/{workspace_id}/credits`를
   불러 잔액·거래 1건이 반영됐는지 본다(화면이면 `/usage` 크레딧 카드).
4. **집행 상태를 유지한다.** 운영 기본값은 `EASYDOC_CREDITS_ENFORCED=true`다. 미결제·만료·
   소진 계정은 가용 크레딧이 없으므로 문서 등록이 402로 거절되고, Start 테스트 결제를
   완료하면 그 시점부터 한 달 50크레딧이 설정된다. `users.is_admin=true`인 계정도 같은
   규칙을 적용한다. 장애 보상·정정으로 수동 조정한 경우에만 위 1~3단계로 결과를 확인한다.

## 가입 크레딧은 이메일당 한 번

가입 크레딧(`EASYDOC_CREDITS_SIGNUP_GRANT`)은 이메일당 **정확히 한 번**만 나간다(계획
`docs/plans/2026-09-09-account-deletion.md` §6~§9 후속). 부여한 이메일의 단방향 해시
(`HMAC-SHA256(pepper, 정규화된 이메일)`)를 `signup_grant_records`(V20)에 남겨, 탈퇴한
이메일로 재가입해도 다시 부여하지 않는다 — 대신 그 사실을 이메일 인증을 마친 사용자에게
크레딧 화면(`GET /workspaces/{workspace_id}/credits`의 `signup_grant_skipped`, 계약
2.29.0)에서 고지한다.

- **`EASYDOC_CREDITS_SIGNUP_GRANT_PEPPER`가 필수다.** `EASYDOC_CREDITS_SIGNUP_GRANT`가
  0보다 크면 이 값 없이는 기동이 실패한다(`easydoc.encryption` 키 자기점검과 같은 자리 —
  조용히 부여해 버리는 fail-open을 만들지 않는다). `EASYDOC_CREDITS_SIGNUP_GRANT=0`이면
  이 값 없이도 뜬다.
- **회전하지 않는 값이다.** pepper를 바꾸면 `signup_grant_records`의 기존 행이 새
  해시와 매칭되지 않아 그 이메일이 이미 가입 부여를 받았어도 다시 부여받는다 — 배포
  뒤에는 절대 바꾸지 않는다. 유출됐다고 판단되면 회전이 아니라 별도 사고 대응 절차로
  다룬다(이 계획의 범위 밖).
- 평문 이메일은 이 표에 담기지 않는다. pepper 없이는 해시로부터 이메일을 역산할 수 없다.

## 관리자 부여

관리자는 `users.is_admin` DB 플래그다(V17, 계획 `docs/plans/2026-09-07-admin-minimum.md` §2
결정 1). 설정 파일·환경변수로 관리자를 정하지 않고, 화면에도 부여·회수 기능이 없다 —
운영자가 `admin-grant` 일회성 프로필로만 바꾼다(`credit-grant`·`usage-report`와 같은
Compose one-off, 상시 서비스가 아니다).

**사전 조건: 대상 계정의 이메일이 검증된 상태여야 한다**(`email_verified=true`). 미검증
이메일로 부여를 시도하면 exit 1이고 아무것도 바뀌지 않는다 — 이메일 미검증 계정을 도용해
관리자 권한을 얻는 경로를 막기 위해서다(계획 §5 리스크 2). 검증 여부는 대상 계정으로
`GET /auth/me`의 `email_verified`를 보거나, 본인이 이메일 인증 화면에서 인증을 마쳤는지
확인한다.

**절차:**

1. **부여한다.** `--email`은 **대상** 계정의 로그인 이메일이고, `--actor-email`은 이 CLI를
   실행하는 **운영자 자신**의 이메일이다(접속기록 의무, `usage-report`와 같은 이유 — 둘을
   혼동하지 않는다):
   ```bash
   docker compose -f compose.yml run --rm backend-worker \
     java -jar /app/easy-doc-worker.jar --spring.profiles.active=admin-grant \
     --email=operator@example.test --actor-email=<이 CLI를 실행하는 운영자 이메일>
   ```
   표준출력에 `user_id`·반영된 `is_admin` 값만 찍힌다(`관리자 권한 반영 — user_id=… is_admin=true`)
   — 이메일은 담지 않는다(`credit-grant`의 "이름·이메일은 내지 않는다"와 같은 규약). 종료
   코드 0이면 반영된 것이고, 1이면 알 수 없는 이메일·이메일 미검증·인자 오류 중 하나다
   (메시지 한 줄만 남는다 — 로그에서 확인한다).
2. **회수한다.** `--revoke` 플래그만 더한다(값을 받지 않는다):
   ```bash
   docker compose -f compose.yml run --rm backend-worker \
     java -jar /app/easy-doc-worker.jar --spring.profiles.active=admin-grant \
     --email=operator@example.test --revoke --actor-email=<이 CLI를 실행하는 운영자 이메일>
   ```
   **회수는 다음 요청부터 즉시 반영된다** — 관리자 판정은 토큰에 넣지 않고 매 요청 DB에서
   다시 읽는다(`AdminGuard`, 계획 §2 결정 2). 이미 발급된 액세스 토큰을 들고 있어도 그
   사용자의 다음 관리자 API 호출은 403 「관리자 권한이 필요합니다」다.
3. **확인한다.** 대상 계정으로 로그인해 `GET /auth/me`의 `is_admin`을 보거나(부여 뒤 계정
   메뉴에 「관리」 링크가 뜬다), 화면에서 `/admin`에 들어가 본다.

## 접속기록 점검

개인정보의 안전성 확보조치 기준이 요구하는 **접속기록 월 1회 이상 점검**을 위한
CLI다(계획 `docs/plans/2026-09-11-access-log-retention.md` §3.5). 화면은 없다 — 취급자가
운영자 한 명뿐이고 점검은 월 1회이므로 CLI 보고서로 충분하다.

관리자 API(`x-admin-only` 10개 오퍼레이션)와 CLI 프로필 셋(`usage-report`·`credit-grant`·
`admin-grant`)의 접속·실행이 `personal_data_access_logs`(V22)에 자동으로 쌓인다 — 이
점검 자체는 그 표를 읽기만 한다.

**매달 한 번:**

```bash
docker compose -f compose.yml run --rm -v "$PWD:/out" backend-worker \
  java -jar /app/easy-doc-worker.jar --spring.profiles.active=access-log-report \
  --out=/out/access-log-report.csv
```

인자를 생략하면 지난달 전체다(`--from=YYYY-MM-DD --to=YYYY-MM-DD`로 지정 가능,
366일 초과는 거절). 표준출력에 기간·총 건수·거절 건수·취급자별 횟수·업무별 횟수가
찍히고, `--out`(BOM 포함 UTF-8 CSV)에는 원시 목록(건마다 취급자·접속 일시·접속지·업무·
조회 범위·성공 또는 거절)이 실린다. **거절(rejected) 건이 있으면 그 기간에 권한 없는
접근 시도가 있었다는 뜻**이니 원시 목록에서 어떤 계정이 어떤 업무를 시도했는지 확인한다.

**점검을 수행했다는 사실 자체는 이 CLI가 기록하지 않는다** — 위 CSV 파일이 그 증거이고,
보관은 운영 절차(예: 발송한 메일함, 사내 문서함)로 한다.

## 어드민 화면 운영

`/admin` 화면(계약 2.25.0)은 관리자로 로그인하면 계정 메뉴 「관리」 링크로 들어간다 — 탭
다섯이다: 「사용자 의견」(최신순 의견·만족도·사용 의향·소요 시간), 「워크스페이스」(검색·크레딧 조회·수동 조정), 「세금계산서」(상태별 목록·발급/거절
처리), 「오류」(기간별 실패 코드 집계·최근 목록), 「공지」(작성·활성 토글·본문 고치기).

**크레딧·구독·세금계산서의 단위:**

- 이 셋은 계정이 아니라 **작업 공간(워크스페이스)** 단위다. 한 계정(로그인 이메일)이 작업
  공간을 여러 개 만들 수 있고, 잔액·구독·세금계산서 요청은 작업 공간마다 따로 쌓인다. 그래서
  「워크스페이스」 탭은 계정별로 한 줄을 그리고, 작업 공간이 둘 이상인 계정은 그 줄의
  드롭다운에서 하나를 고른 뒤 「관리」를 누른다 — 크레딧은 고른 그 작업 공간에만 들어간다.
  다만 **계정별 묶음은 지금 보고 있는 쪽(한 쪽에 20개) 안에서만 성립한다** — 목록은 생성일
  내림차순이라 한 계정의 작업 공간이 여러 쪽에 흩어질 수 있으니, 그 계정 것을 한자리에서
  보려면 소유자 이메일로 검색한다.

**화면이 대신하는 CLI 작업:**

- 위 「크레딧 충전」 1~3단계(`credit-grant` 프로필) — 「워크스페이스」 탭 상세의 크레딧
  조정 폼이 같은 서비스 경로(`AdminCreditAdjustmentService`)를 쓴다. 관리자가 화면에서
  조정하면 거래에 `actor_user_id`(V17)가 남아 누가 조정했는지 감사할 수 있다 — CLI
  경로(`credit-grant`)는 이 필드가 비어 있다.
- 기존 기록의 `invoice-handle` 프로필 — 「세금계산서」 탭의 처리 폼이 같은
  유스케이스(`InvoiceRequestService.handle`)를 쓴다. `handled_by`(V17)가 남고, 처리 뒤
  요청자 메일은 CLI 경로와 동일하게 나간다.
- 사용량 조회 — 「워크스페이스」 탭 목록·상세가 그 워크스페이스의 이번 달 사용량을
  보여준다(`UsageQueryService` 재사용). 오류 조회는 「오류」 탭이 기간별로 보여준다.

**CLI로만 남는 것:**

- **`usage-report` CSV 산출** — 월간 청구서를 사람이 만들 때 쓰는 원본 파일이다. 화면의
  `GET /admin/usage`(`AdminUsageResponse`)는 같은 행을 JSON으로 화면 조회용으로만 내고,
  BOM 포함 CSV 파일 자체는 여전히 `usage-report` 프로필이 만든다 — 위 「월간 청구」 1~2단계
  그대로다.
- **`admin-grant`(관리자 부여·회수)** — 위 「관리자 부여」절 그대로다. `/admin` 화면 어디에도
  다른 계정을 관리자로 만들거나 회수하는 조작이 없다(계획 §2 결정 1 "이 API로는 바꿀 수
  없다") — 관리자 후보 계정을 늘리는 조작은 운영자가 서버에 직접 접근할 수 있을 때만
  일어나야 한다는 판단이다.

닫기(공지 배너)·워크스페이스 검색 같은 화면 전용 조작은 계약에 없다 — 서버 상태를
바꾸지 않는 순수 화면 기능이기 때문이다.

---

## 게이트 ① 판정

`docs/master-plan.md` §9의 **게이트 ①**(파일럿 실무자 검증 → 단계 2 진행)을 판정하는 절차다.
성공 기준의 정본은 §4.0의 두 문장이다 — 파일럿 실무자가 실제 문서 10건을 처리했을 때
① 외주 대비 시간이 유의미하게 단축되고 ② "이 결과물을 다듬어 실제로 배포하겠다"고 답하는 것.

위 「확인 순서」는 스택이 도는지 보는 스모크 테스트이고, 이 절은 **제품이 통과했는지**를 본다.
둘은 다른 판정이다.

### 대상과 규모

- 파일럿 기관 1~2곳(§7 KPI의 「파일럿 기관 1~2곳 확보」와 같은 규모).
- 실무자가 **실제 업무 문서 10건**을 처리한다.
- **10건은 기관 합산이다.** 한 사람이 10건을 채워야 하는 것이 아니고, 기관이 둘이면
  합쳐서 10건이면 된다. 다만 한 사람이 10건을 전부 채우면 표본이 한 사람의 취향이 되므로,
  가능하면 실무자 2인 이상으로 나눈다.

### 사전 조건

- **실제 LLM provider 키와 유료 호출 승인.** `EASYDOC_LLM_PROVIDER=fake`는 고정 문장을
  돌려주므로 품질 판단이 성립하지 않는다 — fake로 채운 10건은 이 게이트의 표본이 아니다.
  비용과 범위는 사용자가 승인한 뒤에 켠다(프로젝트 `CLAUDE.md` 모델·비용 정책).
- **개인정보가 든 문서는 지양하도록 안내한다.** 이 제품은 공공 배포 문서를 전제하며
  개인정보 마스킹을 하지 않으므로(master-plan §3.2 「제품 전제」, 2026-09-07), 올린 본문은
  그대로 provider로 나간다. §8 리스크 표의 「개인정보가 든 문서가 올라와 그대로 전송」이 이
  자리다.
- 기관의 **기존 방식 소요**를 착수 전에 인터뷰로 받아 아래 「기존 방식 소요」 칸에 적는다.
  이 값이 없으면 기준 ③을 판정할 대조군이 없다(기준 ①은 배포 의향 건수라 대조군이 필요 없다).
- **게이트 ⓪(긴 문서 처리)이 먼저 판정돼 있어야 한다** — `docs/master-plan.md` §9.
  2026-08-27 실측에서 `docs/golden`의 실제 공개 문서 중 가장 작은 hwpx 3건·pdf 1건이
  **모두 4,000자 상한에서 422**였다. 실무 문서가 상한에 걸리는 채로 파일럿을 돌리면
  실무자가 문서를 손으로 잘라 넣게 되고, 그 시간은 제품이 만든 시간이 아니라서
  **기준 ③(시간 단축)의 측정이 성립하지 않는다.** 상한 상향으로 끝날지 분할 변환이
  필요할지는 그 게이트의 측정이 정한다.

### 기록 방법

수기 입력은 **검수 화면 하단의 피드백 폼 제출 한 번**이 전부다
(배포 의향 · 품질 만족도 1~5 · 이번 건 소요 시간(분) · 자유 의견(선택)).
나머지는 시스템이 남긴다 — 처리 건수·상태·토큰은 `conversions`가, 소요 지표와 수정률은
피드백 저장 시점에 계산돼 `conversion_feedback`에 평문 숫자로 들어간다.

피드백 표는 **문서 30일 보존 파기와 분리돼 있다**(FK 없음). 문서가 파기돼도 판정 근거는 남는다.
자유 의견만 AEAD로 봉인되므로 집계 스크립트는 읽지 않는다 — 열람이 필요하면
관리자 계정으로 계정 메뉴 「관리」 → 「사용자 의견」에서 확인한다(계약 2.32.0, GET /admin/feedback).
보존 기간이 끝나 자유 의견이 파기되면 척도만 남는다. 사용자에게는 제출 완료 표시를 남기고 입력 폼을 숨긴다.

### 통과 기준 — **확정(2026-09-04)**

아래 숫자는 2026-09-04 사용자가 제안값 그대로 확정했다. 이후 숫자를 바꿀 때는 이 절에 날짜를 남긴 변경 기록을 추가한다.

| # | 기준 | 확정값 | 판정 |
|---|---|---|---|
| 1 | 배포 의향이 `as_is`(그대로 쓸 수 있다) 또는 `with_edits`(조금 고쳐서 쓰겠다)인 건수 | 10건 중 **8건 이상** | 스크립트 |
| 2 | 품질 만족도 평균 | **3.5 이상** | 스크립트 |
| 3 | 문서 1건 소요 시간의 중앙값이 기존 방식 소요 대비 유의미하게 짧을 것 | — | **사람** |

- 기준 3은 자동 판정하지 않는다. 기존 방식 소요는 기관마다 다르고(외주 발주 리드타임이
  주 단위인 곳과 내부 인력이 하루에 끝내는 곳이 같은 임계값을 쓸 수 없다) 그 값은
  인터뷰로만 들어온다. 스크립트는 **중앙값을 내고, 판단은 사람이 한다.**
- **표본 10건은 통계적으로 작다.** §7의 경고("경계값에서의 재실행·표본 확대 판단은 사람이
  하며, 자동 재시도로 가리지 않는다")를 그대로 적용한다. 8/10과 7/10의 차이는 한 사람의
  그날 기분만큼도 안정적이지 않다 — 경계값이면 표본을 늘리거나 다시 돌린다.

**기존 방식 소요(인터뷰 기록)**

| 기관 | 문서 종류 | 기존 방식 | 1건 소요 | 출처·일자 |
|---|---|---|---|---|
| _(파일럿 착수 시 채운다)_ | | | | |

### 집계

문서 보존 만료(기본 30일) **전에** 실행한다. 지표 표는 파기 대상이 아니지만, 판정 중
원문·변환 결과를 대조해야 할 때 그쪽은 이미 사라져 있다.

수정률(`edit_distance`) 표본은 **두 가지 이유로** 전체 표본보다 작을 수 있다(2026-09-04,
`edit_distance_skip_reason` 컬럼 추가 — `V4__conversion_feedback_edit_distance_skip_reason.sql`).
검수 수정본 자체가 없으면(`no_review`) 애초에 잴 것이 없고, 수정본은 있지만 셀 예산
(`easydoc.feedback.edit-distance-cell-budget`)을 넘으면 계산을 포기한다(`budget_exceeded`,
요청 스레드 CPU 상한, `core/text/EditDistance.kt`). 두 경우 모두 `edit_distance`가 `NULL`로
남지만 원인이 다르다 — `budget_exceeded`는 검수자가 실제로 문서를 수정했는데도 표본에서
빠지는 경우라 예산을 올릴지 판단할 근거가 되고, `no_review`는 검수자가 그대로 쓸 만하다고
판단해 수정본 자체를 내지 않은 경우다. `scripts/pilot-report.sql`의 「③-1 수정률 표본
구성」이 이 둘과 「측정됨」을 나눠 낸다 — 수정률 평균·중앙값을 읽을 때는 그 표를 **함께
읽는다.**

```bash
docker compose -f compose.yml exec -T postgres \
  psql -U postgres -d easydoc -f - < scripts/pilot-report.sql
```

### 파일럿 종료 정리 — `conversion_feedback`

**순서는 집계 → 판정 기록 → 이 정리다.** 아래 「판정 기록」을 남긴 **직후**에 실행한다.
집계 전이나 판정 기록 전에 실행하면 판정 근거를 스스로 지우는 것이 된다.

판정이 끝나면 `conversion_feedback`을 정리한다. 이 표는 **문서 30일 파기의 사슬 밖**이다 —
파기는 `documents` → `conversions` → `conversion_jobs`로만 이어지고 피드백 표에는 FK가 없다
(판정 근거를 남기려고 의도한 설계다). 그 결과 이 표에는 TTL도 purge도 없어서
**아무도 지우지 않으면 영구히 남는다.**

**→ 갱신(2026-09-04):** 아래 ⒜ 정책은 이제 worker의 보존 파기 배치(`RetentionPurgeScheduler`
→ `PurgeFeedbackComments` → `JdbcFeedbackCommentPurge`)가 매일 자동으로 수행한다 —
`easydoc.feedback.comment-retention-days`(기본 30일, env `EASYDOC_FEEDBACK_COMMENT_RETENTION_DAYS`)
보다 오래된 의견의 세 열만 `NULL`로 만들고 척도 숫자는 그대로 둔다. 나이 판정은
`submitted_at`(마지막 재제출 시각)이다 — 키 회전은 `updated_at`만 밀고 `submitted_at`은
밀지 않으므로 회전이 삭제 시계를 늦추지 않는다(`FeedbackProperties` KDoc). 이 절차가
여전히 남는 이유는 둘이다: ⑴ 파일럿 종료 직후 배치 주기(기본 매일 03:00)를 기다리지 않고
**즉시** 비우고 싶을 때, ⑵ ⒝(표를 통째로 지우는 선택)는 자동화 대상이 아니다 — 척도
숫자까지 지우는 것은 사람이 판정 기록을 문서로 남긴 뒤 스스로 판단할 일이라 배치가
대신하지 않는다.

자유 의견 칸이 문제다. AEAD로 봉해 두었지만 **봉인은 기밀성이지 삭제가 아니다** — 키는
운영 마스터 키라 계속 열린다. 그리고 그 칸에는 검수자가 문서 본문 조각을 그대로 붙여 넣는
일이 실제로 일어나고(`V2__conversion_feedback.sql`의 주석 — "○○동 ○○○님께 안내드립니다
부분이 어색합니다"), 개인정보 마스킹이 없으므로(master-plan §3.2 「제품 전제」)
그 조각의 **이름·주소·전화번호는 어디서도 가려지지 않는다.**

**선택지는 둘이다.**

**⒜ 자유 의견만 비운다 (기본 권고, 2026-09-04부터 매일 배치로도 자동 실행)**

`comment_encrypted`·`encryption_scheme`·`key_version` 세 열을 `NULL`로 만든다.
개인정보가 들어오는 칸이 사라지고 **척도 숫자(배포 의향·품질 만족도·소요 시간)와
수정률 지표는 남는다.** 나중에 판정을 되짚거나 영업·계약 자료로 쓸 수 있다 —
없앨 이유가 있는 것은 본문 조각이지 본문에 대한 척도가 아니다. 그래서 이쪽이 기본이다.

아래 수기 명령은 이제 **즉시 실행하고 싶을 때만** 쓴다 — 30일이 지난 의견은 배치가
어차피 다음 03:00에 비운다. 파일럿 종료 직후처럼 배치를 기다리지 않고 지금 비우고
싶을 때, 또는 `easydoc.feedback.comment-retention-days`를 짧게 바꿔 놓지 않은 채
당장 정리해야 할 때 그대로 쓴다.

```bash
# 세 열을 반드시 함께 NULL 로 만든다. 스키마에 「셋이 함께 있거나 함께 없다」 CHECK 가
# 걸려 있어(ck_conversion_feedback_comment_scheme_paired,
# ck_conversion_feedback_comment_key_version_paired) 하나만 비우면 거절된다.
docker compose -f compose.yml exec -T postgres \
  psql -U postgres -d easydoc -c \
  "UPDATE conversion_feedback SET comment_encrypted = NULL, encryption_scheme = NULL, key_version = NULL;"
```

**⒝ 표를 통째로 지운다**

판정 기록 문서(`docs/plans/`)에 집계 출력과 결론을 이미 남긴 뒤라면 이쪽이 깔끔하다.
표가 사라지므로 되짚을 근거는 그 문서에만 남는다.

```bash
docker compose -f compose.yml exec -T postgres \
  psql -U postgres -d easydoc -c "DELETE FROM conversion_feedback;"
```

**이것이 수기 절차인 이유**: 제품에 삭제 요청을 처리하는 경로가 아직 없다 — 계정 삭제
기능 자체가 없다(계약 `contracts/easy-doc-v1.yaml`의 오퍼레이션에 없다). master-plan §3.2가
약속한 "삭제 요청 시 즉시 파기"를 이 표에 대해서는 사람이 대신 실행하는 것이다.
자동화는 그 경로가 제품에 생길 때 함께 선다(`docs/kotlin-redevelopment-backlog.md`
「1.1 추후 개선 항목」).

### 판정 기록

- 판정 근거와 결론을 `docs/plans/`에 판정 기록 문서로 남긴다(집계 출력·인터뷰 값·사람 판단).
- `docs/master-plan.md` §9의 게이트 ① 줄에 결과를 반영한다.


## 휴대폰 인증(SENS) 운영

결제 시작(구독 checkout·토스 카드 등록)은 이메일 인증에 더해 **휴대폰 인증**을 요구한다
(계약 2.37.0, PR #123·#126). 국내 `010` 번호를 처음 인증하면 체험 5크레딧을 한 번 지급한다.
번호 평문은 저장하지 않고 pepper HMAC 지문만 `phone_trial_grant_records`(V26)에 남긴다.
문자는 NAVER Cloud SENS로 나간다.

### 설정

`compose.pilot.yml`은 `EASYDOC_SMS_PROVIDER=sens`를 **고정**하고 아래 다섯 값을 `.env`에서
필수로 받는다. 하나라도 비면 `docker compose ... config` 단계에서 실패하므로 기동 전에 잡힌다.
값이 있어도 형식이 틀리면 백엔드가 `ConfigurationException`으로 기동을 거부한다
(`SmsConfiguration.requireSensConfigured`, `AuthConfiguration`의 pepper 점검).

```dotenv
EASYDOC_SENS_SERVICE_ID=<SENS 콘솔 > SMS > 프로젝트의 서비스 ID>
EASYDOC_SENS_ACCESS_KEY=<NAVER Cloud API 인증키 Access Key>
EASYDOC_SENS_SECRET_KEY=<같은 인증키의 Secret Key>
EASYDOC_SMS_FROM=<SENS 콘솔에서 등록·승인된 발신번호, 숫자만>
EASYDOC_PHONE_VERIFICATION_PEPPER=<openssl rand -hex 32 결과>
```

- **발신번호는 SENS 콘솔에서 등록·승인이 끝난 번호여야 한다.** 미승인 번호는 API가 거절한다.
- **`EASYDOC_PHONE_VERIFICATION_PEPPER`는 회전하지 않는다.** 바꾸면 기존 체험 지급 이력과
  대조가 끊겨 같은 번호가 다시 5크레딧을 받는다. 가입 크레딧 pepper
  (`EASYDOC_CREDITS_SIGNUP_GRANT_PEPPER`)와 **별개 값**이며 fallback은 없다(PR #123 리뷰
  후속 f3f47f70).
- 한도는 설정값이다: 코드 유효 5분, 재발송 60초, 시도 5회(`EASYDOC_PHONE_VERIFICATION_*`).
  만료 코드는 인증 산출물 파기 배치(`ExpiredAuthArtifactPurge`)가 24시간 안에 지운다.
- 로컬·CI·e2e는 `fake`다. 문자가 나가지 않고 `e2e` 프로필의 `/__e2e/sms/latest`로만 되읽는다.
  운영 오버레이는 `fake`를 허용하지 않는다.

### 배포 뒤 실발송 확인 (첫 배포·키 교체 때마다)

1. 운영자 계정으로 로그인해 계정 설정 화면에서 본인 휴대폰 번호로 인증을 요청한다.
2. 문자가 **실제로 도착**하는지 본다. 도착하지 않으면 SENS 콘솔의 발송 이력에서 결과 코드를
   확인한다 — 앱 로그에는 번호·코드가 남지 않으므로(개인정보 불변식) 콘솔이 유일한 대조 수단이다.
3. 코드를 넣어 확인한 뒤 `GET /auth/me`의 `phone_verified`가 `true`이고 크레딧 화면에 체험
   5크레딧이 반영됐는지 본다.
4. 확인 일시·발신번호·결과를 이 문서 아래 「판정 기록」과 같은 방식으로 남긴다. **2026-09-17
   현재 실서버 실발송 확인 기록은 없다.**

### 장애 시

- SENS 장애나 키 만료면 인증 요청이 502/503으로 실패하고 **결제 시작이 막힌다.** 관리자 수동
  인증이나 우회 경로는 없다(의도적 — 우회가 생기면 중복 지급 통제가 무너진다).
- 이미 인증된 사용자는 영향이 없다. 체험 크레딧 정정이 필요하면 「크레딧 수동 조정」을 쓴다.
- 비용은 SENS 건당 과금이다. 월간 사용량 확인 때 SENS 콘솔 사용량도 함께 본다.


## 토스 테스트 구독 운영

카드 등록·월 승인·worker 갱신·환불·영수증·키 교체·웹훅 설정은 [토스 테스트 구독 결제](plans/2026-09-13-toss-test-billing.md)를 따른다. 공개 체험 키로 실제 토스 테스트 API E2E를 검증했으며 라이브 결제는 차단한다. 관리자 환불은 작업 공간 상세의 테스트 결제 내역에서 처리한다. 환불과 구독 갱신 중단은 별도 동작이다.

## 검색 엔진 노출 운영 절차

### 배포 산출물

프런트엔드 이미지에 다음이 포함된다(계획 `docs/plans/2026-10-02-search-engine-exposure.md` 참고):
- `/`는 빌드 시 프리렌더링한 `landing.html`(JS 없이 읽을 수 있음)
- 그 외 라우트는 기존 SPA 셸 `index.html`에 `noindex` 메타
- `robots.txt`: 전 경로 크롤 허용에 `/api/`만 차단, `Sitemap` 줄 포함. 색인 제어는 셸의 `noindex` 메타가 맡는다 — `Disallow`된 경로는 크롤러가 `noindex`를 읽지 못해 오히려 색인될 수 있다
- `sitemap.xml`: `https://easydoc.kr/` 하나의 URL, `lastmod`은 빌드 날짜

### 운영자 체크리스트

- [ ] 구글 서치콘솔: 도메인 속성 생성 → DNS TXT 등록(또는 `google-site-verification` 메타 토큰을 개발자가 `frontend/index.html`에 추가)
- [ ] 네이버 서치어드바이저: 사이트 등록 → `naver-site-verification` 토큰 받음 → 개발자가 `frontend/index.html`에 추가
- [ ] 배포 뒤: 서치콘솔에서 `https://easydoc.kr/` URL 검사 → 색인 요청, 네이버에서 robots.txt 수집 확인 → 사이트맵 제출 → `/` 수집 요청

### 프런트엔드 이미지 재빌드가 먼저다

`landing.html`·`robots.txt`·`sitemap.xml`은 빌드 산출물이라 프런트엔드 이미지를 다시 빌드한
뒤에만 존재한다. 위 「배포」 절차(`./docker_startup.sh restart` 또는 같은 절의 compose
`up -d --build`)를 그대로 쓰며, **운영 변경이므로 사용자의 명시적 승인 뒤에만 수행한다.**
재빌드 뒤 컨테이너에 파일이 올라갔는지 확인한다.

```bash
docker compose -f compose.yml -f compose.pilot.yml exec frontend ls /usr/share/nginx/html/landing.html
```

### 호스트 nginx 변경 (저장소 밖, `/etc/nginx/sites-available/easydoc_kr`)

**이 단계도 운영 변경으로, 사용자의 명시적 승인 뒤에만 수행한다.**

저장소의 미러 파일 `ops/nginx/easydoc.kr.conf`가 적용할 내용의 기준이다 — 손으로 스니펫을
끼워 넣지 않고 이 파일을 설치하거나 같은 diff를 적용한다. `www.easydoc.kr`을 apex로 301
보내는 전용 443 server 블록이 들어 있다 — 다만 인증서에 www 이름이 없어 인증서를 검증하는
클라이언트는 그 블록에 닿지 못하고, www가 실제로 넘어가는 길은 80 server 블록의 301이다.
설치·검증 명령은 위 「배포」 절과 같다.

```bash
sudo install -m 644 ops/nginx/easydoc.kr.conf /etc/nginx/sites-available/easydoc_kr
sudo nginx -t
sudo systemctl reload nginx
```

### 배포 뒤 검증

```bash
curl -s https://easydoc.kr/ | grep -c '<h1'
curl -s https://easydoc.kr/guide | grep -c noindex
curl -sI https://easydoc.kr/robots.txt
curl -sI https://easydoc.kr/sitemap.xml
curl -sI http://www.easydoc.kr/
```

예상 결과: 첫 번째 1 이상(본문 제목), 두 번째 1(SPA 셸에만 noindex), 셋째·넷째 200(정적 파일), 다섯째 301 + Location 헤더에 `https://easydoc.kr/`(www는 http로 본다 — 인증서에 www 이름이 없어 `https://www`는 301 전에 TLS에서 끊긴다).

`/guide`, `/terms`, `/privacy`, `/login`, `/signup`은 의도적으로 색인 대상에서 제외되며, 후속 계획은 계획 파일 §8을 참고한다.
