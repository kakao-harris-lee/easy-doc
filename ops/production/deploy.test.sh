#!/usr/bin/env bash

# ops/production/deploy.sh 의 경계 테스트. 가짜 docker·curl 명령과 로컬 git 저장소만 쓴다 —
# 실제 docker·ssh·네트워크에 닿지 않는다. 저장소 루트에서 `bash ops/production/deploy.test.sh`.
#
# 각 케이스는 템플릿(원격 bare 저장소 + 서버 클론 + 가짜 명령 + 컨테이너·이미지 상태)을
# 통째로 복사해 독립적으로 돈다. 실패하면 케이스 이름과 함께 0이 아닌 코드로 끝낸다.

set -euo pipefail

script_dir=$(cd -- "$(dirname -- "$0")" && pwd)
script="$script_dir/deploy.sh"

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# CI 러너에는 git 신원이 없다. 전역·시스템 설정도 끊어 호스트 구성이 끼어들지 않게 한다.
export GIT_CONFIG_GLOBAL=/dev/null
export GIT_CONFIG_SYSTEM=/dev/null
export GIT_AUTHOR_NAME=deploy-test GIT_AUTHOR_EMAIL=deploy-test@invalid
export GIT_COMMITTER_NAME=deploy-test GIT_COMMITTER_EMAIL=deploy-test@invalid
# 테스트는 기다리지 않는다(스크립트 기본값은 20초).
export EASYDOC_DEPLOY_SETTLE_SECONDS=0

base_path=$PATH
template="$work/template"
case_no=0
pass_no=0
CASE=init

fail() {
  printf 'FAIL [%s]: %s\n' "$CASE" "$*" >&2
  exit 1
}

assert_eq() { # 설명 기대 실제
  [ "$2" = "$3" ] || fail "$1: 기대 [$2], 실제 [$3]"
}

assert_contains() { # 설명 바늘 건초더미
  case "$3" in
    *"$2"*) ;;
    *) fail "$1: [$2] 가 없다 — [$3]" ;;
  esac
}

assert_not_contains() { # 설명 바늘 건초더미
  case "$3" in
    *"$2"*) fail "$1: [$2] 가 있으면 안 된다 — [$3]" ;;
  esac
}

# --- 템플릿 만들기 -----------------------------------------------------------

src="$work/src"
mkdir -p "$src"
(
  cd "$src"
  git init --quiet -b main .
  mkdir -p backend-kotlin/infrastructure/src/main/resources/db/migration frontend ops
  printf 'name: easy-doc\n' > compose.yml
  printf '# pilot\n' > compose.pilot.yml
  printf '# production\n' > compose.production.yml
  printf 'fun main() {}\n' > backend-kotlin/app.kt
  printf -- '-- v1\n' > backend-kotlin/infrastructure/src/main/resources/db/migration/V1__init.sql
  printf '#!/bin/sh\necho backup\n' > ops/postgres-backup.sh
  printf 'FROM alpine\n' > ops/postgres-backup.Dockerfile
  printf 'export default 1\n' > frontend/App.tsx
  git add -A
  git commit --quiet -m 'base'
  git tag c-base

  printf 'export default 2\n' > frontend/App.tsx
  git commit --quiet -am 'frontend only'
  git tag c-frontend

  printf 'fun main() { println("hi") }\n' > backend-kotlin/app.kt
  git commit --quiet -am 'backend code'
  git tag c-backend

  printf -- '-- v2\n' > backend-kotlin/infrastructure/src/main/resources/db/migration/V2__add.sql
  git add -A
  git commit --quiet -m 'migration added'
  git tag c-migration

  printf '#!/bin/sh\necho backup v2\n' > ops/postgres-backup.sh
  git commit --quiet -am 'backup script changed'
  git tag c-backup-script

  printf 'FROM alpine:3.20\n' > ops/postgres-backup.Dockerfile
  git commit --quiet -am 'backup image changed'
  git tag c-backup-image

  printf -- '-- v1 고침\n' > backend-kotlin/infrastructure/src/main/resources/db/migration/V1__init.sql
  git commit --quiet -am 'migration edited'
  git tag c-migration-edit

  git mv backend-kotlin/infrastructure/src/main/resources/db/migration/V2__add.sql \
    backend-kotlin/infrastructure/src/main/resources/db/migration/V2__renamed.sql
  git commit --quiet -m 'migration renamed'
  git tag c-migration-rename
)

sha_at() { git -C "$src" rev-parse "$1"; }
c_base=$(sha_at c-base)
c_frontend=$(sha_at c-frontend)
c_backend=$(sha_at c-backend)
c_migration=$(sha_at c-migration)
c_backup_script=$(sha_at c-backup-script)
c_backup_image=$(sha_at c-backup-image)
c_migration_edit=$(sha_at c-migration-edit)
c_migration_rename=$(sha_at c-migration-rename)

mkdir -p "$template"
git clone --quiet --bare "$src" "$template/origin.git"
# GitHub 는 advertise 되지 않은 reachable SHA 의 fetch 를 허용한다. 로컬 bare 에서도 같게 둔다.
git -C "$template/origin.git" config uploadpack.allowAnySHA1InWant true
git -C "$template/origin.git" config uploadpack.allowReachableSHA1InWant true
git clone --quiet "$template/origin.git" "$template/server"
# 케이스마다 폴더를 복사하므로 원격 주소는 상대 경로로 둔다(복사본의 origin.git 을 가리킨다).
git -C "$template/server" remote set-url origin ../origin.git
git -C "$template/server" checkout --quiet main
git -C "$template/server" reset --hard --quiet "$c_base"

deployed_tag="20261201-${c_base:0:8}"
old_tag=20261130-00000000
deployed_backend="easy-doc-backend:$deployed_tag"
deployed_frontend="easy-doc-frontend:$deployed_tag"
migration_dir=backend-kotlin/infrastructure/src/main/resources/db/migration

cat > "$template/server/.env" <<ENV
SPRING_DATASOURCE_PASSWORD=not-a-real-secret
BACKEND_IMAGE=$deployed_backend
FRONTEND_IMAGE=$deployed_frontend
EASYDOC_READING_LEVEL_EXTRA_EASY_ENABLED=true
EASYDOC_ACTION_GUIDE_ENABLED=false
EASYDOC_ACTION_GUIDE_ENABLED=false
ENV

mkdir -p "$template/state" "$template/bin"
# 서비스|컨테이너|이미지|health|상태|재시작중|재시작횟수|일회성
# 일회성은 `docker compose run` 으로 띄운 컨테이너다(아래 스텁의 ps 동작 설명 참고).
cat > "$template/state/containers" <<CONTAINERS
postgres|c-postgres|pgvector/pgvector:pg16|healthy|running|false|0|false
backend-api|c-api|$deployed_backend|healthy|running|false|0|false
backend-worker|c-worker|$deployed_backend|none|running|false|0|false
frontend|c-frontend|$deployed_frontend|healthy|running|false|0|false
postgres-backup|c-backup|easy-doc-postgres-backup:local|healthy|running|false|0|false
CONTAINERS

cat > "$template/state/images" <<IMAGES
$deployed_backend
$deployed_frontend
easy-doc-backend:$old_tag
easy-doc-frontend:$old_tag
easy-doc-postgres-backup:local
pgvector/pgvector:pg16
IMAGES

: > "$template/state/log"
: > "$template/state/removed"

cat > "$template/bin/docker" <<'STUB'
#!/usr/bin/env bash
# 테스트용 docker 대역. 호출 argv 를 기록하고 상태 파일로 컨테이너·이미지를 흉내 낸다.
set -eu

state=${STUB_DIR:?}
containers="$state/containers"
images="$state/images"
printf '%s\n' "$*" >> "$state/log"

env_value() { sed -n "s/^$1=//p" .env | tail -1; }

update_container() { # 서비스 이미지 health 상태 재시작중 재시작횟수
  # 일회성(`compose run`) 컨테이너는 up 이 건드리지 않는다 — 옛 이미지로 남는다.
  tmp=$(mktemp)
  awk -F'|' -v OFS='|' -v s="$1" -v img="$2" -v h="$3" -v st="$4" -v r="$5" -v n="$6" \
    '$1 == s && $8 != "true" { $3 = img; $4 = h; $5 = st; $6 = r; $7 = n } { print }' \
    "$containers" > "$tmp"
  mv "$tmp" "$containers"
}

case "${1:-}" in
  compose)
    shift
    while [ $# -gt 0 ]; do
      case "$1" in
        --progress | -f) shift 2 ;;
        *) break ;;
      esac
    done
    command=${1:-}
    [ $# -gt 0 ] && shift || true
    case "$command" in
      ps)
        quiet=0 all=0 service=
        while [ $# -gt 0 ]; do
          case "$1" in
            -aq | -qa) quiet=1; all=1; shift ;;
            -a) all=1; shift ;;
            -q) quiet=1; shift ;;
            --status)
              # deploy.sh 는 쓰지 않는다 — 흉내 내는 대신 소리 내어 실패한다.
              echo "stub: compose ps --status 는 흉내 내지 않는다" >&2
              exit 1
              ;;
            --format) shift 2 ;;
            -*) shift ;;
            *) service=$1; shift ;;
          esac
        done
        # Compose v5.1.3 에서 잰 것(서비스 컨테이너 + 돌고 있는 일회성 `compose run`
        # 컨테이너가 함께 있을 때):
        #   ps -q <서비스>                 → 서비스 컨테이너만(일회성 제외)
        #   ps -aq <서비스>                → 전부
        #   ps -q --status running <서비스> → 돌고 있는 것 전부(일회성 포함) — deploy.sh 가
        #     `--status running` 을 쓰지 않는 이유다.
        # restarting 인 서비스 컨테이너가 맨 ps 에 나오는지는 재 보지 않았다. 나온다고 가정해
        # 두어야 verify_service 의 Restarting/RestartCount 확인이 테스트에서 닿는다.
        awk -F'|' -v s="$service" -v a="$all" -v q="$quiet" '
          {
            if (s != "" && $1 != s) next
            if (a == 1) keep = 1
            else keep = (($5 == "running" || $5 == "restarting") && $8 != "true")
            if (keep) { if (q == 1) print $2; else print $1, $3, $5 }
          }' "$containers"
        ;;
      port)
        # compose port <서비스> <포트>
        if [ -n "${STUB_PORT_EMPTY:-}" ]; then
          exit 0
        fi
        printf '%s\n' "${STUB_FRONTEND_ADDRESS:-127.0.0.1:3100}"
        ;;
      config)
        [ -n "${STUB_CONFIG_FAIL:-}" ] && exit 1 || exit 0
        ;;
      exec)
        if [ -n "${STUB_BACKUP_FAIL:-}" ]; then
          echo "stub: 덤프 실패" >&2
          exit 1
        fi
        ;;
      restart) ;;
      up)
        services=()
        while [ $# -gt 0 ]; do
          case "$1" in
            --wait-timeout) shift 2 ;;
            -*) shift ;;
            *) services+=("$1"); shift ;;
          esac
        done
        [ ${#services[@]} -gt 0 ] || services=(frontend backend-api backend-worker)
        count=$(( $(cat "$state/up-count" 2> /dev/null || echo 0) + 1 ))
        printf '%s\n' "$count" > "$state/up-count"
        failed=0
        case "${STUB_UP_FAIL:-none}" in
          all) failed=1 ;;
          first) [ "$count" = 1 ] && failed=1 || true ;;
        esac
        applied=("${services[@]}")
        if [ "$failed" = 1 ]; then
          # 실패한 up 에서도 떠 버린 서비스만 반영한다.
          read -r -a applied <<< "${STUB_UP_FAIL_APPLY:-}"
        elif [ "${STUB_UP_SKIP_APPLY:-}" = all ]; then
          # up 은 성공했다고 하는데 컨테이너는 옛 이미지 그대로인 경우.
          applied=()
        elif [ -n "${STUB_UP_SKIP_APPLY:-}" ]; then
          kept=()
          for service in "${applied[@]}"; do
            case " ${STUB_UP_SKIP_APPLY} " in
              *" $service "*) ;;
              *) kept+=("$service") ;;
            esac
          done
          applied=(${kept[@]+"${kept[@]}"})
        fi
        for service in ${applied[@]+"${applied[@]}"}; do
          case "$service" in
            frontend) image=$(env_value FRONTEND_IMAGE) ;;
            *) image=$(env_value BACKEND_IMAGE) ;;
          esac
          # backend-worker 에는 healthcheck 가 없다 — docker 가 health 를 알리지 않는다.
          health=healthy
          [ "$service" = backend-worker ] && health=none || true
          # STUB_UP_STATE='<서비스>=<상태>,<재시작중>,<재시작횟수>[,<health>] …' 로
          # 뜬 뒤 상태를 정한다. health 를 빼면 위 기본값을 쓴다.
          # STUB_UP_STATE_FIRST_ONLY 를 주면 첫 up 에만 적용한다 — 되돌린 up 은
          # 이전 이미지로 멀쩡히 뜨는 경우를 흉내 낼 때 쓴다.
          container_status=running container_restarting=false container_restarts=0
          [ -z "${STUB_UP_STATE_FIRST_ONLY:-}" ] || [ "$count" = 1 ] || STUB_UP_STATE=
          for entry in ${STUB_UP_STATE:-}; do
            case "$entry" in
              "$service="*)
                IFS=, read -r container_status container_restarting container_restarts \
                  container_health <<< "${entry#*=}"
                [ -z "${container_health:-}" ] || health=$container_health
                ;;
            esac
          done
          update_container "$service" "$image" "$health" \
            "$container_status" "$container_restarting" "$container_restarts"
        done
        exit "$failed"
        ;;
      *)
        echo "stub: 모르는 compose 명령 $command" >&2
        exit 1
        ;;
    esac
    ;;
  image)
    shift
    subcommand=${1:-}
    [ $# -gt 0 ] && shift || true
    case "$subcommand" in
      inspect)
        for reference in "$@"; do
          case "$reference" in -*) continue ;; esac
          grep -qxF -- "$reference" "$images" \
            || { echo "Error: No such image: $reference" >&2; exit 1; }
        done
        echo '[]'
        ;;
      ls)
        repository=
        while [ $# -gt 0 ]; do
          case "$1" in
            --format) shift 2 ;;
            -*) shift ;;
            *) repository=$1; shift ;;
          esac
        done
        if [ -n "$repository" ]; then
          awk -v r="$repository:" 'index($0, r) == 1' "$images"
        else
          cat "$images"
        fi
        ;;
      rm)
        for reference in "$@"; do
          case "$reference" in -*) continue ;; esac
          printf '%s\n' "$reference" >> "$state/removed"
          tmp=$(mktemp)
          grep -vxF -- "$reference" "$images" > "$tmp" || true
          mv "$tmp" "$images"
        done
        ;;
      *)
        echo "stub: 모르는 image 명령 $subcommand" >&2
        exit 1
        ;;
    esac
    ;;
  inspect)
    shift
    format=
    ids=()
    while [ $# -gt 0 ]; do
      case "$1" in
        --format) format=$2; shift 2 ;;
        --format=*) format=${1#--format=}; shift ;;
        *) ids+=("$1"); shift ;;
      esac
    done
    [ ${#ids[@]} -gt 0 ] || { echo 'stub: docker inspect 에 대상이 없다' >&2; exit 1; }
    for id in "${ids[@]}"; do
      line=$(awk -F'|' -v i="$id" '$2 == i { print; exit }' "$containers")
      [ -n "$line" ] || { echo "Error: No such object: $id" >&2; exit 1; }
      IFS='|' read -r _service _id image health status restarting restarts _oneoff <<< "$line"
      case "$format" in
        '{{.Config.Image}}') printf '%s\n' "$image" ;;
        '{{.State.Status}}') printf '%s\n' "$status" ;;
        '{{.Config.Image}} {{.State.Status}} {{.State.Restarting}} {{.RestartCount}} {{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}')
          # healthcheck 가 없는 서비스는 상태 파일에 health 를 none 으로 적어 둔다 —
          # 위 템플릿의 else 가지가 내는 값과 같다.
          printf '%s %s %s %s %s\n' "$image" "$status" "$restarting" "$restarts" "$health"
          ;;
        *) echo "stub: 모르는 format $format" >&2; exit 1 ;;
      esac
    done
    ;;
  *)
    echo "stub: 모르는 docker 명령 ${1:-}" >&2
    exit 1
    ;;
esac
STUB

cat > "$template/bin/curl" <<'STUB'
#!/usr/bin/env bash
# 테스트용 curl 대역. 네트워크에 닿지 않는다.
set -eu
state=${STUB_DIR:?}
printf 'curl %s\n' "$*" >> "$state/log"
count=$(( $(cat "$state/curl-count" 2> /dev/null || echo 0) + 1 ))
printf '%s\n' "$count" > "$state/curl-count"
case "${STUB_CURL_FAIL:-none}" in
  all) exit 22 ;;
  first) [ "$count" = 1 ] && exit 22 || true ;;
esac
STUB
chmod +x "$template/bin/docker" "$template/bin/curl"

# --- 케이스 뼈대 -------------------------------------------------------------

new_case() {
  CASE=$1
  case_no=$((case_no + 1))
  case_dir="$work/case-$case_no"
  cp -a "$template" "$case_dir"
  server="$case_dir/server"
  state="$case_dir/state"
  export STUB_DIR="$state"
  export PATH="$case_dir/bin:$base_path"
  unset STUB_UP_FAIL STUB_UP_FAIL_APPLY STUB_UP_SKIP_APPLY STUB_UP_STATE \
    STUB_UP_STATE_FIRST_ONLY \
    STUB_BACKUP_FAIL STUB_CONFIG_FAIL STUB_CURL_FAIL STUB_PORT_EMPTY STUB_FRONTEND_ADDRESS
  cp "$server/.env" "$case_dir/env.before"
}

end_case() {
  # 어떤 케이스에서도 비밀값을 쏟는 맨 `compose config` 가 돌면 안 된다.
  while IFS= read -r line; do
    case "$line" in
      *' config'*)
        assert_contains 'compose config 는 언제나 --quiet 이어야 한다' '--quiet' "$line"
        ;;
    esac
  done < "$state/log"
  cat "$state/log" >> "$work/all-commands"
  pass_no=$((pass_no + 1))
}

run_deploy() {
  rc=0
  "$script" "$@" > "$case_dir/stdout" 2> "$case_dir/stderr" || rc=$?
}

head_of() { git -C "$server" rev-parse HEAD; }
branch_of() { git -C "$server" symbolic-ref --quiet --short HEAD || true; }
env_line() { sed -n "s/^$1=//p" "$server/.env" | tail -1; }
log_has() { grep -q -- "$1" "$state/log"; }
log_count() { grep -c -- "$1" "$state/log" || true; }
removed_images() { sort "$state/removed" | tr '\n' ' '; }
stderr_of() { cat "$case_dir/stderr"; }

set_container_state() { # 서비스 상태
  sed -i "s/^$1|\\([^|]*\\)|\\([^|]*\\)|\\([^|]*\\)|[^|]*|/$1|\\1|\\2|\\3|$2|/" \
    "$state/containers"
}

set_container_image() { # 서비스 이미지
  sed -i "s@^$1|\\([^|]*\\)|[^|]*|@$1|\\1|$2|@" "$state/containers"
}

add_container() { # 서비스 컨테이너 이미지 상태 일회성
  printf '%s|%s|%s|none|%s|false|0|%s\n' "$1" "$2" "$3" "$4" "$5" >> "$state/containers"
}

assert_env_untouched() {
  diff -u "$case_dir/env.before" "$server/.env" > "$case_dir/env.diff" \
    || fail ".env 가 바뀌었다: $(cat "$case_dir/env.diff")"
}

assert_server_untouched() { # 기대HEAD 기대브랜치
  assert_eq 'HEAD' "$1" "$(head_of)"
  assert_eq '브랜치' "$2" "$(branch_of)"
  assert_env_untouched
  local forbidden
  for forbidden in ' up -d ' 'exec -T' 'restart ' 'image rm'; do
    ! log_has "$forbidden" || fail "서버를 바꾸는 명령이 돌았다: $forbidden"
  done
}

# --- preflight ---------------------------------------------------------------

new_case 'preflight: .env 에 있는 플래그만 표준출력으로 내고 서버를 바꾸지 않는다'
run_deploy preflight "$server" "$c_frontend" all
assert_eq '종료 코드' 0 "$rc"
printf 'EASYDOC_READING_LEVEL_EXTRA_EASY_ENABLED=true\n' > "$case_dir/expected"
diff -u "$case_dir/expected" "$case_dir/stdout" \
  || fail "표준출력이 플래그 줄만 담고 있지 않다"
assert_server_untouched "$c_base" main
end_case

new_case 'preflight: 따옴표를 벗긴 플래그 두 줄'
printf 'EASYDOC_READING_LEVEL_MIDDLE_SCHOOL_ENABLED="false"\n' >> "$server/.env"
cp "$server/.env" "$case_dir/env.before"
run_deploy preflight "$server" "$c_frontend" all
assert_eq '종료 코드' 0 "$rc"
printf 'EASYDOC_READING_LEVEL_EXTRA_EASY_ENABLED=true\nEASYDOC_READING_LEVEL_MIDDLE_SCHOOL_ENABLED=false\n' \
  > "$case_dir/expected"
diff -u "$case_dir/expected" "$case_dir/stdout" || fail "플래그 두 줄이 그대로 나오지 않는다"
end_case

new_case 'preflight: true/false 가 아닌 플래그 값은 거절한다'
sed -i 's/^EASYDOC_READING_LEVEL_EXTRA_EASY_ENABLED=.*/EASYDOC_READING_LEVEL_EXTRA_EASY_ENABLED=yes/' \
  "$server/.env"
cp "$server/.env" "$case_dir/env.before"
run_deploy preflight "$server" "$c_frontend" all
[ "$rc" != 0 ] || fail '잘못된 플래그 값을 통과시켰다'
assert_contains '오류 메시지' 'EASYDOC_READING_LEVEL_EXTRA_EASY_ENABLED' "$(stderr_of)"
end_case

new_case 'preflight frontend: backend-kotlin 이 그대로면 통과한다'
run_deploy preflight "$server" "$c_frontend" frontend
assert_eq '종료 코드' 0 "$rc"
end_case

new_case 'preflight frontend: backend-kotlin 이 바뀌었으면 거절한다'
run_deploy preflight "$server" "$c_backend" frontend
[ "$rc" != 0 ] || fail '백엔드가 바뀐 커밋을 frontend 범위로 통과시켰다'
assert_contains '오류 메시지' 'backend-kotlin' "$(stderr_of)"
end_case

new_case 'preflight frontend: 배포된 백엔드 커밋을 모르면 거절한다'
sed -i 's|^BACKEND_IMAGE=.*|BACKEND_IMAGE=easy-doc-backend:local|' "$server/.env"
set_container_image backend-api easy-doc-backend:local
run_deploy preflight "$server" "$c_frontend" frontend
[ "$rc" != 0 ] || fail '커밋을 알 수 없는 백엔드 태그에서 frontend 범위를 통과시켰다'
assert_contains '오류 메시지' 'services=all' "$(stderr_of)"
end_case

new_case 'preflight frontend: backend-api 가 멈춰 있으면 거절한다'
set_container_state backend-api exited
run_deploy preflight "$server" "$c_frontend" frontend
[ "$rc" != 0 ] || fail 'backend-api 없이 frontend 범위를 통과시켰다'
assert_contains '오류 메시지' 'backend-api' "$(stderr_of)"
assert_contains '오류 메시지' 'services=all' "$(stderr_of)"
end_case

new_case 'preflight frontend: .env 의 BACKEND_IMAGE 와 떠 있는 이미지가 다르면 거절한다'
set_container_image backend-api "easy-doc-backend:$old_tag"
run_deploy preflight "$server" "$c_frontend" frontend
[ "$rc" != 0 ] || fail '서버 .env 와 실제 이미지가 어긋난 상태를 통과시켰다'
assert_contains '오류 메시지' 'BACKEND_IMAGE' "$(stderr_of)"
end_case

new_case 'preflight all: backend-api 가 멈춰 있어도 통과한다'
set_container_state backend-api exited
run_deploy preflight "$server" "$c_backend" all
assert_eq '종료 코드' 0 "$rc"
end_case

new_case 'preflight: 추적 파일이 수정돼 있으면 거절한다'
printf '# 서버에서 직접 고친 줄\n' >> "$server/compose.yml"
run_deploy preflight "$server" "$c_frontend" all
[ "$rc" != 0 ] || fail '서버의 로컬 수정을 덮어쓸 수 있는 상태를 통과시켰다'
end_case

new_case 'preflight: 추적되지 않은 파일을 이 커밋이 덮어쓰면 거절한다'
printf -- '-- 서버에서 직접 만든 파일\n' > "$server/$migration_dir/V2__add.sql"
run_deploy preflight "$server" "$c_migration" all
[ "$rc" != 0 ] || fail '덮어쓸 추적되지 않은 파일이 있는 상태를 통과시켰다'
assert_contains '오류 메시지' 'V2__add.sql' "$(stderr_of)"
assert_server_untouched "$c_base" main
end_case

new_case 'preflight: .env 가 없으면 거절한다'
rm "$server/.env"
run_deploy preflight "$server" "$c_frontend" all
[ "$rc" != 0 ] || fail '.env 없는 폴더를 통과시켰다'
assert_contains '오류 메시지' '.env' "$(stderr_of)"
end_case

new_case 'preflight: frontend 컨테이너가 없으면 거절한다'
sed -i '/^frontend|/d' "$state/containers"
run_deploy preflight "$server" "$c_frontend" all
[ "$rc" != 0 ] || fail '스택이 뜨지 않은 폴더를 통과시켰다'
assert_contains '오류 메시지' '§5' "$(stderr_of)"
end_case

new_case 'preflight: frontend 컨테이너가 여러 개면 거절한다'
printf 'frontend|c-frontend-2|%s|healthy|exited|false|0\n' "$deployed_frontend" \
  >> "$state/containers"
run_deploy preflight "$server" "$c_frontend" all
[ "$rc" != 0 ] || fail '남은 컨테이너가 있는 상태를 통과시켰다'
end_case

new_case 'preflight all: postgres-backup 이 돌지 않으면 거절한다'
set_container_state postgres-backup exited
run_deploy preflight "$server" "$c_frontend" all
[ "$rc" != 0 ] || fail '백업 컨테이너 없이 all 범위를 통과시켰다'
assert_contains '오류 메시지' 'postgres-backup' "$(stderr_of)"
end_case

new_case 'preflight all: 돌고 있는 일회성 postgres-backup 은 백업 컨테이너로 치지 않는다'
set_container_state postgres-backup exited
add_container postgres-backup c-backup-oneoff easy-doc-postgres-backup:local running true
run_deploy preflight "$server" "$c_frontend" all
[ "$rc" != 0 ] || fail '일회성 컨테이너를 백업 컨테이너로 쳐서 통과시켰다'
assert_contains '오류 메시지' 'postgres-backup' "$(stderr_of)"
end_case

new_case 'preflight: 40자 소문자 16진수가 아닌 SHA 는 거절한다'
run_deploy preflight "$server" deadbeef all
[ "$rc" != 0 ] || fail '짧은 SHA 를 통과시켰다'
run_deploy preflight "$server" "$(printf '%s' "$c_frontend" | tr 'a-f' 'A-F')" all
[ "$rc" != 0 ] || fail '대문자 SHA 를 통과시켰다'
end_case

new_case 'preflight: all·frontend 가 아닌 범위는 거절한다'
run_deploy preflight "$server" "$c_frontend" both
[ "$rc" != 0 ] || fail '모르는 서비스 범위를 통과시켰다'
end_case

new_case 'preflight: 표준입력으로 먹여도 돈다'
rc=0
bash -s -- preflight "$server" "$c_frontend" all > "$case_dir/stdout" 2> "$case_dir/stderr" \
  < "$script" || rc=$?
assert_eq '종료 코드' 0 "$rc"
printf 'EASYDOC_READING_LEVEL_EXTRA_EASY_ENABLED=true\n' > "$case_dir/expected"
diff -u "$case_dir/expected" "$case_dir/stdout" || fail '표준입력 실행의 출력이 다르다'
end_case

# --- deploy: 성공 경로 --------------------------------------------------------

new_case 'deploy frontend: 프런트만 바꾸고 옛 프런트 태그만 지운다'
new_frontend="easy-doc-frontend:20261202-${c_frontend:0:8}"
printf '%s\n' "$new_frontend" >> "$state/images"
run_deploy deploy "$server" "$c_frontend" frontend "$new_frontend"
assert_eq '종료 코드' 0 "$rc"
assert_eq 'HEAD' "$c_frontend" "$(head_of)"
sed "s|^FRONTEND_IMAGE=.*|FRONTEND_IMAGE=$new_frontend|" "$case_dir/env.before" \
  > "$case_dir/env.expected"
diff -u "$case_dir/env.expected" "$server/.env" || fail '.env 가 프런트 한 줄만 바뀌지 않았다'
up_line=$(grep -m1 -- ' up -d ' "$state/log")
for token in '-f compose.yml' '-f compose.pilot.yml' '-f compose.production.yml' \
  '--no-build' '--no-deps' '--wait'; do
  assert_contains 'up 명령' "$token" "$up_line"
done
case "$up_line" in
  *' frontend') ;;
  *) fail "up 이 frontend 서비스만 대상으로 하지 않는다: $up_line" ;;
esac
! log_has 'exec -T postgres-backup' || fail 'frontend 범위에서 DB 덤프를 떴다'
log_has 'port frontend 80' || fail '프런트 주소를 compose port 로 묻지 않았다'
log_has 'curl .*http://127.0.0.1:3100/' || fail '새 프런트에 / 를 요청하지 않았다'
assert_eq '지운 이미지' "easy-doc-frontend:$old_tag " "$(removed_images)"
end_case

new_case 'deploy all: 덤프 → up 순서로 돌고 두 저장소를 정리한다'
new_frontend="easy-doc-frontend:20261202-${c_backend:0:8}"
new_backend="easy-doc-backend:20261202-${c_backend:0:8}"
printf '%s\n%s\n' "$new_frontend" "$new_backend" >> "$state/images"
run_deploy deploy "$server" "$c_backend" all "$new_frontend" "$new_backend"
assert_eq '종료 코드' 0 "$rc"
assert_eq 'HEAD' "$c_backend" "$(head_of)"
assert_eq 'FRONTEND_IMAGE' "$new_frontend" "$(env_line FRONTEND_IMAGE)"
assert_eq 'BACKEND_IMAGE' "$new_backend" "$(env_line BACKEND_IMAGE)"
backup_at=$(grep -n -- 'exec -T postgres-backup' "$state/log" | head -1 | cut -d: -f1)
up_at=$(grep -n -- ' up -d ' "$state/log" | head -1 | cut -d: -f1)
[ -n "$backup_at" ] || fail '배포 전 DB 덤프를 뜨지 않았다'
assert_contains '덤프 명령' ' once' "$(sed -n "${backup_at}p" "$state/log")"
[ "$backup_at" -lt "$up_at" ] || fail "덤프가 up 뒤에 돌았다 ($backup_at >= $up_at)"
up_line=$(sed -n "${up_at}p" "$state/log")
assert_not_contains 'all 범위의 up' '--no-deps' "$up_line"
assert_contains 'all 범위의 up' '--wait' "$up_line"
assert_eq '지운 이미지' "easy-doc-backend:$old_tag easy-doc-frontend:$old_tag " "$(removed_images)"
grep -qxF 'easy-doc-postgres-backup:local' "$state/images" || fail '백업 이미지를 지웠다'
end_case

new_case 'deploy frontend: <none> 태그는 지우지 않는다'
new_frontend="easy-doc-frontend:20261202-${c_frontend:0:8}"
printf '%s\neasy-doc-frontend:<none>\n' "$new_frontend" >> "$state/images"
run_deploy deploy "$server" "$c_frontend" frontend "$new_frontend"
assert_eq '종료 코드' 0 "$rc"
assert_eq '지운 이미지' "easy-doc-frontend:$old_tag " "$(removed_images)"
grep -qxF 'easy-doc-frontend:<none>' "$state/images" || fail '<none> 태그를 지우려 했다'
end_case

new_case 'deploy all: 백업 스크립트가 바뀌면 백업 컨테이너를 다시 띄운다'
new_frontend="easy-doc-frontend:20261202-${c_backup_script:0:8}"
new_backend="easy-doc-backend:20261202-${c_backup_script:0:8}"
printf '%s\n%s\n' "$new_frontend" "$new_backend" >> "$state/images"
run_deploy deploy "$server" "$c_backup_script" all "$new_frontend" "$new_backend"
assert_eq '종료 코드' 0 "$rc"
log_has 'restart postgres-backup' || fail '바뀐 백업 스크립트를 반영하지 않았다'
end_case

new_case 'deploy frontend: 백업 스크립트가 그대로면 다시 띄우지 않는다'
new_frontend="easy-doc-frontend:20261202-${c_frontend:0:8}"
printf '%s\n' "$new_frontend" >> "$state/images"
run_deploy deploy "$server" "$c_frontend" frontend "$new_frontend"
assert_eq '종료 코드' 0 "$rc"
! log_has 'restart postgres-backup' || fail '바뀌지 않은 백업 스크립트로 컨테이너를 다시 띄웠다'
end_case

new_case 'deploy all: 백업 이미지 Dockerfile 이 바뀌면 직접 보내라고 알린다'
new_frontend="easy-doc-frontend:20261202-${c_backup_image:0:8}"
new_backend="easy-doc-backend:20261202-${c_backup_image:0:8}"
printf '%s\n%s\n' "$new_frontend" "$new_backend" >> "$state/images"
run_deploy deploy "$server" "$c_backup_image" all "$new_frontend" "$new_backend"
assert_eq '종료 코드' 0 "$rc"
assert_contains '안내' 'postgres-backup.Dockerfile' "$(stderr_of)"
end_case

new_case 'deploy all: 서비스 컨테이너가 둘이어도 docker 오류 없이 둘 다 확인한다'
add_container backend-worker c-worker-2 "$deployed_backend" running false
new_frontend="easy-doc-frontend:20261202-${c_backend:0:8}"
new_backend="easy-doc-backend:20261202-${c_backend:0:8}"
printf '%s\n%s\n' "$new_frontend" "$new_backend" >> "$state/images"
run_deploy deploy "$server" "$c_backend" all "$new_frontend" "$new_backend"
assert_eq '종료 코드' 0 "$rc"
assert_not_contains '표준오류' 'stub:' "$(stderr_of)"
assert_not_contains '표준오류' 'No such object' "$(stderr_of)"
log_has 'c-worker-2' || fail '두 번째 worker 컨테이너를 확인하지 않았다'
end_case

new_case 'deploy all: 옛 이미지로 남은 일회성 worker 컨테이너는 배포를 막지 않는다'
# 운영자가 띄워 둔 `compose run` 컨테이너다 — 맨 `ps -q` 에 끼지 않아 확인 대상이 아니다.
add_container backend-worker c-worker-oneoff "$deployed_backend" running true
new_frontend="easy-doc-frontend:20261202-${c_backend:0:8}"
new_backend="easy-doc-backend:20261202-${c_backend:0:8}"
printf '%s\n%s\n' "$new_frontend" "$new_backend" >> "$state/images"
run_deploy deploy "$server" "$c_backend" all "$new_frontend" "$new_backend"
assert_eq '종료 코드' 0 "$rc"
grep -q "^backend-worker|c-worker-oneoff|$deployed_backend|" "$state/containers" \
  || fail '일회성 컨테이너의 이미지를 바꿨다'
! log_has 'c-worker-oneoff' || fail '일회성 컨테이너를 확인 대상으로 삼았다'
end_case

new_case 'preflight frontend: 서비스 컨테이너가 멈췄는데 일회성 backend-api 만 돌면 거절한다'
set_container_state backend-api exited
add_container backend-api c-api-oneoff "$deployed_backend" running true
run_deploy preflight "$server" "$c_frontend" frontend
[ "$rc" != 0 ] || fail '일회성 컨테이너를 기동 조건으로 통과시켰다'
end_case

# --- deploy: 실패와 되돌리기 --------------------------------------------------

new_case 'deploy all: 덤프가 실패하면 아무것도 바꾸지 않는다'
new_frontend="easy-doc-frontend:20261202-${c_backend:0:8}"
new_backend="easy-doc-backend:20261202-${c_backend:0:8}"
printf '%s\n%s\n' "$new_frontend" "$new_backend" >> "$state/images"
export STUB_BACKUP_FAIL=1
run_deploy deploy "$server" "$c_backend" all "$new_frontend" "$new_backend"
[ "$rc" != 0 ] || fail '덤프 실패를 성공으로 끝냈다'
assert_eq 'HEAD' "$c_base" "$(head_of)"
assert_eq '브랜치' main "$(branch_of)"
assert_env_untouched
assert_eq 'up 호출 수' 0 "$(log_count ' up -d ')"
end_case

new_case 'deploy all: 마이그레이션이 없으면 up 실패에서 되돌린다'
new_frontend="easy-doc-frontend:20261202-${c_backend:0:8}"
new_backend="easy-doc-backend:20261202-${c_backend:0:8}"
printf '%s\n%s\n' "$new_frontend" "$new_backend" >> "$state/images"
export STUB_UP_FAIL=first
run_deploy deploy "$server" "$c_backend" all "$new_frontend" "$new_backend"
[ "$rc" != 0 ] || fail 'up 실패를 성공으로 끝냈다'
assert_eq 'HEAD' "$c_base" "$(head_of)"
assert_eq '브랜치' main "$(branch_of)"
assert_env_untouched
assert_eq 'up 호출 수' 2 "$(log_count ' up -d ')"
end_case

new_case 'deploy all: 마이그레이션을 더하면 up 실패에서 되돌리지 않는다'
new_frontend="easy-doc-frontend:20261202-${c_migration:0:8}"
new_backend="easy-doc-backend:20261202-${c_migration:0:8}"
printf '%s\n%s\n' "$new_frontend" "$new_backend" >> "$state/images"
export STUB_UP_FAIL=all
run_deploy deploy "$server" "$c_migration" all "$new_frontend" "$new_backend"
[ "$rc" != 0 ] || fail 'up 실패를 성공으로 끝냈다'
assert_eq 'HEAD' "$c_migration" "$(head_of)"
assert_eq 'FRONTEND_IMAGE' "$new_frontend" "$(env_line FRONTEND_IMAGE)"
assert_eq 'BACKEND_IMAGE' "$new_backend" "$(env_line BACKEND_IMAGE)"
assert_eq 'up 호출 수' 1 "$(log_count ' up -d ')"
assert_contains '안내' '§13' "$(stderr_of)"
end_case

new_case 'deploy all: 마이그레이션을 고치면 up 실패에서 되돌리지 않는다'
# 배포된 백엔드는 V2 까지 있는 커밋이고, 이번 커밋은 V1 을 고친다.
sed -i "s|^BACKEND_IMAGE=.*|BACKEND_IMAGE=easy-doc-backend:20261201-${c_migration:0:8}|" \
  "$server/.env"
new_frontend="easy-doc-frontend:20261202-${c_migration_edit:0:8}"
new_backend="easy-doc-backend:20261202-${c_migration_edit:0:8}"
printf '%s\n%s\n' "$new_frontend" "$new_backend" >> "$state/images"
export STUB_UP_FAIL=all
run_deploy deploy "$server" "$c_migration_edit" all "$new_frontend" "$new_backend"
[ "$rc" != 0 ] || fail 'up 실패를 성공으로 끝냈다'
assert_eq 'HEAD' "$c_migration_edit" "$(head_of)"
assert_eq 'up 호출 수' 1 "$(log_count ' up -d ')"
assert_contains '안내' 'migration' "$(stderr_of)"
end_case

new_case 'deploy all: 마이그레이션이 지워지기만 하면 up 실패에서 되돌린다'
# 배포된 백엔드는 V2 까지 있는 커밋이고, 이번 커밋은 V1 만 있는 옛 커밋이다.
sed -i "s|^BACKEND_IMAGE=.*|BACKEND_IMAGE=easy-doc-backend:20261201-${c_migration:0:8}|" \
  "$server/.env"
cp "$server/.env" "$case_dir/env.before"
new_frontend="easy-doc-frontend:20261202-${c_frontend:0:8}"
new_backend="easy-doc-backend:20261202-${c_frontend:0:8}"
printf '%s\n%s\n' "$new_frontend" "$new_backend" >> "$state/images"
export STUB_UP_FAIL=first
run_deploy deploy "$server" "$c_frontend" all "$new_frontend" "$new_backend"
[ "$rc" != 0 ] || fail 'up 실패를 성공으로 끝냈다'
assert_eq 'HEAD' "$c_base" "$(head_of)"
assert_env_untouched
assert_eq 'up 호출 수' 2 "$(log_count ' up -d ')"
end_case

new_case 'deploy all: backend-api 만 새 이미지로 떴으면(프런트는 옛 이미지) 되돌린다'
# 옛 규칙은 "api 가 healthy 면 되돌리지 않는다"였다 — 그러면 공개 화면이 죽은 채로 남는다.
new_frontend="easy-doc-frontend:20261202-${c_backend:0:8}"
new_backend="easy-doc-backend:20261202-${c_backend:0:8}"
printf '%s\n%s\n' "$new_frontend" "$new_backend" >> "$state/images"
export STUB_UP_FAIL=all STUB_UP_FAIL_APPLY=backend-api
run_deploy deploy "$server" "$c_backend" all "$new_frontend" "$new_backend"
[ "$rc" != 0 ] || fail 'up 실패를 성공으로 끝냈다'
assert_eq 'HEAD' "$c_base" "$(head_of)"
assert_eq '브랜치' main "$(branch_of)"
assert_env_untouched
assert_eq 'up 호출 수' 2 "$(log_count ' up -d ')"
end_case

new_case 'deploy all: up 이 실패해도 바꾼 서비스가 확인을 통과하면 되돌리지 않는다'
# 이 배포가 바꾸지 않은 서비스(postgres-backup 등)가 healthy 가 아니면 `up --wait` 가 실패한다.
new_frontend="easy-doc-frontend:20261202-${c_backend:0:8}"
new_backend="easy-doc-backend:20261202-${c_backend:0:8}"
printf '%s\n%s\n' "$new_frontend" "$new_backend" >> "$state/images"
export STUB_UP_FAIL=all STUB_UP_FAIL_APPLY='frontend backend-api backend-worker'
run_deploy deploy "$server" "$c_backend" all "$new_frontend" "$new_backend"
[ "$rc" != 0 ] || fail '보조 서비스가 준비되지 않았는데 성공으로 끝냈다'
assert_contains '안내' '바꾸지 않은 서비스' "$(stderr_of)"
assert_eq 'HEAD' "$c_backend" "$(head_of)"
assert_eq 'FRONTEND_IMAGE' "$new_frontend" "$(env_line FRONTEND_IMAGE)"
assert_eq 'up 호출 수' 1 "$(log_count ' up -d ')"
end_case

new_case 'deploy frontend: up 이 실패해도 프런트가 새 이미지로 응답하면 되돌리지 않는다'
# `--no-deps frontend` 는 프런트만 기다린다 — "바꾸지 않은 서비스 탓"이라고 말하면 안 된다.
new_frontend="easy-doc-frontend:20261202-${c_frontend:0:8}"
printf '%s\n' "$new_frontend" >> "$state/images"
export STUB_UP_FAIL=all STUB_UP_FAIL_APPLY=frontend
run_deploy deploy "$server" "$c_frontend" frontend "$new_frontend"
[ "$rc" != 0 ] || fail 'compose 실패를 성공으로 끝냈다'
assert_contains '안내' 'compose 는 실패를 알렸지만' "$(stderr_of)"
assert_not_contains '안내' '바꾸지 않은 서비스' "$(stderr_of)"
assert_eq 'HEAD' "$c_frontend" "$(head_of)"
assert_eq 'up 호출 수' 1 "$(log_count ' up -d ')"
end_case

new_case 'deploy all: up 이 성공해도 프런트가 / 에 응답하지 않으면 되돌리고 복구를 확인한다'
new_frontend="easy-doc-frontend:20261202-${c_backend:0:8}"
new_backend="easy-doc-backend:20261202-${c_backend:0:8}"
printf '%s\n%s\n' "$new_frontend" "$new_backend" >> "$state/images"
export STUB_CURL_FAIL=first
run_deploy deploy "$server" "$c_backend" all "$new_frontend" "$new_backend"
[ "$rc" != 0 ] || fail '공개 화면이 죽었는데 성공으로 끝냈다'
assert_eq 'HEAD' "$c_base" "$(head_of)"
assert_eq '브랜치' main "$(branch_of)"
assert_env_untouched
assert_eq 'up 호출 수' 2 "$(log_count ' up -d ')"
assert_contains '안내' '되돌렸고 확인까지 통과했다' "$(stderr_of)"
end_case

new_case 'deploy: 되돌린 up 이 성공해도 확인을 통과하지 못하면 그 사실을 알린다'
# 되돌린 up 자체는 성공한다 — 확인만이 복구 실패를 알아챈다.
new_frontend="easy-doc-frontend:20261202-${c_frontend:0:8}"
printf '%s\n' "$new_frontend" >> "$state/images"
export STUB_UP_FAIL=first STUB_UP_STATE='frontend=exited,false,0'
run_deploy deploy "$server" "$c_frontend" frontend "$new_frontend"
[ "$rc" != 0 ] || fail 'up 실패를 성공으로 끝냈다'
assert_eq 'HEAD' "$c_base" "$(head_of)"
assert_env_untouched
assert_eq 'up 호출 수' 2 "$(log_count ' up -d ')"
assert_contains '안내' '되돌렸지만 확인에 실패했다' "$(stderr_of)"
end_case

new_case 'deploy: 되돌린 up 도 실패하면 그 사실을 알린다'
new_frontend="easy-doc-frontend:20261202-${c_frontend:0:8}"
printf '%s\n' "$new_frontend" >> "$state/images"
export STUB_UP_FAIL=all
run_deploy deploy "$server" "$c_frontend" frontend "$new_frontend"
[ "$rc" != 0 ] || fail 'up 실패를 성공으로 끝냈다'
assert_eq 'HEAD' "$c_base" "$(head_of)"
assert_env_untouched
assert_eq 'up 호출 수' 2 "$(log_count ' up -d ')"
assert_contains '안내' '되돌렸지만 확인에 실패했다' "$(stderr_of)"
end_case

# worker 에는 healthcheck 가 없어 `up --wait` 가 그냥 통과한다 — 뜬 뒤 상태로만 걸러진다.
# 세 가지를 따로 본다: 되풀이(상태는 running), 상태가 running 이 아님, 컨테이너가 사라짐.
for worker_state in 'running,true,3' 'restarting,false,0'; do
  new_case "deploy all: up 뒤 worker 가 $worker_state 이면 되돌린다"
  new_frontend="easy-doc-frontend:20261202-${c_backend:0:8}"
  new_backend="easy-doc-backend:20261202-${c_backend:0:8}"
  printf '%s\n%s\n' "$new_frontend" "$new_backend" >> "$state/images"
  export STUB_UP_STATE="backend-worker=$worker_state"
  run_deploy deploy "$server" "$c_backend" all "$new_frontend" "$new_backend"
  [ "$rc" != 0 ] || fail "worker 가 $worker_state 인데 성공으로 끝냈다"
  assert_contains '오류 메시지' 'backend-worker' "$(stderr_of)"
  assert_eq 'HEAD' "$c_base" "$(head_of)"
  assert_env_untouched
  assert_eq 'up 호출 수' 2 "$(log_count ' up -d ')"
  end_case
done

new_case 'deploy all: up 이 실패하고 backend-api 가 starting 이면 되돌린다'
# `up --wait` 가 all 에서 실패하는 가장 흔한 이유다 — 확인이 health 를 보지 않으면
# "바꾸지 않은 서비스 탓"으로 흘러 API 가 죽은 채로 남는다.
new_frontend="easy-doc-frontend:20261202-${c_backend:0:8}"
new_backend="easy-doc-backend:20261202-${c_backend:0:8}"
printf '%s\n%s\n' "$new_frontend" "$new_backend" >> "$state/images"
export STUB_UP_FAIL=first STUB_UP_FAIL_APPLY='frontend backend-api backend-worker' \
  STUB_UP_STATE='backend-api=running,false,0,starting' STUB_UP_STATE_FIRST_ONLY=1
run_deploy deploy "$server" "$c_backend" all "$new_frontend" "$new_backend"
[ "$rc" != 0 ] || fail 'starting 인 backend-api 를 성공으로 끝냈다'
assert_contains '오류 메시지' 'backend-api' "$(stderr_of)"
assert_contains '오류 메시지' 'starting' "$(stderr_of)"
assert_eq 'HEAD' "$c_base" "$(head_of)"
assert_env_untouched
assert_eq 'up 호출 수' 2 "$(log_count ' up -d ')"
assert_contains '안내' '되돌렸고 확인까지 통과했다' "$(stderr_of)"
end_case

new_case 'deploy all: backend-api 가 starting 이어도 마이그레이션을 더했으면 되돌리지 않는다'
new_frontend="easy-doc-frontend:20261202-${c_migration:0:8}"
new_backend="easy-doc-backend:20261202-${c_migration:0:8}"
printf '%s\n%s\n' "$new_frontend" "$new_backend" >> "$state/images"
export STUB_UP_FAIL=all STUB_UP_FAIL_APPLY='frontend backend-api backend-worker' \
  STUB_UP_STATE='backend-api=running,false,0,starting'
run_deploy deploy "$server" "$c_migration" all "$new_frontend" "$new_backend"
[ "$rc" != 0 ] || fail 'starting 인 backend-api 를 성공으로 끝냈다'
assert_eq 'HEAD' "$c_migration" "$(head_of)"
assert_eq 'BACKEND_IMAGE' "$new_backend" "$(env_line BACKEND_IMAGE)"
assert_eq 'up 호출 수' 1 "$(log_count ' up -d ')"
end_case

new_case 'deploy all: up 이 성공해도 backend-api 가 unhealthy 면 되돌린다'
new_frontend="easy-doc-frontend:20261202-${c_backend:0:8}"
new_backend="easy-doc-backend:20261202-${c_backend:0:8}"
printf '%s\n%s\n' "$new_frontend" "$new_backend" >> "$state/images"
export STUB_UP_STATE='backend-api=running,false,0,unhealthy' STUB_UP_STATE_FIRST_ONLY=1
run_deploy deploy "$server" "$c_backend" all "$new_frontend" "$new_backend"
[ "$rc" != 0 ] || fail 'unhealthy 인 backend-api 를 성공으로 끝냈다'
assert_contains '오류 메시지' 'unhealthy' "$(stderr_of)"
assert_eq 'HEAD' "$c_base" "$(head_of)"
assert_env_untouched
assert_eq 'up 호출 수' 2 "$(log_count ' up -d ')"
end_case

new_case 'deploy all: healthcheck 가 없는 서비스(none)는 확인을 통과한다'
# backend-worker 는 health 가 none 으로 뜬다 — 그것만으로 실패가 되면 안 된다.
new_frontend="easy-doc-frontend:20261202-${c_backend:0:8}"
new_backend="easy-doc-backend:20261202-${c_backend:0:8}"
printf '%s\n%s\n' "$new_frontend" "$new_backend" >> "$state/images"
run_deploy deploy "$server" "$c_backend" all "$new_frontend" "$new_backend"
assert_eq '종료 코드' 0 "$rc"
grep -q "^backend-worker|c-worker|$new_backend|none|running|" "$state/containers" \
  || fail 'worker 가 health none 으로 뜬 상태가 아니다'
end_case

new_case 'deploy all: worker 가 되풀이해 떠도 마이그레이션을 더했으면 되돌리지 않는다'
new_frontend="easy-doc-frontend:20261202-${c_migration:0:8}"
new_backend="easy-doc-backend:20261202-${c_migration:0:8}"
printf '%s\n%s\n' "$new_frontend" "$new_backend" >> "$state/images"
export STUB_UP_STATE='backend-worker=running,true,3'
run_deploy deploy "$server" "$c_migration" all "$new_frontend" "$new_backend"
[ "$rc" != 0 ] || fail '되풀이해 뜨는 worker 를 성공으로 끝냈다'
assert_eq 'HEAD' "$c_migration" "$(head_of)"
assert_eq 'BACKEND_IMAGE' "$new_backend" "$(env_line BACKEND_IMAGE)"
assert_eq 'up 호출 수' 1 "$(log_count ' up -d ')"
assert_contains '안내' '§13' "$(stderr_of)"
end_case

new_case 'deploy frontend: up 뒤 프런트 컨테이너가 없으면 되돌린다'
new_frontend="easy-doc-frontend:20261202-${c_frontend:0:8}"
printf '%s\n' "$new_frontend" >> "$state/images"
export STUB_UP_STATE='frontend=exited,false,0'
run_deploy deploy "$server" "$c_frontend" frontend "$new_frontend"
[ "$rc" != 0 ] || fail '프런트가 떠 있지 않은데 성공으로 끝냈다'
assert_contains '오류 메시지' 'frontend' "$(stderr_of)"
assert_eq 'HEAD' "$c_base" "$(head_of)"
assert_env_untouched
assert_eq 'up 호출 수' 2 "$(log_count ' up -d ')"
end_case

new_case 'deploy all: migration 이름만 바뀌어도 up 실패에서 되돌리지 않는다'
# Flyway 는 파일 이름으로 버전을 읽는다 — 이름이 바뀐 것은 새 migration 과 같다.
sed -i "s|^BACKEND_IMAGE=.*|BACKEND_IMAGE=easy-doc-backend:20261201-${c_migration_edit:0:8}|" \
  "$server/.env"
new_frontend="easy-doc-frontend:20261202-${c_migration_rename:0:8}"
new_backend="easy-doc-backend:20261202-${c_migration_rename:0:8}"
printf '%s\n%s\n' "$new_frontend" "$new_backend" >> "$state/images"
export STUB_UP_FAIL=all
run_deploy deploy "$server" "$c_migration_rename" all "$new_frontend" "$new_backend"
[ "$rc" != 0 ] || fail 'up 실패를 성공으로 끝냈다'
assert_eq 'HEAD' "$c_migration_rename" "$(head_of)"
assert_eq 'up 호출 수' 1 "$(log_count ' up -d ')"
assert_contains '안내' 'migration' "$(stderr_of)"
end_case

new_case 'deploy frontend: 새 프런트가 / 에 응답하지 않으면 되돌린다'
new_frontend="easy-doc-frontend:20261202-${c_frontend:0:8}"
printf '%s\n' "$new_frontend" >> "$state/images"
export STUB_CURL_FAIL=first
run_deploy deploy "$server" "$c_frontend" frontend "$new_frontend"
[ "$rc" != 0 ] || fail '응답하지 않는 프런트를 성공으로 끝냈다'
assert_contains '오류 메시지' '127.0.0.1:3100' "$(stderr_of)"
assert_eq 'HEAD' "$c_base" "$(head_of)"
assert_eq '브랜치' main "$(branch_of)"
assert_env_untouched
assert_eq 'up 호출 수' 2 "$(log_count ' up -d ')"
end_case

new_case 'deploy frontend: 공개 주소가 없으면 되돌린다'
new_frontend="easy-doc-frontend:20261202-${c_frontend:0:8}"
printf '%s\n' "$new_frontend" >> "$state/images"
export STUB_PORT_EMPTY=1
run_deploy deploy "$server" "$c_frontend" frontend "$new_frontend"
[ "$rc" != 0 ] || fail '주소를 열지 않은 프런트를 성공으로 끝냈다'
assert_eq 'HEAD' "$c_base" "$(head_of)"
assert_env_untouched
end_case

new_case 'deploy: 되돌릴 때 떨어져 있던 HEAD 는 그대로 떨어뜨린다'
git -C "$server" checkout --quiet --detach "$c_base"
new_frontend="easy-doc-frontend:20261202-${c_frontend:0:8}"
printf '%s\n' "$new_frontend" >> "$state/images"
export STUB_UP_FAIL=first
run_deploy deploy "$server" "$c_frontend" frontend "$new_frontend"
[ "$rc" != 0 ] || fail 'up 실패를 성공으로 끝냈다'
assert_eq 'HEAD' "$c_base" "$(head_of)"
assert_eq '브랜치' '' "$(branch_of)"
assert_env_untouched
end_case

new_case 'deploy all: 같은 태그를 다시 배포하다 확인에 실패하면 돌아갈 이미지가 없다'
export STUB_UP_FAIL=all STUB_UP_FAIL_APPLY='frontend backend-api backend-worker' \
  STUB_UP_STATE='backend-worker=restarting,false,0'
run_deploy deploy "$server" "$c_backend" all "$deployed_frontend" "$deployed_backend"
[ "$rc" != 0 ] || fail '확인 실패를 성공으로 끝냈다'
assert_eq 'up 호출 수' 1 "$(log_count ' up -d ')"
assert_contains '안내' '같은 태그' "$(stderr_of)"
end_case

new_case 'deploy frontend: 같은 태그를 다시 배포하다 확인에 실패해도 되돌리지 않는다'
export STUB_UP_FAIL=all STUB_UP_FAIL_APPLY=frontend \
  STUB_UP_STATE='frontend=exited,false,0'
run_deploy deploy "$server" "$c_frontend" frontend "$deployed_frontend"
[ "$rc" != 0 ] || fail '확인 실패를 성공으로 끝냈다'
assert_eq 'up 호출 수' 1 "$(log_count ' up -d ')"
assert_eq 'HEAD' "$c_frontend" "$(head_of)"
assert_contains '안내' '같은 태그' "$(stderr_of)"
end_case

new_case 'deploy: up 이 성공해도 컨테이너가 새 이미지가 아니면 실패로 끝낸다'
new_frontend="easy-doc-frontend:20261202-${c_frontend:0:8}"
printf '%s\n' "$new_frontend" >> "$state/images"
export STUB_UP_SKIP_APPLY=all
run_deploy deploy "$server" "$c_frontend" frontend "$new_frontend"
[ "$rc" != 0 ] || fail '옛 이미지로 떠 있는 컨테이너를 성공으로 끝냈다'
assert_contains '오류 메시지' "$new_frontend" "$(stderr_of)"
end_case

for stale_service in backend-api backend-worker; do
  new_case "deploy all: $stale_service 가 새 이미지가 아니면 실패로 끝낸다"
  new_frontend="easy-doc-frontend:20261202-${c_backend:0:8}"
  new_backend="easy-doc-backend:20261202-${c_backend:0:8}"
  printf '%s\n%s\n' "$new_frontend" "$new_backend" >> "$state/images"
  export STUB_UP_SKIP_APPLY="$stale_service"
  run_deploy deploy "$server" "$c_backend" all "$new_frontend" "$new_backend"
  [ "$rc" != 0 ] || fail "옛 이미지로 떠 있는 $stale_service 를 성공으로 끝냈다"
  assert_contains '오류 메시지' "$stale_service" "$(stderr_of)"
  end_case
done

new_case 'deploy frontend: up 실패에서 되돌린다'
new_frontend="easy-doc-frontend:20261202-${c_frontend:0:8}"
printf '%s\n' "$new_frontend" >> "$state/images"
export STUB_UP_FAIL=first
run_deploy deploy "$server" "$c_frontend" frontend "$new_frontend"
[ "$rc" != 0 ] || fail 'up 실패를 성공으로 끝냈다'
assert_eq 'HEAD' "$c_base" "$(head_of)"
assert_eq '브랜치' main "$(branch_of)"
assert_env_untouched
assert_eq 'up 호출 수' 2 "$(log_count ' up -d ')"
end_case

new_case 'deploy: compose 모델이 깨지면 컨테이너를 건드리기 전에 되돌린다'
new_frontend="easy-doc-frontend:20261202-${c_frontend:0:8}"
printf '%s\n' "$new_frontend" >> "$state/images"
export STUB_CONFIG_FAIL=1
run_deploy deploy "$server" "$c_frontend" frontend "$new_frontend"
[ "$rc" != 0 ] || fail '깨진 compose 모델로 배포를 이어 갔다'
assert_eq 'HEAD' "$c_base" "$(head_of)"
assert_eq '브랜치' main "$(branch_of)"
assert_env_untouched
assert_eq 'up 호출 수' 0 "$(log_count ' up -d ')"
end_case

new_case 'deploy: 적재되지 않은 이미지는 아무것도 바꾸기 전에 거절한다'
run_deploy deploy "$server" "$c_frontend" frontend "easy-doc-frontend:20261202-${c_frontend:0:8}"
[ "$rc" != 0 ] || fail '서버에 없는 이미지로 배포했다'
assert_eq 'HEAD' "$c_base" "$(head_of)"
assert_env_untouched
assert_eq 'up 호출 수' 0 "$(log_count ' up -d ')"
end_case

new_case 'deploy: 서버 .env 의 이미지 값이 이상하면 바꾸기 전에 거절한다'
# 되돌릴 때 이 값이 sed 치환식에 들어간다 — `&` 하나로 되돌리기가 망가진다.
sed -i 's|^FRONTEND_IMAGE=.*|FRONTEND_IMAGE=easy-doc-frontend:bad\&tag|' "$server/.env"
cp "$server/.env" "$case_dir/env.before"
new_frontend="easy-doc-frontend:20261202-${c_frontend:0:8}"
printf '%s\n' "$new_frontend" >> "$state/images"
run_deploy deploy "$server" "$c_frontend" frontend "$new_frontend"
[ "$rc" != 0 ] || fail '되돌릴 수 없는 .env 값으로 배포했다'
assert_contains '오류 메시지' 'FRONTEND_IMAGE' "$(stderr_of)"
assert_eq 'HEAD' "$c_base" "$(head_of)"
assert_env_untouched
assert_eq 'up 호출 수' 0 "$(log_count ' up -d ')"
end_case

# --- deploy: 인자 검증 --------------------------------------------------------

new_case 'deploy: 이미지 이름 꼴이 아니면 거절한다'
for bad in 'easy-doc-frontend:' 'EASY-DOC:tag' 'easy-doc-frontend:-tag' 'easy-doc-frontend'; do
  run_deploy deploy "$server" "$c_frontend" frontend "$bad"
  [ "$rc" != 0 ] || fail "이상한 이미지 이름을 통과시켰다: $bad"
done
assert_eq 'up 호출 수' 0 "$(log_count ' up -d ')"
assert_env_untouched
end_case

new_case 'deploy frontend: 백엔드 이미지를 주면 거절한다'
run_deploy deploy "$server" "$c_frontend" frontend "$deployed_frontend" "$deployed_backend"
[ "$rc" != 0 ] || fail 'frontend 범위에 백엔드 이미지를 받았다'
end_case

new_case 'deploy all: 백엔드 이미지를 빼면 거절한다'
run_deploy deploy "$server" "$c_backend" all "$deployed_frontend"
[ "$rc" != 0 ] || fail 'all 범위에서 백엔드 이미지 없이 배포했다'
assert_eq 'up 호출 수' 0 "$(log_count ' up -d ')"
end_case

new_case 'deploy: 첫 인자가 preflight·deploy 가 아니면 거절한다'
run_deploy rollback "$server" "$c_frontend" all
[ "$rc" != 0 ] || fail '모르는 하위 명령을 통과시켰다'
end_case

new_case 'preflight: 들어갈 수 없는 폴더는 경로를 적지 않고 거절한다'
run_deploy preflight "$case_dir/없는-폴더" "$c_frontend" all
[ "$rc" != 0 ] || fail '없는 폴더를 통과시켰다'
assert_not_contains '오류 메시지' '없는-폴더' "$(stderr_of)"
assert_contains '오류 메시지' 'DEPLOY_PATH' "$(stderr_of)"
end_case

# --- 전체 로그 경계 -----------------------------------------------------------

CASE='모든 케이스 합산'
grep -q -- ' config' "$work/all-commands" || fail 'compose config 를 한 번도 부르지 않았다'
while IFS= read -r line; do
  case "$line" in
    *' config'*) assert_contains 'compose config' '--quiet' "$line" ;;
  esac
done < "$work/all-commands"

printf 'deploy.sh 경계 테스트 %d건 통과\n' "$pass_no"
