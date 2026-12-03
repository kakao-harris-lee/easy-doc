#!/usr/bin/env bash
# chaebee.net 운영 서버의 1회성 root 준비 작업.
#
#   sudo ops/production/bootstrap-server.sh --dry-run   # 무엇을 할지만 출력
#   sudo ops/production/bootstrap-server.sh             # 실제 적용
#
# 하는 일
#   1. Docker 공식 apt 저장소에서 Docker Engine + compose 플러그인 설치
#   2. deploy 사용자를 docker 그룹에 추가
#   3. docker 서비스를 부팅 시 활성화
#   4. /etc/docker/daemon.json 이 없을 때만 로그 회전 기본값 설정
#   5. vhost가 요구하는 Apache 모듈 활성화(ssl, proxy, proxy_http, headers)
#   6. ops/apache/easydoc.kr.conf 를 sites-available 로 설치하고, 인증서 두 개가
#      실제로 있을 때만 a2ensite 로 켠다
#   7. apache2ctl configtest 통과 뒤에만 apache2 를 **reload**(graceful)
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
SUMMARY=()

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
  SUMMARY+=("$1")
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

# --- 1. Docker Engine + compose 플러그인 -------------------------------------
echo '[1/7] Docker Engine'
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

# --- 2. deploy 사용자를 docker 그룹에 ----------------------------------------
echo '[2/7] docker 그룹'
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

# --- 3. 부팅 시 활성화 --------------------------------------------------------
echo '[3/7] docker 부팅 활성화'
if systemctl is-enabled docker.service >/dev/null 2>&1; then
  note 'docker.service 가 이미 부팅 시 활성화되어 있습니다.'
else
  run systemctl enable --now docker.service
  note 'docker.service 를 부팅 시 활성화했습니다.'
fi

# --- 4. Docker 로그 회전 기본값 ----------------------------------------------
# 컨테이너별 설정은 compose.pilot.yml 의 x-pilot-logging(local, 20m x 5)이 이미 한다.
# 이 파일은 그 밖의 일회성 컨테이너까지 디스크를 먹지 않게 하는 안전망이다.
echo '[4/7] Docker 로그 회전 기본값'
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

# --- 5. Apache 모듈 -----------------------------------------------------------
echo '[5/7] Apache 모듈'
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

# --- 6. vhost 설치와 활성화 ---------------------------------------------------
echo '[6/7] easydoc.kr vhost'
write_file "${VHOST_DST}" 0644 < "${VHOST_SRC}"
if [ "${WROTE_FILE}" -eq 1 ]; then
  note "${VHOST_DST} 를 저장소 내용으로 설치했습니다."
  APACHE_NEEDS_RELOAD=1
else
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
  note "사이트 ${APACHE_SITE_NAME} 를 켰습니다."
  APACHE_NEEDS_RELOAD=1
fi

# --- 7. configtest 뒤에만 reload ---------------------------------------------
echo '[7/7] configtest 와 reload'
if [ "${DRY_RUN}" -eq 1 ]; then
  echo '  [dry-run] apache2ctl configtest'
  echo '  [dry-run] systemctl reload apache2  (변경이 있을 때만)'
elif ! apache2ctl configtest; then
  fail 'apache2ctl configtest 가 실패했습니다. reload 하지 않았습니다 — 위 오류를 고치고 다시 실행하세요.'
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
