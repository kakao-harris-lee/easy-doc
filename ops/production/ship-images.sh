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
#   --dry-run              로컬·원격 지문을 읽어 무엇이 나갈지 보여준다(읽기만, 전송 없음)
#   --help
#
# 끝나면 각 이미지의 내용 지문(RootFS 레이어 diff ID + Config)이 로컬·원격에서 같은지 확인하고
# 요약을 출력한다. image ID 는 저장소 방식(고전 image store / containerd image store)에 따라
# 같은 이미지에서도 달라지므로 비교하지 않는다. 지문에는 레이어를 바꾸지 않는 지시어
# (HEALTHCHECK·VOLUME·SHELL·STOPSIGNAL)도 들어간다 — `:local` 처럼 재사용하는 태그에서
# 그런 변경만 있는 이미지를 "이미 있음" 으로 건너뛰지 않게 한다.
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
# 동작을 정하는 Config 필드다. Entrypoint·Cmd·Env·Shell·WorkingDir·User·StopSignal·
# ExposedPorts·Volumes·Labels·Healthcheck 가 모두 들어간다. 레이어를 바꾸지 않는
# 지시어(HEALTHCHECK·VOLUME·SHELL·STOPSIGNAL)만 다른 이미지가 같은 지문이 나오면,
# `:local` 처럼 재사용하는 태그에서 바뀐 이미지를 "이미 있음" 으로 건너뛴다.
# map 인 ExposedPorts·Volumes·Labels 도 Go 템플릿이 키를 정렬해 출력하므로 결과가 일정하다.
# 비어 있는 목록·map 은 `range` 가 아무것도 내지 않아 null/{} 표기 차이에 걸리지 않고,
# Healthcheck 는 설정이 없으면 nil 포인터라서 `with` 로 감싼다(없으면 아무것도 내지 않는다).
#
# **ssh 에는 argv 가 없다.** ssh 는 호스트 뒤의 인자를 공백 하나로 이어 붙여 **문자열 하나**로
# 보내고, 원격 로그인 셸이 그것을 다시 파싱한다. 그래서 줄바꿈과 공백이 든 템플릿을 인자로
# 넘기면 원격에서 여러 명령으로 쪼개져 실행된다(`{{end}}: command not found`). 템플릿과
# 이미지 이름은 전부 **stdin 으로 보내는 스크립트 안**에 담고, ssh 인자로는 재해석돼도 뜻이
# 바뀌지 않는 고정 토큰(`sh`)만 넘긴다.

# POSIX 셸이 한 단어로 읽는 리터럴로 감싼다. 안쪽 ' 는 '\'' 로 끊어 잇는다.
single_quote() {
  printf "'%s'" "${1//\'/\'\\\'\'}"
}

# 로컬과 원격이 **같은 코드**로 지문을 내야 비교에 뜻이 있으므로, 이 스크립트 하나를 양쪽
# sh 에 stdin 으로 먹인다. 출력은 `FINGERPRINT <sha256>` 한 줄이거나 `ABSENT` 한 줄이고,
# 그 밖의 경우는 0 이 아닌 종료코드로 끝난다 — 호출부가 형식을 엄격히 본다.
fingerprint_script() {
  printf 'image=%s\n' "$(single_quote "$1")"
  cat <<'REMOTE'
template='{{range .RootFS.Layers}}layer {{.}}
{{end}}{{range .Config.Entrypoint}}entrypoint {{.}}
{{end}}{{range .Config.Cmd}}cmd {{.}}
{{end}}{{range .Config.Env}}env {{.}}
{{end}}{{range .Config.Shell}}shell {{.}}
{{end}}workingdir {{.Config.WorkingDir}}
user {{.Config.User}}
stopsignal {{.Config.StopSignal}}
{{range $port, $unused := .Config.ExposedPorts}}port {{$port}}
{{end}}{{range $volume, $unused := .Config.Volumes}}volume {{$volume}}
{{end}}{{range $key, $value := .Config.Labels}}label {{$key}}={{$value}}
{{end}}{{with .Config.Healthcheck}}{{range .Test}}healthcheck-test {{.}}
{{end}}healthcheck-interval {{.Interval}}
healthcheck-timeout {{.Timeout}}
healthcheck-startperiod {{.StartPeriod}}
healthcheck-retries {{.Retries}}
{{end}}'

command -v docker >/dev/null 2>&1 || { echo '지문: docker 가 없습니다.' >&2; exit 3; }
command -v sha256sum >/dev/null 2>&1 || { echo '지문: sha256sum 이 없습니다.' >&2; exit 3; }
docker info >/dev/null 2>&1 || { echo '지문: docker 데몬에 접근할 수 없습니다.' >&2; exit 3; }

# 존재 여부를 **먼저** 따로 본다. 데몬은 바로 위에서 확인했으므로 이 실패는 "이미지가
# 없다" 는 뜻이다. 지문용 inspect 하나로 합치면 템플릿·스크립트 오류가 "이미지 없음" 과
# 같은 실패로 보이고, 그러면 깨진 상태에서 조용히 "없으니 보내자" 로 넘어간다.
if ! docker image inspect "$image" >/dev/null 2>&1; then
  echo ABSENT
  exit 0
fi

if ! inspected="$(docker image inspect --format "$template" "$image")"; then
  echo "지문: 이미지는 있는데 지문용 inspect 가 실패했습니다(템플릿 문제): $image" >&2
  exit 4
fi
if [ -z "$inspected" ]; then
  echo "지문: 지문용 inspect 가 빈 결과를 냈습니다: $image" >&2
  exit 4
fi
printf 'FINGERPRINT %s\n' "$(printf '%s' "$inspected" | sha256sum | cut -d ' ' -f 1)"
REMOTE
}

# 원격 셸에 스크립트를 stdin 으로 먹인다. ssh 인자는 호스트와 고정 토큰 `sh` 뿐이다.
remote_sh() {
  ssh "${TARGET}" sh
}

# probe_fingerprint <local|remote> <이미지> → FP_RESULT 에 지문, 이미지가 없으면 빈 문자열.
# 알아볼 수 없는 출력은 즉시 실패다 — 원격 셸이 스크립트를 잘못 해석한 것을 "없으니
# 보내자" 로 읽어 수백 MB 를 흘려보내지 않는다.
FP_RESULT=''
probe_fingerprint() {
  local side="$1" image="$2" label='로컬' output status answer
  [ "${side}" = local ] || label='원격'

  if [ "${side}" = local ]; then
    if output="$(fingerprint_script "${image}" | sh)"; then status=0; else status=$?; fi
  else
    if output="$(fingerprint_script "${image}" | remote_sh)"; then status=0; else status=$?; fi
  fi

  # 원격 로그인 셸의 dotfile 이 뭔가 출력할 수 있으므로(배너·echo) 줄을 골라 읽는다.
  # 고르는 조건은 느슨하게 두지 않는다 — 형식이 정확히 맞는 **마지막** 줄만 답으로 본다.
  answer="$(printf '%s\n' "${output}" \
    | grep -E '^(FINGERPRINT [0-9a-f]{64}|ABSENT)$' | tail -n 1)" || true
  if [ -z "${answer}" ]; then
    fail "${label} 지문 조회에서 답을 찾지 못했습니다: ${image} (종료코드 ${status})
  받은 출력: ${output:-(없음)}
  위에 셸 오류가 찍혔다면 원격에 보낸 명령이 재해석된 것이다 — ssh 는 호스트 뒤 인자를
  공백으로 이어 붙여 원격 셸이 다시 파싱하게 하므로, 보낼 것은 모두 stdin 으로 가야 한다."
  fi
  [ "${status}" -eq 0 ] \
    || fail "${label} 지문 조회가 '${answer}' 를 냈는데 종료코드 ${status} 로 끝났습니다: ${image}"

  if [ "${answer}" = ABSENT ]; then
    FP_RESULT=''
  else
    FP_RESULT="${answer#FINGERPRINT }"
  fi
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
  probe_fingerprint local "${image}"
  [ -n "${FP_RESULT}" ] \
    || fail "로컬에 이미지가 없습니다: ${image} (먼저 빌드하세요 — 이 스크립트는 빌드하지 않습니다)"
  LOCAL_FINGERPRINTS+=("${FP_RESULT}")
  size="$(docker image inspect --format '{{.Size}}' "${image}")"
  printf '  %s\n    지문 %s  (%s MB, 압축 전)\n' "${image}" "${FP_RESULT}" "$((size / 1000000))"
done

echo "=== 대상 ==="
echo "  ssh ${TARGET}"
# dry-run 도 이 확인은 한다 — 읽기만 하고, 원격이 준비됐는지는 미리 알고 싶은 것이다.
printf '%s\n' 'command -v docker >/dev/null' | remote_sh \
  || fail "원격에 docker 가 없거나 ssh 가 실패했습니다: ${TARGET} (bootstrap-server.sh 를 먼저 실행하세요)"
# 데몬에 **접근**까지 되는지 본다. docker 그룹 추가는 다시 로그인해야 적용되므로,
# bootstrap 직후에는 바이너리는 있어도 권한이 없을 수 있다. 수백 MB 를 보낸 뒤
# `docker load` 가 권한 오류로 죽는 것보다 지금 멈추는 편이 낫다.
printf '%s\n' 'docker info >/dev/null 2>&1' | remote_sh \
  || fail "원격에서 docker 데몬에 접근할 수 없습니다: ${TARGET}
  deploy 를 docker 그룹에 넣은 뒤 **다시 로그인**해야 적용됩니다(bootstrap-server.sh 3단계).
  원격에서 'docker ps' 가 sudo 없이 되는지 확인하세요."

# dry-run 은 원격 지문까지 **읽어서** 무엇이 전송될지 보여준다. 읽기만 하므로 원격 상태를
# 바꾸지 않는다 — 어차피 보내기 전에 알고 싶은 것은 "이번에 무엇이 실제로 나가는가" 다.
if [ "${DRY_RUN}" -eq 1 ]; then
  echo
  echo '=== dry-run: 원격 지문만 읽고 아무것도 보내지 않습니다 ==='
  index=0
  for image in "${IMAGES[@]}"; do
    local_fingerprint="${LOCAL_FINGERPRINTS[${index}]}"
    index=$((index + 1))
    probe_fingerprint remote "${image}"
    if [ "${FORCE}" -eq 1 ]; then
      action='보냄 (--force — 원격 지문을 보지 않는다)'
    elif [ "${FP_RESULT}" = "${local_fingerprint}" ]; then
      action='건너뜀 (원격에 같은 내용이 이미 있다)'
    else
      action='보냄'
    fi
    printf '  %s\n    로컬  %s\n    원격  %s\n    실제로 실행하면: %s\n' \
      "${image}" "${local_fingerprint}" "${FP_RESULT:-ABSENT (원격에 그 이미지가 없다)}" "${action}"
  done
  echo
  echo '전송은 이렇게 한다 — dry-run 이라 실행하지 않는다'
  for image in "${IMAGES[@]}"; do
    echo "  docker save ${image} | gzip -c | ssh ${TARGET} docker load"
  done
  exit 0
fi

SHIPPED=()
SKIPPED=()
index=0
for image in "${IMAGES[@]}"; do
  local_fingerprint="${LOCAL_FINGERPRINTS[${index}]}"
  index=$((index + 1))

  # --force 면 전송 전 조회를 하지 않는다. 결과를 쓰지도 않는데, 그 조회가 실패하면
  # 운영자가 일부러 강제한 전송이 시작조차 못 하고 끝난다. 전송 뒤 검증은 그대로 한다.
  if [ "${FORCE}" -eq 0 ]; then
    # 지문을 못 읽는 상황(원격 셸이 스크립트를 잘못 해석했거나 데몬이 죽은 경우)은
    # probe_fingerprint 안에서 바로 멈춘다 — 수백 MB 를 보내기 전에 멈추는 편이 낫다.
    probe_fingerprint remote "${image}"
    if [ "${FP_RESULT}" = "${local_fingerprint}" ]; then
      echo "=== 건너뜀: ${image} (원격에 같은 내용의 이미지가 이미 있습니다) ==="
      SKIPPED+=("${image}")
      continue
    fi
  fi

  echo "=== 전송: ${image} ==="
  # pipefail 이 켜져 있으므로 docker save 가 실패하면 전체가 실패한다 —
  # 잘린 tar 가 원격에서 load 되지 않게 한다.
  #
  # 여기서 ssh 인자는 재해석돼도 뜻이 바뀌지 않는 두 단어(`docker load`)다. stdin 은 이미지
  # 스트림이 쓰고 있어서 스크립트를 보낼 수 없다. `sh -c 'docker load'` 로 감싸면 인자가
  # `sh -c docker load` 로 이어 붙어 `$0=load` 인 `sh -c docker` 가 되므로 쓰지 않는다.
  docker save "${image}" | gzip -c | ssh "${TARGET}" docker load

  probe_fingerprint remote "${image}"
  if [ -z "${FP_RESULT}" ]; then
    fail "전송 뒤에도 원격에 그 이미지가 없습니다: ${image}
  docker load 가 반영되지 않았습니다 — 위 load 출력과 원격의 'docker image ls' 를 보세요."
  fi
  if [ "${FP_RESULT}" != "${local_fingerprint}" ]; then
    fail "원격 이미지의 내용이 다릅니다: ${image}
  로컬  ${local_fingerprint}
  원격  ${FP_RESULT}
  지문은 RootFS 레이어 diff ID 와 Config(Entrypoint·Cmd·Env·Shell·WorkingDir·User·StopSignal·
  ExposedPorts·Volumes·Labels·Healthcheck) 의 sha256 이다. image ID 는 저장소 방식에 따라
  달라지므로 비교하지 않는다."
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
