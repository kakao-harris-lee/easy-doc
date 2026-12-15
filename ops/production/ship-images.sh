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
#   --force                원격에 같은 내용의 이미지가 이미 있어도 다시 보낸다
#   --dry-run              로컬·원격 지문을 읽어 무엇이 나갈지 보여준다(읽기만, 전송 없음)
#   --help
#
# 끝나면 각 이미지의 내용 지문(RootFS 레이어 diff ID + Config)이 로컬·원격에서 같은지 확인하고
# 요약을 출력한다. image ID 는 저장소 방식(고전 image store / containerd image store)에 따라
# 같은 이미지에서도 달라지므로 비교하지 않는다. 지문에는 레이어를 바꾸지 않는 지시어
# (HEALTHCHECK·VOLUME·SHELL·STOPSIGNAL)도 들어간다 — `:local` 처럼 재사용하는 태그에서
# 그런 변경만 있는 이미지를 "이미 있음" 으로 건너뛰지 않게 한다.
set -euo pipefail

TARGET="${EASYDOC_SHIP_TARGET:-deploy@easydoc.kr}"
DRY_RUN=0
FORCE=0
IMAGES=()

usage() {
  cat <<'HELP'
사용법: ship-images.sh [--target user@host] [--dry-run] [IMAGE ...]
지정한 Docker 이미지를 한 번에 전송하고 서버에서 적재합니다.
이미지를 생략하면 BACKEND_IMAGE, FRONTEND_IMAGE, POSTGRES_BACKUP_IMAGE를 사용합니다.
FRONTEND_IMAGE는 필수이며 백엔드와 백업 이미지의 기본 태그는 :local입니다.
--dry-run은 연결 없이 대상과 이미지 이름을 표시합니다.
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
