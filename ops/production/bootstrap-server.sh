#!/usr/bin/env bash
# chaebee.net 운영 서버의 1회성 root 준비 작업.
#
#   sudo ops/production/bootstrap-server.sh --dry-run   # 무엇을 할지만 출력
#   sudo ops/production/bootstrap-server.sh             # 실제 적용
#
# 하는 일
#   1. /etc/easydoc-production 표식 생성 — docker_startup.sh 가 이 호스트에서 production
#      모드만 허용하게 한다
#   2. Docker 공식 apt 저장소에서 Docker Engine + compose 플러그인 설치
#   3. deploy 사용자를 docker 그룹에 추가
#   4. docker 서비스를 부팅 시 활성화
#   5. /etc/docker/daemon.json 이 없을 때만 로그 회전 기본값 설정
#   6. /swapfile 이 있고 꺼져 있으면 켜고, /etc/fstab 에 항목이 없으면 추가
#      (파일을 새로 만들지는 않는다 — 없으면 알리고 지나간다)
#   7. vhost가 요구하는 Apache 모듈 활성화(ssl, proxy, proxy_http, headers)
#   8. ops/apache/easydoc.kr.conf 를 sites-available 로 설치하고, 인증서 두 개가
#      실제로 있을 때만 a2ensite 로 켠다
#   9. apache2ctl configtest 통과 뒤에만 apache2 를 **reload**(graceful).
#      configtest 가 실패하면 이 실행이 바꾼 vhost·a2ensite 를 되돌리고 0이 아닌 코드로
#      끝낸다 — 서버 설정을 깨진 상태로 두지 않는다.
#
# 하지 않는 일 — 이 서버에는 chaebee.net 의 Apache·Tomcat·Next.js·MariaDB 가 함께 돈다.
#   * 우리 것이 아닌 서비스를 start/stop/restart 하지 않는다.
#   * apache2 도 restart 하지 않는다(reload = graceful, 기존 연결을 끊지 않는다).
#   * apt-get upgrade / dist-upgrade 를 실행하지 않는다(다른 서비스가 재시작된다).
#   * .env, 이미지, 컨테이너를 다루지 않는다 — docs/production-runbook.md 를 따른다.
#
# 여러 번 실행해도 안전하다(멱등). 이미 되어 있는 단계는 "변경 없음"으로 지나간다.
set -euo pipefail

readonly DEPLOY_USER='deploy'
readonly DOCKER_KEYRING='/etc/apt/keyrings/docker.asc'
readonly DOCKER_APT_LIST='/etc/apt/sources.list.d/docker.list'
readonly DOCKER_DAEMON_JSON='/etc/docker/daemon.json'
readonly PRODUCTION_MARKER='/etc/easydoc-production'
readonly SWAP_FILE='/swapfile'
readonly FSTAB='/etc/fstab'
readonly SWAP_FSTAB_LINE='/swapfile none swap sw 0 0'
readonly APACHE_SITE_NAME='easydoc.kr'
readonly APACHE_SITES_AVAILABLE='/etc/apache2/sites-available'
readonly APACHE_MODULES=(ssl proxy proxy_http headers)

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
readonly REPO_ROOT
readonly VHOST_SRC="${REPO_ROOT}/ops/apache/${APACHE_SITE_NAME}.conf"
readonly VHOST_DST="${APACHE_SITES_AVAILABLE}/${APACHE_SITE_NAME}.conf"

DRY_RUN=0
APACHE_NEEDS_RELOAD=0
DOCKER_NEEDS_RESTART=0
WROTE_FILE=0
# configtest 실패 시 되돌릴 범위 — 이 실행이 실제로 바꾼 것만 담는다.
VHOST_BACKUP=''
VHOST_CREATED_NOW=0
SITE_ENABLED_NOW=0
SUMMARY=()

cleanup() {
  [ -n "${VHOST_BACKUP}" ] && rm -f "${VHOST_BACKUP}"
  return 0
}
trap cleanup EXIT

# configtest 가 실패했을 때 이 실행이 바꾼 Apache 설정만 원래대로 돌린다. 모듈 활성화는
# 되돌리지 않는다 — vhost 와 무관하게 안전하고, 이미 켜져 있었을 수도 있다.
rollback_apache() {
  if [ "${SITE_ENABLED_NOW}" -eq 1 ]; then
    a2dissite -q "${APACHE_SITE_NAME}.conf" || true
    echo "  되돌림: a2dissite ${APACHE_SITE_NAME}.conf" >&2
    SITE_ENABLED_NOW=0
  fi
  if [ -n "${VHOST_BACKUP}" ]; then
    cp -p "${VHOST_BACKUP}" "${VHOST_DST}"
    echo "  되돌림: ${VHOST_DST} 를 이전 내용으로 복원" >&2
  elif [ "${VHOST_CREATED_NOW}" -eq 1 ]; then
    rm -f "${VHOST_DST}"
    echo "  되돌림: ${VHOST_DST} 삭제(이 실행이 만든 파일)" >&2
    VHOST_CREATED_NOW=0
  fi
}

usage() {
  # 파일 머리의 주석 블록(shebang 다음부터 첫 코드 줄 앞까지)을 그대로 보여 준다.
  sed -e '1d' -e '/^[^#]/,$d' "${BASH_SOURCE[0]}" | sed -e 's/^#//' -e 's/^ //'
}

fail() {
  echo "오류: $1" >&2
  exit 1
}

note() {
  echo "  $1"
  if [ "${DRY_RUN}" -eq 1 ]; then
    # dry-run 요약은 "했다"가 아니라 "할 것"이다 — 한 줄만 보고 오해하지 않게 표시한다.
    SUMMARY+=("(하려는 일) $1")
  else
    SUMMARY+=("$1")
  fi
}

# 실제 적용 때만 명령을 실행한다. dry-run 에서는 실행할 명령을 그대로 보여 준다.
run() {
  if [ "${DRY_RUN}" -eq 1 ]; then
    echo "  [dry-run] $*"
    return 0
  fi
  "$@"
}

# 내용이 같으면 건드리지 않는다. 바뀌었거나 없으면 쓰고 WROTE_FILE=1 로 알린다.
write_file() {
  local path="$1" mode="$2" content
  content="$(cat)"
  WROTE_FILE=0

  if [ -f "${path}" ] && [ "${content}" = "$(cat "${path}")" ]; then
    return 0
  fi

  if [ "${DRY_RUN}" -eq 1 ]; then
    echo "  [dry-run] write ${path} (mode ${mode}, $(printf '%s\n' "${content}" | wc -l) 줄)"
    WROTE_FILE=1
    return 0
  fi

  install -D -m "${mode}" /dev/null "${path}"
  printf '%s\n' "${content}" > "${path}"
  WROTE_FILE=1
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --dry-run|-n) DRY_RUN=1 ;;
    --help|-h) usage; exit 0 ;;
    *) fail "모르는 인자: $1 (--dry-run, --help)" ;;
  esac
  shift
done

if [ "$(id -u)" -ne 0 ]; then
  dry_run_hint=''
  if [ "${DRY_RUN}" -eq 1 ]; then
    dry_run_hint=' --dry-run'
  fi
  fail "root 로 실행해야 합니다: sudo ${BASH_SOURCE[0]}${dry_run_hint}"
fi
[ -f "${VHOST_SRC}" ] || fail "vhost 파일이 없습니다: ${VHOST_SRC}"
command -v apt-get >/dev/null || fail "apt-get 이 필요합니다(Ubuntu 24.04 기준 스크립트)."

if [ "${DRY_RUN}" -eq 1 ]; then
  echo '=== dry-run: 아무것도 바꾸지 않습니다 ==='
fi

# --- 1. 운영 서버 표식 --------------------------------------------------------
# docker_startup.sh 가 이 파일을 보고, 모드가 production 이 아니면 기동을 거부한다
# (compose.production.yml 없이 `--build` 로 서비스 서버에서 빌드하는 사고를 막는다).
# 저장소 밖(/etc)에 둔다 — 체크아웃이나 파일 복사로 다른 호스트로 옮겨 가지 않아야 한다.
# 뒷 단계가 실패해도 보호가 남도록 가장 먼저 만든다.
echo '[1/9] 운영 서버 표식'
write_file "${PRODUCTION_MARKER}" 0644 <<EOF
# easy-doc 운영 서버 표식. ops/production/bootstrap-server.sh 가 만든다.
# docker_startup.sh 는 이 파일이 있으면 EASYDOC_DEPLOYMENT_MODE=production 만 허용한다.
EOF
if [ "${WROTE_FILE}" -eq 1 ]; then
  note "${PRODUCTION_MARKER} 를 만들었습니다 — 이 호스트에서는 production 모드만 기동됩니다."
else
  note "${PRODUCTION_MARKER} 가 이미 있습니다."
fi

# --- 2. Docker Engine + compose 플러그인 -------------------------------------
echo '[2/9] Docker Engine'
if command -v docker >/dev/null && docker compose version >/dev/null 2>&1; then
  note "Docker 와 compose 플러그인이 이미 있습니다($(docker --version | cut -d, -f1))."
else
  # shellcheck disable=SC1091  # 설치 대상 서버의 파일이라 정적 분석 대상이 아니다.
  . /etc/os-release
  codename="${UBUNTU_CODENAME:-${VERSION_CODENAME:-}}"
  [ -n "${codename}" ] || fail "/etc/os-release 에서 Ubuntu codename 을 찾지 못했습니다."

  export DEBIAN_FRONTEND=noninteractive
  run apt-get update
  run apt-get install -y --no-install-recommends ca-certificates curl

  if [ ! -s "${DOCKER_KEYRING}" ]; then
    run install -m 0755 -d /etc/apt/keyrings
    if [ "${DRY_RUN}" -eq 1 ]; then
      echo "  [dry-run] curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o ${DOCKER_KEYRING}"
    else
      curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o "${DOCKER_KEYRING}"
      chmod a+r "${DOCKER_KEYRING}"
    fi
    note "Docker apt 서명 키를 ${DOCKER_KEYRING} 에 설치했습니다."
  else
    note "Docker apt 서명 키가 이미 있습니다."
  fi

  write_file "${DOCKER_APT_LIST}" 0644 <<EOF
deb [arch=$(dpkg --print-architecture) signed-by=${DOCKER_KEYRING}] https://download.docker.com/linux/ubuntu ${codename} stable
EOF
  if [ "${WROTE_FILE}" -eq 1 ]; then
    note "Docker apt 저장소를 ${DOCKER_APT_LIST} 에 등록했습니다(${codename})."
    run apt-get update
  fi

  # 특정 패키지만 설치한다. upgrade 를 돌리지 않으므로 다른 서비스는 재시작되지 않는다.
  run apt-get install -y --no-install-recommends \
    docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
  note 'Docker Engine 과 compose 플러그인을 설치했습니다.'
fi

# --- 3. deploy 사용자를 docker 그룹에 ----------------------------------------
echo '[3/9] docker 그룹'
if ! id "${DEPLOY_USER}" >/dev/null 2>&1; then
  note "경고: ${DEPLOY_USER} 사용자가 없습니다 — docker 그룹 추가를 건너뜁니다."
elif ! getent group docker >/dev/null; then
  # 보통 docker-ce 설치가 그룹을 만든다. 없다면 설치가 끝나지 않은 상태다.
  note '경고: docker 그룹이 없습니다 — Docker 설치를 먼저 끝내고 다시 실행하세요.'
elif id -nG "${DEPLOY_USER}" | tr ' ' '\n' | grep -qx docker; then
  note "${DEPLOY_USER} 는 이미 docker 그룹입니다."
else
  run usermod -aG docker "${DEPLOY_USER}"
  note "${DEPLOY_USER} 를 docker 그룹에 추가했습니다 — 다시 로그인해야 적용됩니다."
fi

# --- 4. 부팅 시 활성화 --------------------------------------------------------
echo '[4/9] docker 부팅 활성화'
# 조건 없이 매번 실행한다. `enable --now` 는 멱등이며, is-enabled 만 보고 건너뛰면
# "부팅 활성화는 되어 있지만 지금 멈춰 있는" 상태를 그대로 지나친다.
run systemctl enable --now docker.service
note 'docker.service 를 부팅 시 활성화하고 기동했습니다(enable --now, 멱등).'

# --- 5. Docker 로그 회전 기본값 ----------------------------------------------
# 컨테이너별 설정은 compose.pilot.yml 의 x-pilot-logging(local, 20m x 5)이 이미 한다.
# 이 파일은 그 밖의 일회성 컨테이너까지 디스크를 먹지 않게 하는 안전망이다.
echo '[5/9] Docker 로그 회전 기본값'
if [ -e "${DOCKER_DAEMON_JSON}" ]; then
  note "${DOCKER_DAEMON_JSON} 이 이미 있어 건드리지 않았습니다 — log-driver/log-opts 를 직접 확인하세요."
else
  write_file "${DOCKER_DAEMON_JSON}" 0644 <<'EOF'
{
  "log-driver": "local",
  "log-opts": {
    "max-size": "20m",
    "max-file": "5"
  }
}
EOF
  if [ "${WROTE_FILE}" -eq 1 ]; then
    note "${DOCKER_DAEMON_JSON} 에 로그 회전 기본값(local, 20m x 5)을 설정했습니다."
    DOCKER_NEEDS_RESTART=1
  fi
fi

if [ "${DOCKER_NEEDS_RESTART}" -eq 1 ]; then
  running_containers=''
  if [ "${DRY_RUN}" -eq 0 ] && command -v docker >/dev/null; then
    running_containers="$(docker ps -q 2>/dev/null || true)"
  fi
  if [ -n "${running_containers}" ]; then
    note '컨테이너가 돌고 있어 docker 데몬을 재시작하지 않았습니다 — 다음 배포 전에 systemctl restart docker 를 직접 실행하세요.'
  else
    run systemctl restart docker.service
    note 'docker 데몬을 재시작해 로그 설정을 적용했습니다(컨테이너 없음).'
  fi
fi

# --- 6. swap ------------------------------------------------------------------
# 리사이즈 재부팅으로 swap 이 꺼진 상태를 되살린다. **파일을 새로 만들지는 않는다** —
# 8 GB 할당은 용량 판단이 필요한 일이라 운영자 몫이고, 이 스크립트는 이미 있는 파일을
# 켜서 부팅 뒤에도 유지되게 하는 것까지만 한다.
echo '[6/9] swap'
if [ ! -e "${SWAP_FILE}" ]; then
  note "${SWAP_FILE} 이 없습니다 — swap 단계를 건너뜁니다(이 스크립트는 swap 파일을 만들지 않습니다)."
else
  swap_active=0
  if swapon --show=NAME --noheadings 2>/dev/null | grep -qxF "${SWAP_FILE}"; then
    swap_active=1
    note "${SWAP_FILE} 이 이미 활성 상태입니다."
  fi

  if [ "${swap_active}" -eq 0 ]; then
    # 소유자·권한을 먼저 본다. swap 파일에는 프로세스 메모리가 그대로 들어가므로 root 전용이
    # 아니면 읽히는 것 자체가 유출이다. 틀렸으면 고치지 않고 알리고 건너뛴다 — 권한을 조용히
    # 바꾸는 것보다 운영자가 왜 틀렸는지 보는 편이 낫다.
    swap_owner="$(stat -c '%u:%g' "${SWAP_FILE}")"
    swap_mode="$(stat -c '%a' "${SWAP_FILE}")"
    if [ "${swap_owner}" != '0:0' ] || [ "${swap_mode}" != '600' ]; then
      note "경고: ${SWAP_FILE} 의 소유자·권한이 root:root / 600 이 아닙니다(현재 ${swap_owner} / ${swap_mode}) — 켜지 않았습니다. chown root:root ${SWAP_FILE} && chmod 600 ${SWAP_FILE} 뒤 다시 실행하세요."
    elif [ "${DRY_RUN}" -eq 1 ]; then
      echo "  [dry-run] swapon ${SWAP_FILE}  (swap 서명이 없다는 응답이면 mkswap ${SWAP_FILE} 뒤 재시도)"
      note "${SWAP_FILE} 을 켰습니다."
      swap_active=1
    else
      # mkswap 은 **비활성임을 확인한 뒤에만** 돈다. 커널이 쓰고 있는 파일에 서명을 다시
      # 쓰면 쓰고 있는 영역을 덮어쓴다. 그래서 위 활성 분기가 이 블록 밖에 있다.
      swapon_err=''
      if swapon_err="$(swapon "${SWAP_FILE}" 2>&1)"; then
        note "${SWAP_FILE} 을 켰습니다."
        swap_active=1
      else
        case "${swapon_err}" in
          *[Ii]nvalid\ argument*|*read\ swap\ header\ failed*|*[Nn]ot\ a\ valid\ swap*|*[Ii]nvalid\ swap*)
            # swap 은 이 서버의 완충이지 전제가 아니다 — 실패해도 Apache 단계까지는 가야
            # 한다. 그래서 두 명령 모두 실패를 삼키고 경고로 남긴다(set -e 로 중단 금지).
            if mkswap "${SWAP_FILE}" >/dev/null 2>&1 && swapon "${SWAP_FILE}" >/dev/null 2>&1; then
              note "${SWAP_FILE} 에 swap 서명이 없어 mkswap 뒤 켰습니다."
              swap_active=1
            else
              note "경고: ${SWAP_FILE} 에 mkswap/swapon 이 실패했습니다 — swap 없이 계속합니다. 직접 'mkswap ${SWAP_FILE} && swapon ${SWAP_FILE}' 를 실행해 원인을 보세요."
            fi
            ;;
          *)
            note "경고: swapon 이 실패했습니다 — ${swapon_err}. swap 없이 계속합니다."
            ;;
        esac
      fi
    fi
  fi

  if [ "${swap_active}" -eq 1 ]; then
    # 부팅 뒤에도 유지되게 fstab 항목을 확인한다. 첫 필드가 정확히 ${SWAP_FILE} 인
    # 주석 아닌 줄이 하나라도 있으면 손대지 않는다(옵션은 운영자 선택일 수 있다).
    if awk -v f="${SWAP_FILE}" '!/^[[:space:]]*#/ && $1 == f { found = 1 } END { exit !found }' "${FSTAB}"; then
      note "${FSTAB} 에 ${SWAP_FILE} 항목이 이미 있습니다."
    elif [ "${DRY_RUN}" -eq 1 ]; then
      echo "  [dry-run] append to ${FSTAB}: ${SWAP_FSTAB_LINE}"
      note "${FSTAB} 에 swap 항목을 추가했습니다."
    else
      # 마지막 줄이 개행으로 끝나지 않은 fstab 에 그냥 덧붙이면 줄이 붙어 버린다.
      if [ -s "${FSTAB}" ] && [ "$(tail -c 1 "${FSTAB}" | wc -l)" -eq 0 ]; then
        printf '\n' >> "${FSTAB}"
      fi
      printf '%s\n' "${SWAP_FSTAB_LINE}" >> "${FSTAB}"
      note "${FSTAB} 에 swap 항목을 추가했습니다 — 재부팅 뒤에도 켜집니다."
    fi
  fi
fi

# --- 7. Apache 모듈 -----------------------------------------------------------
echo '[7/9] Apache 모듈'
command -v a2enmod >/dev/null || fail 'a2enmod 이 없습니다 — Ubuntu 의 apache2 패키지가 필요합니다.'
for mod in "${APACHE_MODULES[@]}"; do
  if [ -e "/etc/apache2/mods-enabled/${mod}.load" ]; then
    note "mod_${mod} 는 이미 켜져 있습니다."
  else
    run a2enmod -q "${mod}"
    note "mod_${mod} 를 켰습니다."
    APACHE_NEEDS_RELOAD=1
  fi
done

# --- 8. vhost 설치와 활성화 ---------------------------------------------------
echo '[8/9] easydoc.kr vhost'
# 9단계의 configtest 가 실패하면 **이 실행이 바꾼 것만** 되돌린다. 그래서 덮어쓰기 전에
# 이전 내용을 따로 보관하고, 새로 만든 경우·a2ensite 를 켠 경우를 각각 기억한다.
if [ "${DRY_RUN}" -eq 0 ] && [ -f "${VHOST_DST}" ]; then
  VHOST_BACKUP="$(mktemp)"
  cp -p "${VHOST_DST}" "${VHOST_BACKUP}"
fi
write_file "${VHOST_DST}" 0644 < "${VHOST_SRC}"
if [ "${WROTE_FILE}" -eq 1 ]; then
  # dry-run 에서는 아무것도 만들지 않았으므로 되돌릴 대상으로 표시하지 않는다
  # (dry-run 은 백업도 뜨지 않아 VHOST_BACKUP 이 비어 있다).
  if [ "${DRY_RUN}" -eq 0 ] && [ -z "${VHOST_BACKUP}" ]; then
    VHOST_CREATED_NOW=1
  fi
  note "${VHOST_DST} 를 저장소 내용으로 설치했습니다."
  APACHE_NEEDS_RELOAD=1
else
  # 바꾸지 않았으면 되돌릴 것도 없다.
  if [ -n "${VHOST_BACKUP}" ]; then
    rm -f "${VHOST_BACKUP}"
    VHOST_BACKUP=''
  fi
  note "${VHOST_DST} 가 저장소와 같습니다."
fi

# 인증서 경로는 vhost 파일에서 읽는다 — 스크립트와 설정이 어긋나지 않게 한다.
missing_certs=()
while read -r cert; do
  [ -n "${cert}" ] || continue
  [ -s "${cert}" ] || missing_certs+=("${cert}")
done < <(awk '/^[[:space:]]*SSLCertificate(File|KeyFile)[[:space:]]/ { print $2 }' "${VHOST_SRC}" | sort -u)

if [ "${#missing_certs[@]}" -gt 0 ]; then
  echo '  인증서가 없어 사이트를 켜지 않았습니다. 다음 파일을 운영자가 복사해야 합니다:' >&2
  for cert in "${missing_certs[@]}"; do
    echo "    - ${cert}" >&2
  done
  note '인증서 누락으로 a2ensite 를 건너뛰었습니다(위 목록 참고).'
  if [ -e "/etc/apache2/sites-enabled/${APACHE_SITE_NAME}.conf" ]; then
    note "경고: 사이트가 이미 켜져 있는데 인증서가 없습니다 — apache2 reload 가 실패합니다. 인증서를 먼저 복사하세요."
  fi
elif [ -e "/etc/apache2/sites-enabled/${APACHE_SITE_NAME}.conf" ]; then
  note "사이트 ${APACHE_SITE_NAME} 는 이미 켜져 있습니다."
else
  run a2ensite -q "${APACHE_SITE_NAME}.conf"
  if [ "${DRY_RUN}" -eq 0 ]; then
    SITE_ENABLED_NOW=1
  fi
  note "사이트 ${APACHE_SITE_NAME} 를 켰습니다."
  APACHE_NEEDS_RELOAD=1
fi

# --- 9. configtest 뒤에만 reload ---------------------------------------------
echo '[9/9] configtest 와 reload'
if [ "${DRY_RUN}" -eq 1 ]; then
  echo '  [dry-run] apache2ctl configtest'
  echo '  [dry-run] systemctl reload apache2  (변경이 있을 때만)'
elif ! apache2ctl configtest; then
  echo '  configtest 가 실패했습니다 — reload 하지 않고 이 실행이 바꾼 것을 되돌립니다.' >&2
  rollback_apache
  echo '  되돌린 뒤 configtest 를 다시 실행합니다:' >&2
  if apache2ctl configtest; then
    echo '  서버 설정은 다시 정상입니다(이 실행 전 상태).' >&2
  else
    echo '  경고: 되돌린 뒤에도 configtest 가 실패합니다 — 이 실행 전부터 깨져 있던 설정입니다.' >&2
  fi
  fail 'apache2ctl configtest 가 실패했습니다. vhost 를 고치고 다시 실행하세요.'
elif [ "${APACHE_NEEDS_RELOAD}" -eq 1 ]; then
  # reload = graceful. chaebee.net 의 기존 연결을 끊지 않으며 restart 가 아니다.
  systemctl reload apache2
  note 'apache2 를 reload(graceful) 했습니다.'
else
  note 'Apache 설정에 변경이 없어 reload 하지 않았습니다.'
fi

# --- 요약 ---------------------------------------------------------------------
echo
if [ "${DRY_RUN}" -eq 1 ]; then
  echo '=== 요약 (dry-run — 아래 항목을 실제로는 하지 않았습니다) ==='
else
  echo '=== 요약 ==='
fi
for line in "${SUMMARY[@]}"; do
  echo "  - ${line}"
done
cat <<'EOF'

=== 다음 단계 (docs/production-runbook.md) ===
  1. deploy 로 다시 로그인해 `docker ps` 가 sudo 없이 되는지 확인
  2. 운영 .env 를 ssh 로 복사(mode 600). 저장소에 커밋하지 않는다
  3. 빌드 호스트에서 ops/production/ship-images.sh 로 이미지 적재
  4. 옛 호스트의 pg_dump 를 첫 backend-api 기동 **전에** 복원
  5. compose.yml + compose.pilot.yml + compose.production.yml 로 기동
  6. 확인 뒤 easydoc.kr / www A 레코드를 이 서버로 전환
EOF
