#!/usr/bin/env bash
# 빌드 호스트에서 운영 서버로 Docker 이미지를 보낸다. 레지스트리를 쓰지 않는다.
#
#   FRONTEND_IMAGE=easy-doc-frontend:20261203-abcdef12 ops/production/ship-images.sh --dry-run
#   FRONTEND_IMAGE=easy-doc-frontend:20261203-abcdef12 ops/production/ship-images.sh
#   ops/production/ship-images.sh --target deploy@203.0.113.10 easy-doc-backend:local
#
# 운영 서버(4 vCPU / 4 GB)에서는 이미지를 만들지 않는다 — Gradle 이미지 빌드를 서비스와 같은
# 호스트에서 돌리지 않는다. 그래서 이미지는 여기서 만들고 `docker save | gzip | ssh docker load` 로
# 보낸다. 이 스크립트는 **빌드하지 않고** compose 도 실행하지 않는다. 빌드는 평소의
# `docker compose build` 로, 기동은 운영 서버에서 docs/production-runbook.md 를 따른다.
#
# 보낼 이미지 — 인자로 주면 그것만, 주지 않으면 아래 세 개다.
#   BACKEND_IMAGE          (기본 easy-doc-backend:local — compose.yml 기본값과 같다)
#   FRONTEND_IMAGE         (기본값 없음, 반드시 지정 — 배포마다 태그가 달라진다)
#   POSTGRES_BACKUP_IMAGE  (기본 easy-doc-postgres-backup:local)
#
# 옵션
#   --target <user@host>   ssh 대상 (기본 ${EASYDOC_SHIP_TARGET:-deploy@easydoc.kr})
#   --dry-run, -n          연결하지 않고 전송 대상과 이미지 이름만 보여준다
#   --force                아무 일도 하지 않는다(옛 호출 호환) — 실행할 때마다 지정한 이미지를 모두 보낸다
#   --help, -h
#
# 지정한 이미지를 한 번의 ssh 연결로 모두 보낸다. 원격에 이미 있는지 비교하지 않고 적재 결과도
# 대조하지 않는다 — 결과는 `docker load` 의 출력과 종료 코드로 본다. 대상이 운영 서버인지도
# 확인하지 않는다: 이름이 빌드 호스트 자신으로 풀리면 이미지를 자기 Docker 에 다시 적재하고
# 종료 코드 0 으로 끝난다(docs/production-runbook.md 머리말).
set -euo pipefail

target="${EASYDOC_SHIP_TARGET:-deploy@easydoc.kr}"
dry_run=0
images=()

usage() {
  cat <<'HELP'
사용법: ship-images.sh [--target user@host] [--dry-run|-n] [--force] [IMAGE ...]
지정한 Docker 이미지를 한 번에 전송하고 서버에서 적재합니다.
대상을 생략하면 EASYDOC_SHIP_TARGET, 그것도 없으면 운영 서버 deploy@easydoc.kr로 보냅니다.
이미지를 생략하면 BACKEND_IMAGE, FRONTEND_IMAGE, POSTGRES_BACKUP_IMAGE를 사용합니다.
FRONTEND_IMAGE는 필수이며 백엔드와 백업 이미지의 기본 태그는 :local입니다.
--dry-run은 연결 없이 대상과 이미지 이름을 표시합니다.
--force는 옛 호출과의 호환용이며 아무 일도 하지 않습니다.
HELP
}

fail() {
  printf '오류: %s\n' "$*" >&2
  exit 1
}

while (( $# )); do
  case "$1" in
    --target)
      (( $# >= 2 )) || fail '--target에 user@host가 필요합니다.'
      target="$2"
      shift
      ;;
    --target=*) target="${1#--target=}" ;;
    --dry-run|-n) dry_run=1 ;;
    --force) ;; # 기존 호출 호환. 모든 실행에서 지정한 이미지를 전송한다.
    --help|-h) usage; exit 0 ;;
    -*) fail "알 수 없는 옵션 $1" ;;
    '') fail '빈 이미지 이름은 사용할 수 없습니다.' ;;
    *) images+=("$1") ;;
  esac
  shift
done

[[ -n "$target" && "$target" != -* ]] || fail 'SSH 대상에 user@host가 필요합니다.'
if (( ${#images[@]} == 0 )); then
  [[ -n ${FRONTEND_IMAGE:-} ]] || fail 'FRONTEND_IMAGE를 지정하거나 이미지 이름을 인자로 전달하세요.'
  images=(
    "${BACKEND_IMAGE:-easy-doc-backend:local}"
    "$FRONTEND_IMAGE"
    "${POSTGRES_BACKUP_IMAGE:-easy-doc-postgres-backup:local}"
  )
fi

printf '전송 대상 %s\n' "$target"
printf '  %s\n' "${images[@]}"
if (( dry_run )); then
  exit 0
fi

docker image save -- "${images[@]}" | gzip -1 | ssh -- "$target" docker load
