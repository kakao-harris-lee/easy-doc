# Easy-Read AI

어려운 글을 누구나 읽기 쉬운 글로 다시 쓰는 도구. 내가 읽을 때도, 다른 사람에게 전할 때도 활용하며, AI가 다시 쓴 결과는 원문과 비교해 확인하고 수정할 수 있습니다.

현재 단계는 **Lean MVP**다. 전체 기획·정책·우선순위의 단일 기준 문서는 [`docs/master-plan.md`](docs/master-plan.md)이며, 기능 작업 전에 해당 문서의 우선순위(4장)와 정책 결정(3장)을 확인한다. 외부 HTTP 계약의 기준은 [`contracts/easy-doc-v1.yaml`](contracts/easy-doc-v1.yaml)이고, 지금 구현된 기능과 남은 backlog는 [`docs/kotlin-redevelopment-backlog.md`](docs/kotlin-redevelopment-backlog.md)에 있다.

## 기술 스택

- Backend: Kotlin, Spring Boot, 독립 Gradle 멀티모듈 프로젝트 (`backend-kotlin/` — `core` → `application` → `infrastructure` → `api`/`worker`)
- Database: PostgreSQL + pgvector, Flyway
- Frontend: React, TypeScript, Vite 독립 npm 프로젝트 (`frontend/`)
- Integration: OpenAPI 계약 (`contracts/`) + Docker Compose (`compose.yml`, `compose.ci.yml`)

## 개발 환경

- 비밀키는 `.env`로만 주입한다. `.env.example`을 복사해 값을 채우고, `.env`는 커밋하지 않는다.
- 로컬 인프라(PostgreSQL)는 `compose.yml`로 띄운다.

호스트에서 백엔드·프론트를 직접 돌리는 개발 경로다. 화면까지 한 줄로 띄우려면 [파일럿 데모 실행](#파일럿-데모-실행)을 본다.

### 1. 인프라 기동

```bash
docker compose up -d postgres   # 5432, 127.0.0.1에만 바인딩
```

### 2. `.env` 작성

```bash
cp .env.example .env
```

키를 채우는 법은 `.env.example`의 주석을 따른다. 최소한 `EASYDOC_AUTH_JWT_SECRET`, `EASYDOC_ENCRYPTION_KEY_V1`은 채워야 API가 기동한다(값이 비면 기동 자기점검이 실패한다). LLM 키(`OPENAI_API_KEY` 또는 `ANTHROPIC_API_KEY`)가 없어도 기동·업로드는 되지만 변환은 `failure_code: "ProviderUnavailable"`로 실패한다.

휴대폰 인증 문자(`EASYDOC_SMS_PROVIDER`)의 로컬 기본값은 `fake`다 — 실제로 문자가 나가지 않고 메모리에만 기록되며, e2e profile에서만 되읽을 수 있다. `easydoc.kr` 파일럿(`compose.pilot.yml`)은 운영 오버레이가 `sens`로 고정하므로, SENS 키(`EASYDOC_SENS_SERVICE_ID`·`EASYDOC_SENS_ACCESS_KEY`·`EASYDOC_SENS_SECRET_KEY`)와 발신번호(`EASYDOC_SMS_FROM`), 지문 pepper(`EASYDOC_PHONE_VERIFICATION_PEPPER`)가 `.env`에 없으면 compose 단계에서 바로 실패한다. 운영 절차는 [`docs/pilot-runbook.md`](docs/pilot-runbook.md)의 「휴대폰 인증(SENS) 운영」 절을 따른다.

### 3. Kotlin API 실행

```bash
cd backend-kotlin
./gradlew :api:bootRun   # API 서버 (:8000). 기동 시 Flyway 마이그레이션을 자동 적용한다
```

worker 모듈(`./gradlew :worker:bootRun --args='--spring.profiles.active=worker'`)은 변환 작업과
정기 유지보수 작업을 처리한다. 운영용 일회성 명령도 같은 worker 실행 파일을 사용한다.

### 4. 프론트 개발 서버

```bash
cd frontend
npm ci
npm run dev        # http://localhost:5173
```

이 경로는 화면(5173)과 API(8000)의 출처가 달라 **교차 출처**다 — 백엔드 CORS 허용 목록에 `http://localhost:5173`이 기본으로 들어 있다. 데모 경로(아래)는 nginx 한 호스트라 이 설정이 관여하지 않는다.

## 검증

```bash
cd backend-kotlin && ./gradlew build       # 컴파일 + 테스트 + ktlint + detekt
cd frontend && npm run check               # tsc + eslint + prettier
cd frontend && npm run test -- --run       # vitest
cd frontend && npm run build
docker compose -f compose.yml config
docker compose -f compose.yml -f compose.ci.yml --profile ci config
```

## 파일럿 데모 실행

파일럿 기관에 보여주는 경로다. 호스트에 JDK·Node가 없어도 되고, 마이그레이션·화면까지 한 줄로 끝난다.

```bash
cp .env.example .env     # 값을 채운다 (위 "2. .env 작성" 참고)
docker compose up -d --build
```

브라우저에서 **http://127.0.0.1:8080** 을 연다.

- `backend-api`가 기동하면서 Flyway로 스키마를 적용한다. `backend-worker`는 API healthcheck 통과 후, `frontend`도 API healthcheck 통과 후 뜬다.
- **`--build`를 빼지 않는다**: 코드를 고친 뒤 `docker compose up -d`만 하면 옛 이미지로 만든 컨테이너가 그대로 뜬다.
- api·worker는 같은 이미지(`easy-doc-backend:local`)에서 실행 jar와 profile을 달리한다. 프론트는 별도 이미지(`easy-doc-frontend:local`)다.
- 포트는 모두 `127.0.0.1`에만 바인딩된다(8080 화면, 8100 API). 외부 공개는 앞단 리버스 프록시(TLS·본문 크기 제한)를 두고 한다.

`https://easydoc.kr` 공개 파일럿 서버에서는 자동 재기동·DB 백업·3100 프록시 포트를 적용하는
운영 오버레이를 함께 사용한다. 환경변수, 백업 확인과 복구 리허설은
[`docs/pilot-runbook.md`](docs/pilot-runbook.md)의 「easydoc.kr 파일럿 배포」를 따른다.
서버 `.env`의 `EASYDOC_DEPLOYMENT_MODE=pilot` 설정 후에는 기동 스크립트가 오버레이를
자동 적용하므로 `./docker_startup.sh restart`를 사용해도 된다.

```bash
docker compose -f compose.yml -f compose.pilot.yml up -d --build --wait
```

```bash
curl http://127.0.0.1:8100/health   # {"status":"ok"}
docker compose logs -f backend-api
docker compose ps
docker compose down                 # 중지 (-v를 붙이면 DB 데이터까지 삭제)
```

## 현재 구현 상태

제품 런타임은 Kotlin/Spring Boot 백엔드와 React 프런트엔드다. 외부 HTTP 동작의 정본은
`contracts/easy-doc-v1.yaml`, 남은 제품 작업과 결정 사항은
[`docs/kotlin-redevelopment-backlog.md`](docs/kotlin-redevelopment-backlog.md)에서 관리한다.

## 데이터

언어 독립 골든 문서는 `data/golden/documents/`에 있고, 변환 스냅샷은 `data/golden/conversions/`에 있다. Kotlin 프롬프트·스타일 규칙·파서 fixture는 각 백엔드 모듈의 테스트 리소스에 있다. 품질 게이트와 남은 항목은 [`docs/kotlin-redevelopment-backlog.md`](docs/kotlin-redevelopment-backlog.md)에 기록한다.

## 프로젝트 경계

- 백엔드는 프런트 구현을 의존하지 않는다.
- 프런트는 백엔드 내부 클래스가 아니라 `contracts/easy-doc-v1.yaml`만 의존한다.
- 루트는 Compose, CI/CD, 계약, 공통 문서만 소유한다.
- 디렉터리별 AI Agent 범위는 각 `AGENTS.md`에 있다.

CI와 같은 컨테이너 검증은 다음 명령으로 재현한다.

```bash
docker compose -f compose.yml -f compose.ci.yml run --rm backend-check
docker compose -f compose.yml -f compose.ci.yml run --rm frontend-check
```

GitHub Actions에서는 Compose의 백엔드 검사에 사용할 이미지와 E2E용 실행 이미지를
같은 Docker 빌더에서 만들어 Gradle 의존성과 빌드 레이어를 재사용한다. 기본 브랜치
push가 GitHub Actions의 Docker 빌드 캐시를 갱신하고 PR은 기존 캐시를 읽는다.
Docker 빌드는 Actions에서 복원한 Gradle 모듈 캐시도 읽는다. 캐시에 없는
의존성은 Gradle이 원격 저장소에서 해석한다.
기본 E2E와 크레딧 집행 E2E는 같은 CI 실행에서 받은 동일한 백엔드 이미지로 기동한다.
로컬에서는 위 Compose 명령으로 검사할 수 있다. 로컬 E2E는 `frontend/e2e/run-local.sh`로 실행한다.

## 문서

| 문서 | 내용 |
|---|---|
| [`docs/master-plan.md`](docs/master-plan.md) | 마스터 기획서 — 단일 기준 문서(SSOT) |
| [`docs/codex-orchestration.md`](docs/codex-orchestration.md) | Codex 작업 순환과 검증·리뷰·비용 경계 |
| [`contracts/easy-doc-v1.yaml`](contracts/easy-doc-v1.yaml) | 외부 HTTP API 계약 |
| [`docs/kotlin-redevelopment-backlog.md`](docs/kotlin-redevelopment-backlog.md) | Kotlin 미구현 기능·재구현 요구사항 backlog |
| [`docs/plans/`](docs/plans/) | 단계별 구현 계획서 |
| [`docs/pilot-runbook.md`](docs/pilot-runbook.md) | 파일럿 세션 진행 가이드 |
| [`CLAUDE.md`](CLAUDE.md) | 개발 지침 (아키텍처·코딩·테스트·보안 규칙) |
