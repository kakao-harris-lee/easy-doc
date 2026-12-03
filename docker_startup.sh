#!/usr/bin/env bash
# easy-doc Compose 기동 스크립트.
#
#   ./docker_startup.sh            # 빌드 후 기동(--build --wait), 상태·주소 출력
#                                  # (production 모드는 빌드 없이 기동)
#   ./docker_startup.sh logs       # backend-api·backend-worker 로그 추적
#   ./docker_startup.sh status     # 컨테이너 상태
#   ./docker_startup.sh restart    # down 후 재기동 — 컨테이너를 다시 만든다.
#                                  # DB 볼륨은 유지하고 재빌드한다(production은 빌드 없이).
#   ./docker_startup.sh down       # 중지 (DB 데이터 유지)
#   ./docker_startup.sh reset      # 중지 + DB 볼륨 삭제(확인 질문 있음).
#                                  # production 모드에서는 거부한다.
#
# EASYDOC_DEPLOYMENT_MODE=pilot이면 compose.pilot.yml을 함께 적용한다. production이면
# compose.pilot.yml과 compose.production.yml을 함께 적용하고 --build를 쓰지 않는다 —
# 운영 서버에서는 이미지를 만들지 않고 빌드 호스트에서 적재한다
# (ops/production/ship-images.sh, docs/production-runbook.md). mode가 auto이거나 비어
# 있으면 EASYDOC_APP_PUBLIC_BASE_URL이 localhost인지 보고 local/pilot을 선택한다 —
# production은 자동으로 고르지 않고 운영자가 .env에 명시한다.
# 전제: Docker 실행 중, 저장소 루트에 .env 존재(.env.example 참고).
# 비밀값은 .env 에만 둔다 — 이 스크립트는 값을 출력하지 않는다.
set -euo pipefail

cd "$(dirname "$0")"

COMPOSE=(docker compose -f compose.yml)

dotenv_value() {
  local key="$1"
  local value

  [ -f .env ] || return 0
  value="$(sed -n "s/^${key}=//p" .env | tail -n 1)"
  value="${value%$'\r'}"
  if [[ "${value}" == \"*\" ]] || [[ "${value}" == \'*\' ]]; then
    value="${value:1:${#value}-2}"
  fi
  printf '%s' "${value}"
}

PUBLIC_BASE_URL="${EASYDOC_APP_PUBLIC_BASE_URL:-$(dotenv_value EASYDOC_APP_PUBLIC_BASE_URL)}"
DEPLOYMENT_MODE="${EASYDOC_DEPLOYMENT_MODE:-$(dotenv_value EASYDOC_DEPLOYMENT_MODE)}"
DEPLOYMENT_MODE="${DEPLOYMENT_MODE:-auto}"

if [[ "${DEPLOYMENT_MODE}" == "auto" ]]; then
  case "${PUBLIC_BASE_URL}" in
    ""|http://localhost*|https://localhost*|http://127.0.0.1*|https://127.0.0.1*)
      DEPLOYMENT_MODE=local
      ;;
    *)
      DEPLOYMENT_MODE=pilot
      ;;
  esac
fi

SUBCOMMAND="${1:-up}"

# 운영 서버 표식. ops/production/bootstrap-server.sh 가 root 로 1회 만들며 저장소 밖에 있다
# (체크아웃·복사로 옮겨오지 않는다). 이 파일이 있는 호스트에서 production 이 아닌 모드로
# **기동**하면 compose.production.yml 이 빠진 채 `--build` 가 붙어 서비스 서버에서 이미지를
# 빌드하게 된다 — 그래서 up·restart 만 멈춘다.
#
# 나머지 하위명령(logs·status·down·reset)은 막지 않는다. 장애 중에 로그를 보거나 멈추는
# 길을 모드 오타 때문에 닫으면 안 된다. 대신 그때도 **파일 세트는 production 으로 고친다** —
# `-f compose.yml` 만으로 `down` 하면 postgres-backup 이 남는다. 파일럿 호스트에는 이
# 파일이 없으므로 아래 블록 전체가 걸리지 않는다(표식 없음 = 종전 동작 그대로).
readonly PRODUCTION_MARKER='/etc/easydoc-production'
if [ -e "${PRODUCTION_MARKER}" ] && [[ "${DEPLOYMENT_MODE}" != "production" ]]; then
  case "${SUBCOMMAND}" in
    up|restart)
      cat >&2 <<EOF
이 호스트는 운영 서버 표식(${PRODUCTION_MARKER})을 가지고 있는데 실행 모드가
'${DEPLOYMENT_MODE}'입니다. .env 에 EASYDOC_DEPLOYMENT_MODE=production 을 두려던 것이
아닌지 확인하세요 — 이 모드로는 compose.production.yml 이 적용되지 않고 이 서버에서
이미지를 빌드하려 합니다. 자세한 절차는 docs/production-runbook.md 를 보세요.
EOF
      exit 1
      ;;
    *)
      echo "경고: 운영 서버 표식(${PRODUCTION_MARKER})이 있는데 실행 모드가 '${DEPLOYMENT_MODE}'입니다." >&2
      echo "      '${SUBCOMMAND}'는 그대로 실행하되 Compose 파일은 production 세트로 맞춥니다." >&2
      echo "      .env 에 EASYDOC_DEPLOYMENT_MODE=production 을 넣으세요." >&2
      DEPLOYMENT_MODE=production
      ;;
  esac
fi

# 운영 서버에서는 이미지를 만들지 않는다 — up/restart가 --build를 붙이지 않게 비운다.
BUILD_FLAG=(--build)

case "${DEPLOYMENT_MODE}" in
  local)
    ;;
  pilot)
    [ -f compose.pilot.yml ] || { echo "compose.pilot.yml이 없습니다." >&2; exit 1; }
    COMPOSE+=(-f compose.pilot.yml)
    ;;
  production)
    [ -f compose.pilot.yml ] || { echo "compose.pilot.yml이 없습니다." >&2; exit 1; }
    [ -f compose.production.yml ] || { echo "compose.production.yml이 없습니다." >&2; exit 1; }
    COMPOSE+=(-f compose.pilot.yml -f compose.production.yml)
    BUILD_FLAG=()
    ;;
  *)
    echo "EASYDOC_DEPLOYMENT_MODE는 auto, local, pilot, production 중 하나여야 합니다." >&2
    exit 1
    ;;
esac

require() {
  command -v "$1" >/dev/null 2>&1 || { echo "필요한 명령이 없습니다: $1" >&2; exit 1; }
}

preflight() {
  require docker
  docker info >/dev/null 2>&1 || { echo "Docker 데몬에 연결할 수 없습니다. Docker Desktop 을 먼저 실행하세요." >&2; exit 1; }
  [ -f .env ] || { echo ".env 가 없습니다. .env.example 을 복사해 값을 채우세요." >&2; exit 1; }
  # 누락·오타를 기동 전에 잡는다(값은 출력하지 않는다).
  "${COMPOSE[@]}" config -q
  echo "Compose 실행 모드: ${DEPLOYMENT_MODE}"
}

print_endpoints() {
  if [[ "${DEPLOYMENT_MODE}" != "local" ]]; then
    cat <<EOF

기동 완료 (${DEPLOYMENT_MODE}).
  프런트          ${PUBLIC_BASE_URL:-EASYDOC_APP_PUBLIC_BASE_URL을 설정하세요}
  API 헬스체크    ${PUBLIC_BASE_URL:-EASYDOC_APP_PUBLIC_BASE_URL을 설정하세요}/api/health
  PostgreSQL      Docker 내부 네트워크 전용 (호스트 포트 없음)

로그: ./docker_startup.sh logs   중지: ./docker_startup.sh down
EOF
    return
  fi

  cat <<'EOF'

기동 완료 (local).
  프런트          http://localhost:8080
  API 헬스체크    http://localhost:8100/health
  PostgreSQL      127.0.0.1:5432 (호스트 전용 바인딩)

구글 로그인 콜백은 프런트 주소 기준 http://localhost:8080/auth/google/callback 입니다.
Google Cloud Console 의 redirect URI 와 .env 의 EASYDOC_OAUTH_GOOGLE_REDIRECT_URIS 에
그 주소가 있어야 합니다(Vite 개발 서버로 띄우면 5173).
로그: ./docker_startup.sh logs   중지: ./docker_startup.sh down
EOF
}

case "${SUBCOMMAND}" in
  up)
    preflight
    # local·pilot에서는 --build 를 빼지 않는다: 코드를 고친 뒤 up 만 하면 옛 이미지가
    # 그대로 뜬다(README). production에서는 BUILD_FLAG가 비어 있다 — 그 서버는 이미지를
    # 만들지 않고 .env의 BACKEND_IMAGE·FRONTEND_IMAGE 태그로 적재된 이미지를 띄운다.
    "${COMPOSE[@]}" up -d "${BUILD_FLAG[@]}" --wait
    "${COMPOSE[@]}" ps
    print_endpoints
    ;;
  restart)
    preflight
    # down 은 컨테이너와 네트워크를 지우고 named volume(DB)은 남긴다. 그래서 재기동까지
    # 서비스가 끊기며, 그 사이 restart 정책도 없다(컨테이너 자체가 없다). mem_limit·
    # oom_score_adj 같은 HostConfig 변경은 이 경로로만 반영된다.
    "${COMPOSE[@]}" down
    "${COMPOSE[@]}" up -d "${BUILD_FLAG[@]}" --wait
    "${COMPOSE[@]}" ps
    print_endpoints
    ;;
  logs)
    "${COMPOSE[@]}" logs -f backend-api backend-worker
    ;;
  status)
    "${COMPOSE[@]}" ps
    ;;
  down)
    "${COMPOSE[@]}" down
    ;;
  reset)
    # 운영 DB를 지우는 길을 열어 두지 않는다. 운영 서버에서 볼륨을 지워야 하는 경우는
    # 이관 실패 복구뿐이고, 그때는 docs/production-runbook.md 「데이터 이관」의 절차대로
    # 백업을 확인한 뒤 compose 명령을 직접 입력한다 — 확인 질문 하나를 잘못 눌러서
    # 되는 일이 아니다.
    if [[ "${DEPLOYMENT_MODE}" == "production" ]]; then
      cat >&2 <<'EOF'
production 모드에서 reset 은 거부합니다 — DB 볼륨(easy-doc_postgres_data)을 지우는 명령입니다.
운영 데이터를 지워야 한다면 docs/production-runbook.md 「데이터 이관」을 먼저 읽고,
백업(backups/postgres/latest.dump)을 확인한 뒤 compose 명령을 직접 실행하세요.
EOF
      exit 1
    fi
    read -r -p "DB 볼륨(easy-doc_postgres_data)까지 삭제합니다. 계속할까요? [y/N] " answer
    [[ "${answer}" =~ ^[Yy]$ ]] || { echo "취소했습니다."; exit 0; }
    "${COMPOSE[@]}" down -v
    ;;
  *)
    echo "사용법: $0 [up|restart|logs|status|down|reset]" >&2
    exit 2
    ;;
esac
