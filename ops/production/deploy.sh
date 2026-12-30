#!/usr/bin/env bash
# 운영 서버에서 돈다. `.github/workflows/deploy.yml`이 이미지를 실은 뒤 이 파일을 ssh 의
# 표준입력으로 흘려 넣는다(`git show "$GITHUB_SHA:ops/production/deploy.sh" | ssh deploy
# "bash -s -- …"`). 그래서 `$0`·`BASH_SOURCE`·자기 위치에 기대지 않는다.
#
# 쓰는 법
#   deploy.sh preflight <저장소 폴더> <커밋 SHA> <all|frontend>
#   deploy.sh deploy    <저장소 폴더> <커밋 SHA> <all|frontend> <프런트 이미지> [<백엔드 이미지>]
#
# 저장소 폴더는 절대 경로여야 한다 — 워크플로가 `%q`로 따옴표를 붙여 넘기므로 `~`는 풀리지
# 않는다. 그 값(DEPLOY_PATH)은 Secret 이라 메시지에 적지 않는다.
#
# `preflight`는 서버 상태를 확인하고, 프런트 이미지 빌드에 쓸 기능 플래그만 표준출력으로
# 낸다(`KEY=true|false`). 사람이 읽을 메시지는 모두 표준오류로 간다 — 표준출력은
# 워크플로가 그대로 파싱한다. `preflight`는 서버를 바꾸지 않는다.
#
# `deploy`는 저장소를 그 커밋으로 맞추고 `.env`의 이미지 태그를 바꿔 다시 띄운다.
# `all`은 띄우기 전에 DB 덤프를 뜨고, 띄운 뒤 확인까지 통과해야 성공이다. 실패하면
# 되돌릴 수 있을 때 스스로 되돌린다. 되돌리기와 수동 대안은 docs/production-runbook.md §13.
#
# 환경변수
#   EASYDOC_DEPLOY_SETTLE_SECONDS  `all` 범위에서 `up` 뒤 확인까지 기다리는 초(기본 20).
#     backend-worker 에는 healthcheck 가 없어 `up --wait`가 프로세스가 뜬 순간 만족된다 —
#     이 기다림이 Spring 이 실패할 시간을 준다. 테스트는 0 으로 둔다.
#
# 공개 저장소의 Actions 로그에 `.env` 값과 컨테이너 로그를 싣지 않는다 — `compose config`는
# 언제나 `--quiet`로 돌리고(맨 `config`는 모든 비밀값을 출력한다), 실패해도 컨테이너 로그를
# 찍지 않고 서버에서 볼 명령만 알려 준다.
set -euo pipefail

migration_dir=backend-kotlin/infrastructure/src/main/resources/db/migration
settle_seconds=${EASYDOC_DEPLOY_SETTLE_SECONDS:-20}

fail() {
  printf '%s\n' "$*" >&2
  exit 1
}

# 이미지 이름은 아래에서 sed 치환식에 그대로 들어간다(`&`·`|`는 치환을 망가뜨린다).
# 인자로 받은 것뿐 아니라 `.env`에서 읽은 되돌리기용 값도 같은 검사를 통과해야 한다.
check_image_reference() { # 값 설명
  [[ $1 =~ ^[a-z0-9][a-z0-9._/-]*:[A-Za-z0-9_][A-Za-z0-9_.-]*$ ]] \
    || fail "$2 이미지 이름이 <저장소>:<태그> 꼴이 아니다: $1"
}

usage='쓰는 법: deploy.sh preflight <저장소 폴더> <커밋 SHA> <all|frontend>
           deploy.sh deploy <저장소 폴더> <커밋 SHA> <all|frontend> <프런트 이미지> [<백엔드 이미지>]'

[ $# -ge 1 ] || fail "$usage"
subcommand=$1
shift

frontend_image=
backend_image=
case $subcommand in
  preflight)
    [ $# -eq 3 ] || fail "$usage"
    ;;
  deploy)
    { [ $# -ge 4 ] && [ $# -le 5 ]; } || fail "$usage"
    ;;
  *)
    fail "첫 인자는 preflight 나 deploy 여야 한다: $subcommand"
    ;;
esac

dir=$1 sha=$2 mode=$3
if [ "$subcommand" = deploy ]; then
  frontend_image=$4
  backend_image=${5:-}
fi

# --- 인자 검증 ---------------------------------------------------------------

[[ $sha =~ ^[0-9a-f]{40}$ ]] || fail "커밋 SHA 는 소문자 16진수 40자여야 한다: $sha"
case $mode in
  all | frontend) ;;
  *) fail "서비스 범위는 all 이나 frontend 여야 한다: $mode" ;;
esac
[[ $settle_seconds =~ ^[0-9]+$ ]] \
  || fail "EASYDOC_DEPLOY_SETTLE_SECONDS 는 0 이상의 정수여야 한다: $settle_seconds"

if [ "$subcommand" = deploy ]; then
  [ -n "$frontend_image" ] || fail '프런트 이미지를 지정해야 한다'
  check_image_reference "$frontend_image" '프런트'
  if [ "$mode" = all ]; then
    [ -n "$backend_image" ] || fail 'all 범위에는 백엔드 이미지도 지정해야 한다'
    check_image_reference "$backend_image" '백엔드'
  else
    [ -z "$backend_image" ] \
      || fail 'frontend 범위에서는 백엔드 이미지를 받지 않는다. 백엔드까지 바꾸려면 all 로 실행한다'
  fi
fi

# --- 공통 확인 ---------------------------------------------------------------

cd "$dir" 2> /dev/null \
  || fail 'DEPLOY_PATH 폴더로 들어갈 수 없다. 서버의 배포 폴더를 가리키는 절대 경로여야 한다(물결표는 풀리지 않는다)'

# 폴더 이름이 compose 프로젝트 이름이다 — 다른 폴더에서 띄우면 빈 DB 볼륨이 새로 생긴다.
compose() {
  docker compose --progress quiet \
    -f compose.yml -f compose.pilot.yml -f compose.production.yml "$@"
}
# 컨테이너 로그는 찍지 않는다. 서비스·이미지·상태만 본다.
status() { compose ps -a --format '{{.Service}} {{.Image}} {{.Status}}' || true; }

# `.env`에는 같은 키가 두 번 적힌 줄이 있다(마지막 줄이 이긴다). 따옴표 한 겹은 벗긴다.
env_value() {
  sed -n "s/^$1=//p" .env | tail -1 | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'\$/\1/"
}

set_image() { # 키 값 — 빈 값은 그 줄을 지운다
  if grep -q "^$1=" .env; then
    if [ -n "$2" ]; then
      sed -i "s|^$1=.*|$1=$2|" .env
    else
      sed -i "/^$1=/d" .env
    fi
  elif [ -n "$2" ]; then
    [ -z "$(tail -c1 .env)" ] || echo >> .env
    printf '%s=%s\n' "$1" "$2" >> .env
  fi
}

container_count() {
  if [ -z "$1" ]; then
    printf '0\n'
  else
    printf '%s\n' "$1" | wc -l
  fi
}

require_single_container() { # 서비스 컨테이너목록
  case "$(container_count "$2")" in
    0) fail "이 폴더에서 띄운 스택이 없다($1). 첫 기동은 docs/production-runbook.md §5 를 따르고 DEPLOY_PATH 를 확인한다" ;;
    1) ;;
    *) fail "$1 컨테이너가 여러 개다. 끝난 docker compose run 컨테이너를 지우고 다시 실행한다" ;;
  esac
}

running_image() { # 컨테이너
  local image
  image=$(docker inspect --format '{{.Config.Image}}' "$1")
  case $image in
    *:*) ;;
    ?*) image=$image:latest ;;
  esac
  printf '%s\n' "$image"
}

git rev-parse --git-dir > /dev/null 2>&1 || fail '배포 폴더가 git 저장소가 아니다. DEPLOY_PATH 를 확인한다'
[ -f .env ] || fail '.env 가 없다. DEPLOY_PATH 가 서버의 배포 폴더인지 확인한다'
# 운영자가 서버에서 직접 고친 파일을 checkout 으로 덮어쓰지 않는다.
[ -z "$(git status --porcelain --untracked-files=no)" ] \
  || fail '서버의 추적 파일이 수정돼 있다. 서버에서 먼저 정리하고 다시 실행한다'

deployed_backend_image=$(env_value BACKEND_IMAGE)

frontend_containers=$(compose ps -aq frontend)
require_single_container frontend "$frontend_containers"
backend_containers=$(compose ps -aq backend-api)
require_single_container backend-api "$backend_containers"
if [ "$mode" = all ]; then
  # 떠 있지 않아도 된다 — 이번 배포가 그 고장을 고치는 것일 수 있다. 덤프는 떠 있어야 뜬다.
  # `--status running` 은 쓰지 않는다: 돌고 있는 일회성 `compose run` 컨테이너도 그 조건을
  # 만족한다. 맨 `ps -q` 는 돌고 있는 **서비스** 컨테이너만 센다.
  [ -n "$(compose ps -q postgres-backup)" ] \
    || fail 'postgres-backup 이 돌고 있지 않아 배포 전 DB 덤프를 뜰 수 없다. docs/production-runbook.md §5 로 스택을 먼저 정상화한다'
else
  [ -n "$deployed_backend_image" ] \
    || fail '서버 .env 에 BACKEND_IMAGE 가 없다. services=all 로 실행한다'
  check_image_reference "$deployed_backend_image" '서버 .env 의 BACKEND_IMAGE'
  # 새 프런트 nginx 는 기동할 때 upstream 이름을 한 번 풀어 본다 — backend-api 가 없으면 죽는다.
  # 위에서 하나로 특정한 서비스 컨테이너를 직접 본다(일회성 컨테이너가 조건을 채우지 않게).
  backend_api_status=$(docker inspect --format '{{.State.Status}}' "$backend_containers")
  [ "$backend_api_status" = running ] \
    || fail "backend-api 가 돌고 있지 않다($backend_api_status). 새 프런트 컨테이너는 기동할 때 backend-api 이름을 풀어 보므로 뜨지 못한다 — services=all 로 실행한다"
  # 아래 "배포된 백엔드 커밋" 되짚기가 실제로 돌고 있는 이미지와 같은 짝을 봐야 한다.
  running_backend_image=$(running_image "$backend_containers")
  [ "$running_backend_image" = "$deployed_backend_image" ] \
    || fail "서버 .env 의 BACKEND_IMAGE($deployed_backend_image)와 실제로 떠 있는 backend-api 이미지($running_backend_image)가 다르다 — services=all 로 실행한다"
fi

git fetch --quiet origin "$sha"

# 추적되지 않은(무시 대상도 아닌) 파일을 이번 커밋이 덮어쓰면 git checkout 이 거절한다.
# 빌드와 DB 덤프보다 먼저 걸러 낸다.
untracked_collisions=$(LC_ALL=C comm -12 \
  <(git ls-files --others --exclude-standard | LC_ALL=C sort) \
  <(git ls-tree -r --name-only "$sha" | LC_ALL=C sort) | sed -n '1,5p')
[ -z "$untracked_collisions" ] || fail "서버에 추적되지 않은 파일이 있고 이 커밋이 같은 경로를 덮어쓴다. 서버에서 먼저 치운다:
$untracked_collisions"

# 배포된 백엔드 이미지의 태그 끝(짧은 SHA)으로 그 이미지가 어느 커밋인지 되짚는다.
deployed_backend_commit=
backend_tag_suffix=${deployed_backend_image##*-}
if [[ $backend_tag_suffix =~ ^[0-9a-f]{7,40}$ ]]; then
  deployed_backend_commit=$(git rev-parse --verify --quiet "$backend_tag_suffix^{commit}" || true)
fi

if [ "$mode" = frontend ]; then
  [ -n "$deployed_backend_commit" ] \
    || fail '배포된 백엔드 이미지가 어느 커밋인지 알 수 없다. services=all 로 실행한다'
  git diff --quiet "$deployed_backend_commit" "$sha" -- backend-kotlin \
    || fail '배포된 백엔드와 이 커밋 사이에 backend-kotlin 이 바뀌었다. services=all 로 실행한다'
fi

# --- preflight ---------------------------------------------------------------

if [ "$subcommand" = preflight ]; then
  # 프런트 이미지의 Vite 플래그는 compose 보간으로 들어간다. 서버에 적힌 값만 내보내고,
  # 없으면 아무것도 내보내지 않는다 — 그때는 compose.yml 자신의 기본값이 쓰인다.
  for key in EASYDOC_READING_LEVEL_EXTRA_EASY_ENABLED EASYDOC_READING_LEVEL_MIDDLE_SCHOOL_ENABLED; do
    value=$(env_value "$key")
    [ -n "$value" ] || continue
    case $value in
      true | false) printf '%s=%s\n' "$key" "$value" ;;
      *) fail "$key 의 값이 true 나 false 가 아니다: $value" ;;
    esac
  done
  printf '서버 상태 확인을 마쳤다. 배포된 백엔드 커밋: %s\n' \
    "${deployed_backend_commit:-알 수 없음}" >&2
  exit 0
fi

# --- deploy -------------------------------------------------------------------

docker image inspect "$frontend_image" > /dev/null \
  || fail "프런트 이미지가 이 서버에 적재돼 있지 않다: $frontend_image"
if [ "$mode" = all ]; then
  docker image inspect "$backend_image" > /dev/null \
    || fail "백엔드 이미지가 이 서버에 적재돼 있지 않다: $backend_image"
fi

previous_frontend_image=$(env_value FRONTEND_IMAGE)
previous_backend_image=$deployed_backend_image
# 되돌릴 때 이 값들이 다시 sed 치환식에 들어간다 — 바꾸기 전에 꼴을 확인한다.
[ -z "$previous_frontend_image" ] \
  || check_image_reference "$previous_frontend_image" '서버 .env 의 FRONTEND_IMAGE'
if [ "$mode" = all ] && [ -n "$previous_backend_image" ]; then
  check_image_reference "$previous_backend_image" '서버 .env 의 BACKEND_IMAGE'
fi

frontend_was_running=$(running_image "$frontend_containers")
backend_was_running=
if [ "$mode" = all ]; then
  backend_was_running=$(running_image "$backend_containers")
fi
old_head=$(git rev-parse HEAD)
old_branch=$(git symbolic-ref --quiet --short HEAD || true)

# 되돌릴 수 있는지는 미리 정한다 — 스키마가 올라간 뒤의 옛 이미지는 뜨지 않는다.
# 파일이 지워지기만 한 경우(옛 커밋으로 되돌리는 배포)는 그대로 되돌릴 수 있다 —
# 그때 돌아갈 이미지는 스키마가 더 올라간 쪽이다.
rollback_allowed=1
if [ "$mode" = all ]; then
  if [ -z "$deployed_backend_commit" ]; then
    rollback_allowed=0
    echo '배포된 백엔드 이미지의 커밋을 알 수 없어, 실패해도 자동으로 되돌리지 않는다' >&2
  elif [ -n "$(git diff --no-renames --diff-filter=AM --name-only "$deployed_backend_commit" "$sha" -- "$migration_dir")" ]; then
    rollback_allowed=0
    echo '이번 배포가 Flyway migration 을 더하거나 고친다. 스키마가 올라가면 옛 이미지는 뜨지 않으므로 실패해도 자동으로 되돌리지 않는다' >&2
  else
    echo '실패하면 직전 커밋과 직전 이미지로 자동으로 되돌린다' >&2
  fi

  echo '배포 전 DB 덤프를 뜬다' >&2
  compose exec -T postgres-backup /bin/sh /usr/local/bin/easydoc-postgres-backup once \
    || fail '배포 전 DB 덤프가 실패했다. 아직 아무것도 바꾸지 않았다 — 서버에서 백업 상태를 먼저 확인한다'
fi

git checkout --quiet --detach "$sha" \
  || fail '서버 저장소를 이 커밋으로 맞추지 못했다. 아직 아무것도 바꾸지 않았다(컨테이너도 .env 도 그대로다)'
set_image FRONTEND_IMAGE "$frontend_image"
if [ "$mode" = all ]; then
  set_image BACKEND_IMAGE "$backend_image"
fi

restore_previous() {
  # 배포 전 브랜치에 있었으면 그 브랜치로 돌아간다 — 브랜치 포인터는 움직이지 않았다.
  if [ -n "$old_branch" ]; then
    git checkout --quiet "$old_branch"
  else
    git checkout --quiet --detach "$old_head"
  fi
  set_image FRONTEND_IMAGE "$previous_frontend_image"
  if [ "$mode" = all ]; then
    set_image BACKEND_IMAGE "$previous_backend_image"
  fi
}

if ! compose config --quiet; then
  # 아직 컨테이너를 손대지 않았으므로 되돌리는 것이 언제나 안전하다.
  restore_previous
  fail 'compose 모델이 유효하지 않다. 서버의 커밋과 .env 를 되돌렸다 — 컨테이너는 손대지 않았다'
fi

if [ "$mode" = all ]; then
  up_arguments=(up -d --no-build --wait --wait-timeout 300)
else
  up_arguments=(up -d --no-build --no-deps --wait --wait-timeout 120 frontend)
fi

verify_service() { # 서비스 기대이미지
  local service=$1 expected=$2 containers container state image state_name restarting restarts health
  # 맨 `ps -q` 는 돌고 있는 **서비스** 컨테이너만 센다 — 운영자가 띄워 둔 일회성
  # `compose run` 컨테이너(옛 이미지로 돌 수 있다)는 여기에 끼지 않는다.
  containers=$(compose ps -q "$service")
  if [ -z "$containers" ]; then
    echo "$service 컨테이너가 떠 있지 않다" >&2
    return 1
  fi
  while IFS= read -r container; do
    [ -n "$container" ] || continue
    # healthcheck 가 없는 서비스(frontend, backend-worker)는 health 가 none 으로 나온다.
    state=$(docker inspect \
      --format '{{.Config.Image}} {{.State.Status}} {{.State.Restarting}} {{.RestartCount}} {{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' \
      "$container") || return 1
    read -r image state_name restarting restarts health <<< "$state"
    case $image in
      *:*) ;;
      ?*) image=$image:latest ;;
    esac
    if [ "$image" != "$expected" ]; then
      echo "$service 가 $expected 가 아니라 $image 로 떠 있다" >&2
      return 1
    fi
    if [ "$state_name" != running ]; then
      echo "$service 의 상태가 running 이 아니다: $state_name" >&2
      return 1
    fi
    if [ "$restarting" != false ] || [ "$restarts" != 0 ]; then
      echo "$service 가 다시 뜨기를 되풀이하고 있다(restarting=$restarting, 재시작 $restarts회)" >&2
      return 1
    fi
    if [ "$health" != healthy ] && [ "$health" != none ]; then
      echo "$service 의 health 가 $health 다" >&2
      return 1
    fi
  done <<< "$containers"
}

verify_frontend_http() {
  local address
  address=$(compose port frontend 80) \
    || { echo '프런트 컨테이너의 공개 주소를 알 수 없다' >&2; return 1; }
  [ -n "$address" ] \
    || { echo '프런트 컨테이너가 공개 주소를 열지 않았다' >&2; return 1; }
  # 서버 자신이 보는 주소다 — 프록시를 타지 않고, 오래 매달리지도 않는다.
  curl -fsS --noproxy '*' --max-time 10 --retry 5 --retry-delay 2 --retry-all-errors \
    -o /dev/null "http://$address/" \
    || { echo "프런트가 http://$address/ 에 응답하지 않는다" >&2; return 1; }
}

verify_deployment() { # 프런트 기대이미지 [백엔드 기대이미지]
  if [ "$mode" = all ]; then
    # backend-worker 에는 healthcheck 가 없다 — `up --wait`는 프로세스가 뜬 순간 만족된다.
    echo "확인 전에 ${settle_seconds}초 기다린다(worker 는 healthcheck 가 없다)" >&2
    sleep "$settle_seconds"
  fi
  verify_service frontend "$1" || return 1
  if [ "$mode" = all ]; then
    verify_service backend-api "$2" || return 1
    verify_service backend-worker "$2" || return 1
  fi
  verify_frontend_http || return 1
}

# `up`의 성공 여부만으로는 판단하지 않는다. `--wait`는 이 배포가 바꾸지 않은 서비스
# (postgres-backup 등)가 healthy 가 아니어도 실패하므로, 바꾼 서비스가 멀쩡한지는 확인이 말한다.
up_ok=1
compose "${up_arguments[@]}" || up_ok=0
verify_ok=1
verify_deployment "$frontend_image" "$backend_image" || verify_ok=0

if [ "$up_ok" = 0 ] || [ "$verify_ok" = 0 ]; then
  status
  echo '자세한 로그는 서버에서 docker compose -f compose.yml -f compose.pilot.yml -f compose.production.yml logs 로 본다' >&2

  if [ "$verify_ok" = 1 ] && [ "$mode" = all ]; then
    # 바꾼 서비스는 모두 새 이미지로 떠서 확인까지 통과했다 — 되돌릴 이유가 없다.
    echo '바꾼 서비스는 새 이미지로 떠서 확인까지 통과했지만, 이 배포가 바꾸지 않은 서비스가 준비되지 않았다. 되돌리지 않고 실패로 끝낸다 — 위 상태 표에서 어느 서비스인지 본다' >&2
  elif [ "$verify_ok" = 1 ]; then
    # frontend 범위의 up 은 `--no-deps frontend` 라 프런트만 기다린다 — 다른 서비스 탓이
    # 아니다. compose 는 실패라는데 프런트는 새 이미지로 떠서 / 에 응답하는 상태다.
    echo 'compose 는 실패를 알렸지만 프런트는 새 이미지로 떠서 / 에 응답한다. 되돌리지 않고 실패로 끝낸다 — 위 상태 표와 로그로 compose 가 무엇을 실패로 봤는지 본다' >&2
  elif [ "$rollback_allowed" = 0 ]; then
    echo '위에 적은 이유로 되돌리지 않는다. 서버의 .env 와 커밋은 새 것 그대로다 — docs/production-runbook.md §13 「되돌리기」를 따른다' >&2
  elif [ "$frontend_image" = "$previous_frontend_image" ] \
    || { [ "$mode" = all ] && [ "$backend_image" = "$previous_backend_image" ]; }; then
    # 같은 태그를 다시 실으면 docker load 가 그 태그의 내용을 덮어쓴다.
    echo '같은 태그를 다시 배포했다. 돌아갈 이전 이미지가 남아 있지 않아 되돌리지 않는다 — docs/production-runbook.md §13 「되돌리기」를 따른다' >&2
  else
    printf '이전 상태(%s, %s)로 되돌린다\n' \
      "${old_branch:-${old_head:0:8}}" "${frontend_was_running:-이전 이미지 없음}" >&2
    restore_previous
    restored_ok=1
    compose "${up_arguments[@]}" || restored_ok=0
    verify_deployment "$previous_frontend_image" "$previous_backend_image" || restored_ok=0
    if [ "$restored_ok" = 1 ]; then
      echo '이전 상태로 되돌렸고 확인까지 통과했다' >&2
    else
      echo '이전 상태로 되돌렸지만 확인에 실패했다 — 서버에서 직접 본다' >&2
    fi
    status
  fi
  exit 1
fi

# 백업 스크립트는 파일 하나로 bind mount 돼 있다 — checkout 이 inode 를 바꿔도 컨테이너는
# 옛 파일을 계속 본다. 다시 띄워야 새 내용이 적용된다.
if ! git diff --quiet "$old_head" "$sha" -- ops/postgres-backup.sh; then
  compose restart postgres-backup
fi
if ! git diff --quiet "$old_head" "$sha" -- ops/postgres-backup.Dockerfile; then
  echo 'ops/postgres-backup.Dockerfile 이 바뀌었다. 이 워크플로는 백업 이미지를 빌드·전송하지 않으므로 docs/production-runbook.md §3 을 따라 직접 보낸다' >&2
fi

# 되돌릴 때 쓸, 방금까지 돌던 이미지 하나만 남기고 그 저장소의 다른 태그를 지운다.
# 같은 이미지를 다시 배포했으면 지우지 않고, 다른 저장소(백업 이미지 등)는 손대지 않는다.
# `<none>` 태그(덮어쓰여 이름을 잃은 레이어)는 이름으로 지울 수 없으므로 건드리지 않는다.
prune_repository() { # 새이미지 직전이미지
  local repository=${1%%:*}
  if [ -z "$2" ] || [ "$2" = "$1" ]; then
    return 0
  fi
  docker image ls --format '{{.Repository}}:{{.Tag}}' "$repository" \
    | grep -vxF -e "$1" -e "$2" | grep -v ':<none>$' \
    | xargs -r docker image rm || true
}

prune_repository "$frontend_image" "$frontend_was_running"
if [ "$mode" = all ]; then
  prune_repository "$backend_image" "$backend_was_running"
fi

status
if [ "$mode" = all ]; then
  printf '배포했다: %s, %s (이전: %s, %s)\n' \
    "$backend_image" "$frontend_image" \
    "${backend_was_running:-없음}" "${frontend_was_running:-없음}"
else
  printf '배포했다: %s (이전: %s)\n' "$frontend_image" "${frontend_was_running:-없음}"
fi
