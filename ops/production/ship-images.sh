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
#   --target <user@host>   ssh 대상 (기본 ${EASYDOC_SHIP_TARGET:-deploy@chaebee.net})
#   --force                원격에 같은 이미지 ID 가 이미 있어도 다시 보낸다
#   --dry-run              무엇을 보낼지만 출력한다(ssh·전송 없음)
#   --help
#
# 끝나면 각 이미지의 로컬·원격 image ID 가 같은지 확인하고 요약을 출력한다.
set -euo pipefail

TARGET="${EASYDOC_SHIP_TARGET:-deploy@chaebee.net}"
DRY_RUN=0
FORCE=0
IMAGES=()

usage() {
  sed -e '1d' -e '/^[^#]/,$d' "${BASH_SOURCE[0]}" | sed -e 's/^#//' -e 's/^ //'
}

fail() {
  echo "오류: $1" >&2
  exit 1
}

# 원격 이미지 ID. 이미지 이름은 원격 셸의 위치 인자로 넘긴다(명령 문자열에 끼워 넣어
# 원격에서 다시 해석되게 하지 않는다). 없는 이미지면 빈 문자열이다.
remote_image_id() {
  ssh "${TARGET}" sh -s -- "$1" <<'REMOTE' || true
docker image inspect --format '{{.Id}}' "$1" 2>/dev/null
REMOTE
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --target) [ "$#" -ge 2 ] || fail '--target 에 user@host 가 필요합니다.'; TARGET="$2"; shift ;;
    --target=*) TARGET="${1#--target=}" ;;
    --force) FORCE=1 ;;
    --dry-run|-n) DRY_RUN=1 ;;
    --help|-h) usage; exit 0 ;;
    -*) fail "모르는 옵션: $1 (--help)" ;;
    *) IMAGES+=("$1") ;;
  esac
  shift
done

USED_DEFAULT_SET=0
if [ "${#IMAGES[@]}" -eq 0 ]; then
  [ -n "${FRONTEND_IMAGE:-}" ] || fail 'FRONTEND_IMAGE 를 지정하세요 — 프런트 이미지는 배포마다 태그가 달라서 기본값을 두지 않습니다. 예: FRONTEND_IMAGE=easy-doc-frontend:20261203-abcdef12'
  IMAGES=(
    "${BACKEND_IMAGE:-easy-doc-backend:local}"
    "${FRONTEND_IMAGE}"
    "${POSTGRES_BACKUP_IMAGE:-easy-doc-postgres-backup:local}"
  )
  USED_DEFAULT_SET=1
fi

[ -n "${TARGET}" ] || fail 'ssh 대상이 비어 있습니다.'
command -v docker >/dev/null || fail 'docker 가 필요합니다.'
command -v gzip >/dev/null || fail 'gzip 이 필요합니다.'
command -v ssh >/dev/null || fail 'ssh 가 필요합니다.'

# 하나라도 없으면 아무것도 보내지 않는다 — 반쯤 보낸 상태로 끝나지 않게 먼저 전부 확인한다.
echo "=== 로컬 이미지 확인 ==="
LOCAL_IDS=()
for image in "${IMAGES[@]}"; do
  if ! id="$(docker image inspect --format '{{.Id}}' "${image}" 2>/dev/null)"; then
    fail "로컬에 이미지가 없습니다: ${image} (먼저 빌드하세요 — 이 스크립트는 빌드하지 않습니다)"
  fi
  size="$(docker image inspect --format '{{.Size}}' "${image}")"
  LOCAL_IDS+=("${id}")
  printf '  %s\n    %s  (%s MB, 압축 전)\n' "${image}" "${id}" "$((size / 1000000))"
done

echo "=== 대상 ==="
echo "  ssh ${TARGET}"
if [ "${DRY_RUN}" -eq 1 ]; then
  echo
  echo '=== dry-run: 아래 명령을 실행하지 않습니다 ==='
  for image in "${IMAGES[@]}"; do
    echo "  docker save ${image} | gzip -c | ssh ${TARGET} docker load"
  done
  echo "  ssh ${TARGET} docker image inspect --format '{{.Id}}' <각 이미지>"
  exit 0
fi

ssh "${TARGET}" 'command -v docker >/dev/null' \
  || fail "원격에 docker 가 없거나 ssh 가 실패했습니다: ${TARGET} (bootstrap-server.sh 를 먼저 실행하세요)"
# 데몬에 **접근**까지 되는지 본다. docker 그룹 추가는 다시 로그인해야 적용되므로,
# bootstrap 직후에는 바이너리는 있어도 권한이 없을 수 있다. 수백 MB 를 보낸 뒤
# `docker load` 가 권한 오류로 죽는 것보다 지금 멈추는 편이 낫다.
ssh "${TARGET}" 'docker info >/dev/null 2>&1' \
  || fail "원격에서 docker 데몬에 접근할 수 없습니다: ${TARGET}
  deploy 를 docker 그룹에 넣은 뒤 **다시 로그인**해야 적용됩니다(bootstrap-server.sh 3단계).
  원격에서 'docker ps' 가 sudo 없이 되는지 확인하세요."

SHIPPED=()
SKIPPED=()
index=0
for image in "${IMAGES[@]}"; do
  local_id="${LOCAL_IDS[${index}]}"
  index=$((index + 1))

  remote_id="$(remote_image_id "${image}")"
  if [ "${FORCE}" -eq 0 ] && [ "${remote_id}" = "${local_id}" ]; then
    echo "=== 건너뜀: ${image} (원격에 같은 ID 가 이미 있습니다) ==="
    SKIPPED+=("${image}")
    continue
  fi

  echo "=== 전송: ${image} ==="
  # pipefail 이 켜져 있으므로 docker save 가 실패하면 전체가 실패한다 —
  # 잘린 tar 가 원격에서 load 되지 않게 한다.
  docker save "${image}" | gzip -c | ssh "${TARGET}" docker load

  remote_id="$(remote_image_id "${image}")"
  if [ "${remote_id}" != "${local_id}" ]; then
    fail "원격 image ID 가 다릅니다: ${image}
  로컬  ${local_id}
  원격  ${remote_id}"
  fi
  echo "  확인: 원격 ID 가 로컬과 같습니다."
  SHIPPED+=("${image}")
done

echo
echo '=== 요약 ==='
for image in "${SHIPPED[@]}"; do
  echo "  보냄     ${image}"
done
for image in "${SKIPPED[@]}"; do
  echo "  이미 있음 ${image}"
done

if [ "${USED_DEFAULT_SET}" -eq 1 ]; then
  cat <<EOF

운영 서버 .env 에 아래 태그가 적혀 있어야 compose 가 이 이미지를 띄운다
(compose.production.yml 은 두 값을 필수로 요구하고 pull 하지 않는다).
  BACKEND_IMAGE=${IMAGES[0]}
  FRONTEND_IMAGE=${IMAGES[1]}
EOF
else
  echo
  echo '운영 서버 .env 의 BACKEND_IMAGE·FRONTEND_IMAGE 가 위 태그와 같은지 확인하세요.'
fi
