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
#   --force                원격에 같은 내용의 이미지가 이미 있어도 다시 보낸다
#   --dry-run              무엇을 보낼지만 출력한다(ssh·전송 없음)
#   --help
#
# 끝나면 각 이미지의 내용 지문(RootFS 레이어 diff ID + Config)이 로컬·원격에서 같은지 확인하고
# 요약을 출력한다. image ID 는 저장소 방식(고전 image store / containerd image store)에 따라
# 같은 이미지에서도 달라지므로 비교하지 않는다.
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

# 이미지 지문 — 내용으로 비교한다. `.Id` 는 쓸 수 없다. 고전 image store 는 image config
# 파일의 해시를 ID 로 보고하지만, containerd image store(Docker 29 이상에서
# `--feature containerd-snapshotter=true`, `docker info` 의 driver-type
# io.containerd.snapshotter.v1 — 운영 서버가 이 설정이다)는 manifest digest 를 ID 로
# 보고한다. 그래서 `docker save | docker load` 로 **바이트가 같은** 이미지를 옮겨도 두
# 호스트의 ID 가 다르고, ID 를 대조하면 매번 실패한다.
#
# 대신 저장소 방식과 무관한 값을 비교한다 — 순서가 있는 RootFS 레이어 diff ID 와, 런타임
# 동작을 정하는 Config 필드(Entrypoint·Cmd·Env·WorkingDir·User·ExposedPorts·Labels)다.
# map 인 ExposedPorts·Labels 도 Go 템플릿이 키를 정렬해 출력하므로 결과가 일정하다.
# 비어 있는 목록·map 은 `range` 가 아무것도 내지 않아 null/{} 표기 차이에 걸리지 않는다.
# shellcheck disable=SC2016  # 템플릿 안의 변수는 Go 템플릿 것이다 — 셸이 확장하면 안 된다.
FINGERPRINT_TEMPLATE='{{range .RootFS.Layers}}layer {{.}}
{{end}}{{range .Config.Entrypoint}}entrypoint {{.}}
{{end}}{{range .Config.Cmd}}cmd {{.}}
{{end}}{{range .Config.Env}}env {{.}}
{{end}}workingdir {{.Config.WorkingDir}}
user {{.Config.User}}
{{range $port, $unused := .Config.ExposedPorts}}port {{$port}}
{{end}}{{range $key, $value := .Config.Labels}}label {{$key}}={{$value}}
{{end}}'

# 로컬과 원격이 **같은 코드**로 해시해야 비교에 뜻이 있으므로, 스니펫 하나를 양쪽 sh 에
# 먹인다. 이미지 이름과 템플릿은 셸의 위치 인자로 넘긴다(명령 문자열에 끼워 넣어 원격에서
# 다시 해석되게 하지 않는다). 이미지가 없으면 빈 문자열이다 — docker 가 실패했을 때
# 빈 입력의 해시(모든 이미지에 같은 값)가 나오지 않게 해시 전에 멈춘다.
# shellcheck disable=SC2016  # 양쪽 sh 가 실행할 코드다 — 변수는 그 sh 가 해석한다.
FINGERPRINT_SNIPPET='
if ! command -v sha256sum >/dev/null 2>&1; then
  echo "sha256sum 이 없어 이미지 지문을 계산할 수 없습니다." >&2
  exit 0
fi
inspected="$(docker image inspect --format "$2" "$1" 2>/dev/null)" || exit 0
[ -n "$inspected" ] || exit 0
printf "%s" "$inspected" | sha256sum | cut -d " " -f 1
'

local_image_fingerprint() {
  printf '%s' "${FINGERPRINT_SNIPPET}" | sh -s -- "$1" "${FINGERPRINT_TEMPLATE}"
}

remote_image_fingerprint() {
  printf '%s' "${FINGERPRINT_SNIPPET}" | ssh "${TARGET}" sh -s -- "$1" "${FINGERPRINT_TEMPLATE}" || true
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
command -v sha256sum >/dev/null || fail 'sha256sum 이 필요합니다(이미지 지문 계산).'

# 하나라도 없으면 아무것도 보내지 않는다 — 반쯤 보낸 상태로 끝나지 않게 먼저 전부 확인한다.
echo "=== 로컬 이미지 확인 ==="
LOCAL_FINGERPRINTS=()
for image in "${IMAGES[@]}"; do
  if ! size="$(docker image inspect --format '{{.Size}}' "${image}" 2>/dev/null)"; then
    fail "로컬에 이미지가 없습니다: ${image} (먼저 빌드하세요 — 이 스크립트는 빌드하지 않습니다)"
  fi
  fingerprint="$(local_image_fingerprint "${image}")"
  [ -n "${fingerprint}" ] || fail "로컬 이미지의 지문을 계산하지 못했습니다: ${image}"
  LOCAL_FINGERPRINTS+=("${fingerprint}")
  printf '  %s\n    지문 %s  (%s MB, 압축 전)\n' "${image}" "${fingerprint}" "$((size / 1000000))"
done

echo "=== 대상 ==="
echo "  ssh ${TARGET}"
if [ "${DRY_RUN}" -eq 1 ]; then
  echo
  echo '=== dry-run: 아래 명령을 실행하지 않습니다 ==='
  for image in "${IMAGES[@]}"; do
    echo "  docker save ${image} | gzip -c | ssh ${TARGET} docker load"
  done
  echo "  ssh ${TARGET} sh -s -- <각 이미지>   # 원격 지문(RootFS 레이어 diff ID + Config)을 로컬과 대조"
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
  local_fingerprint="${LOCAL_FINGERPRINTS[${index}]}"
  index=$((index + 1))

  remote_fingerprint="$(remote_image_fingerprint "${image}")"
  if [ "${FORCE}" -eq 0 ] && [ "${remote_fingerprint}" = "${local_fingerprint}" ]; then
    echo "=== 건너뜀: ${image} (원격에 같은 내용의 이미지가 이미 있습니다) ==="
    SKIPPED+=("${image}")
    continue
  fi

  echo "=== 전송: ${image} ==="
  # pipefail 이 켜져 있으므로 docker save 가 실패하면 전체가 실패한다 —
  # 잘린 tar 가 원격에서 load 되지 않게 한다.
  docker save "${image}" | gzip -c | ssh "${TARGET}" docker load

  remote_fingerprint="$(remote_image_fingerprint "${image}")"
  if [ "${remote_fingerprint}" != "${local_fingerprint}" ]; then
    fail "원격 이미지의 내용이 다릅니다: ${image}
  로컬  ${local_fingerprint}
  원격  ${remote_fingerprint:-(지문 없음 — 원격에 이미지가 없거나 docker inspect 가 실패했습니다)}
  지문은 RootFS 레이어 diff ID 와 Config(Entrypoint·Cmd·Env·WorkingDir·User·ExposedPorts·Labels) 의
  sha256 이다. image ID 는 저장소 방식에 따라 달라지므로 비교하지 않는다."
  fi
  echo "  확인: 원격 이미지의 지문이 로컬과 같습니다."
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
