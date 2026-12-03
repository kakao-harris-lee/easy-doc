# easydoc.kr 운영 서버 실행서 (chaebee.net)

`deploy@chaebee.net:~/project/easy-doc`를 운영 배포 디렉터리로, 그 서버를 https://easydoc.kr 의
서비스 서버로 쓴다. 지금 서비스는 다른 호스트(WSL 박스)에서
`compose.yml` + `compose.pilot.yml`로 돌고 호스트 nginx가 `127.0.0.1:3100`으로 프록시한다.
이 문서는 그 스택을 chaebee.net으로 옮기는 절차다. 파일럿 운영 절차 일반(키 회전, 백업 확인,
크레딧 조정, 접속기록 점검 등)은 [`docs/pilot-runbook.md`](pilot-runbook.md)를 그대로 쓴다 —
compose 명령에 `-f compose.production.yml`을 한 개 더 붙이는 것만 다르다.

## 서버 사실과 함께 도는 서비스

| 항목 | 값 |
| --- | --- |
| OS·사양 | Ubuntu 24.04 x86_64, 4 vCPU, **RAM 3,915 MB**(아래 서비스가 돌고 있는 상태의 여유 약 2.7 GB), 디스크 여유 30 GB |
| swap | `/swapfile` 8 GB가 **있지만 리사이즈 재부팅 뒤 꺼져 있고** `/etc/fstab`에도 없다 — `bootstrap-server.sh`가 켜고 fstab에 넣는다(§10) |
| 공개 IP | 115.68.192.50 |
| 저장소 | `~/project/easy-doc` (GitHub SSH 인증 동작) |
| Docker | **없음** — `ops/production/bootstrap-server.sh`가 설치한다 |
| nginx·certbot | 없음. TLS 앞단은 기존 Apache다 |

이 서버에는 다른 서비스가 이미 돌고 있고 **계속 돌아야 한다.**

| 서비스 | 포트 | 메모 |
| --- | --- | --- |
| Apache 2.4 | 80, 443 | vhost `chaebee-net.conf`, `chaebeenet-ssl.conf`. `proxy`·`proxy_http`·`ssl`·`rewrite`·`headers` 모듈이 이미 켜져 있다 |
| Tomcat | 8080, 8005, 8009 | **호스트 8080은 이미 쓰인다** |
| Next.js | 3000 | |
| MariaDB | 127.0.0.1:3306 | |

easy-doc이 쓰는 호스트 포트는 `127.0.0.1:3100`(프런트)과 `127.0.0.1:8100`(API) 둘뿐이고 둘 다
비어 있다. `compose.yml`의 `127.0.0.1:8080:80`은 `compose.pilot.yml`이 `!override`로 3100으로
바꾸므로 Tomcat과 부딪히지 않는다. PostgreSQL은 파일럿 오버레이가 호스트 포트를 닫아 Docker
네트워크 안에서만 접근한다(5432도 비어 있지만 열지 않는다).

```text
browser -> Apache :443 (ops/apache/easydoc.kr.conf) -> 127.0.0.1:3100
             -> frontend/nginx -> backend-api -> PostgreSQL
                                     |
                                     +-> lease queue -> backend-worker
```

## 1. 1회성 준비 (root)

`deploy`는 sudo 그룹이지만 sudo가 비밀번호를 묻는다. 그래서 root 단계는 **운영자가 직접
실행하는 스크립트 하나**다. 에이전트가 대신 실행하지 않는다.

```bash
cd ~/project/easy-doc
git fetch origin && git checkout <배포할 커밋>

sudo ops/production/bootstrap-server.sh --dry-run   # 무엇을 할지 먼저 읽는다
sudo ops/production/bootstrap-server.sh
```

하는 일: Docker Engine + compose 플러그인 설치(Docker 공식 apt 저장소), `deploy`를 `docker`
그룹에 추가, docker 부팅 활성화, `/etc/docker/daemon.json`이 **없을 때만** 로그 회전 기본값
설정, **`/swapfile`을 켜고 `/etc/fstab`에 넣기**(§9·§10), Apache 모듈 활성화,
`ops/apache/easydoc.kr.conf`를 `sites-available`로 설치, 인증서가 있으면 `a2ensite`,
`apache2ctl configtest` 통과 뒤 `systemctl reload apache2`(graceful).
여러 번 실행해도 안전하다. 다른 서비스는 start/stop/restart하지 않으며 `apt-get upgrade`도
돌리지 않는다. Apache 모듈 네 개는 이미 켜져 있어 "이미 켜져 있습니다"로 지나갈 것이다.

**인증서를 먼저 복사해야 사이트가 켜진다.** 옛 호스트의 GoGetSSL 인증서를 같은 경로에 둔다.

```bash
# 옛 호스트에서 (root 권한 필요)
sudo install -m 600 /etc/gogetssl/easydoc.kr_2026082445173.key.pem /tmp/easydoc.key.pem
sudo install -m 644 /etc/gogetssl/easydoc.kr_2026082445173.all.crt.pem /tmp/easydoc.crt.pem
sudo chown "$USER" /tmp/easydoc.key.pem /tmp/easydoc.crt.pem
scp /tmp/easydoc.key.pem /tmp/easydoc.crt.pem deploy@chaebee.net:/tmp/
shred -u /tmp/easydoc.key.pem /tmp/easydoc.crt.pem

# 새 서버에서
sudo install -D -m 644 -o root -g root /tmp/easydoc.crt.pem \
  /etc/gogetssl/easydoc.kr_2026082445173.all.crt.pem
sudo install -D -m 600 -o root -g root /tmp/easydoc.key.pem \
  /etc/gogetssl/easydoc.kr_2026082445173.key.pem
shred -u /tmp/easydoc.key.pem /tmp/easydoc.crt.pem
```

인증서를 놓은 뒤 `sudo ops/production/bootstrap-server.sh`를 한 번 더 실행하면 그때
`a2ensite` + reload까지 끝난다. `docker` 그룹은 다시 로그인해야 적용된다 — 로그아웃 후
`docker ps`가 sudo 없이 되는지 확인한다.

## 2. 비밀값 (`.env`)

`.env`는 **저장소에 커밋하지 않는다.** 옛 호스트의 `.env`를 ssh로 복사하고 모드 600으로 둔다.

```bash
# 옛 호스트에서
scp ~/project/easy-doc/.env deploy@chaebee.net:~/project/easy-doc/.env
# 새 서버에서
chmod 600 ~/project/easy-doc/.env
```

복사한 뒤 새 서버에서 바꿀 줄은 다음과 같다. 그 밖의 값(도메인, OAuth redirect URI, SENS,
Toss, SMTP, 암호화 키)은 도메인이 같으므로 그대로 쓴다 — **OAuth 공급자 콘솔도 바꿀 것이
없다.**

```dotenv
EASYDOC_DEPLOYMENT_MODE=production
BACKEND_IMAGE=easy-doc-backend:<적재한 태그>
FRONTEND_IMAGE=easy-doc-frontend:<적재한 태그>
```

`compose.production.yml`은 `BACKEND_IMAGE`·`FRONTEND_IMAGE`를 `:?`로 필수화한다. 두 줄이
없으면 기동이 아니라 `docker compose config` 단계에서 멈춘다 — 옛 `:local` 이미지가 조용히
뜨는 사고를 막기 위한 장치다.

메모리 상한과 PostgreSQL 설정은 `.env`에 적지 않으면 `compose.production.yml`의 기본값을
쓴다(값과 뜻은 `.env.example`의 「운영 서버 메모리 상한」, 계산은 §9 참고).

백업 컨테이너는 `${POSTGRES_BACKUP_UID:-1000}`로 돈다. `id -u deploy`가 1000이 아니면
`.env`에 `POSTGRES_BACKUP_UID`·`POSTGRES_BACKUP_GID`를 적는다.

```bash
id -u deploy; id -g deploy
install -d -m 700 ~/project/easy-doc/backups/postgres
```

## 3. 이미지 빌드와 적재

**운영 서버에서는 이미지를 만들지 않는다.** Gradle 이미지 빌드를 서비스와 같은 호스트에서
돌리지 않는다 — 빌드 JVM이 위 §9의 여유를 그대로 먹고 Tomcat·MariaDB까지 끌어내린다.
빌드 호스트에서 만들어 `docker save | gzip | ssh docker load`로 보낸다.

```bash
# 빌드 호스트에서 — 평소의 compose 빌드를 쓰고 태그만 환경변수로 정한다
TAG="$(date +%Y%m%d)-$(git rev-parse --short HEAD)"
export BACKEND_IMAGE="easy-doc-backend:${TAG}"
export FRONTEND_IMAGE="easy-doc-frontend:${TAG}"
docker compose -f compose.yml build backend-api frontend
# 백업 이미지는 ops/postgres-backup.* 가 바뀌었을 때만 다시 만든다(태그는 :local 고정)
docker compose -f compose.yml -f compose.pilot.yml build postgres-backup

ops/production/ship-images.sh --dry-run
ops/production/ship-images.sh
```

프런트 번들에는 Vite 빌드 인자가 박힌다(`VITE_EASYDOC_EXTRA_EASY_ENABLED` 등). compose가 그
값을 **빌드 호스트의 `.env`**에서 읽으므로, 빌드 호스트의 기능 플래그가 운영 `.env`와 같아야
한다. 다르면 화면의 선택지가 서버 설정과 어긋난 이미지가 나간다.

`ship-images.sh`는 로컬에 세 이미지가 다 있는지 먼저 확인하고, 하나씩 전송한 뒤 원격의
image ID가 로컬과 같은지 대조한다. 원격에 같은 ID가 이미 있으면 건너뛴다(`--force`로 강제).
`pgvector/pgvector:pg16`은 Docker Hub에서 서버가 직접 받는다. 적재 용량은 백엔드 약 420 MB,
백업 이미지 약 590 MB, 프런트 약 60 MB(압축 전)로 첫 전송이 가장 오래 걸린다.

프런트 태그는 배포마다 달라진다 — 프리렌더한 `landing.html`·`robots.txt`·`sitemap.xml`과
Vite 설정이 이미지에 박히기 때문이다. 그래서 `FRONTEND_IMAGE`에는 기본값이 없다.

## 4. 데이터 이관 — **첫 `backend-api` 기동 전에** 복원한다

`backend-api`는 기동하면서 Flyway로 스키마를 적용하고 `baseline-on-migrate`가 꺼져 있다.
빈 DB로 API를 먼저 띄우면 Flyway가 처음부터 전부 적용해 버리고, 그 위에 덤프를 복원할 수
없다. **순서를 반드시 지킨다.**

### 4.1 옛 호스트에서 쓰기를 멈추고 덤프

```bash
# 옛 호스트
cd ~/project/easy-doc
docker compose -f compose.yml -f compose.pilot.yml stop \
  backend-api backend-worker frontend postgres-backup
docker compose -f compose.yml -f compose.pilot.yml ps
docker compose -f compose.yml -f compose.pilot.yml exec -T postgres sh -ec \
  'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' > /tmp/easydoc-cutover.dump
sha256sum /tmp/easydoc-cutover.dump | tee /tmp/easydoc-cutover.sha256
```

`postgres`는 켜 둔 상태로 덤프한다. 이 순간부터 서비스는 멈춘 상태다(옛 호스트 nginx가 502).

대조용 건수를 같은 시점에 적어 둔다.

```bash
docker compose -f compose.yml -f compose.pilot.yml exec -T postgres sh -ec \
  'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -c "
     select 1, count(*) from flyway_schema_history
     union all select 2, count(*) from users
     union all select 3, count(*) from workspaces
     union all select 4, count(*) from documents
     union all select 5, count(*) from conversions
     union all select 6, count(*) from subscription_payments
     union all select 7, count(*) from credit_transactions
     union all select 8, count(*) from personal_data_access_logs
     order by 1"'
```

### 4.2 새 서버로 복사

```bash
scp /tmp/easydoc-cutover.dump /tmp/easydoc-cutover.sha256 deploy@chaebee.net:/tmp/
# 새 서버
cd /tmp && sha256sum --check easydoc-cutover.sha256
```

덤프에는 개인정보가 들어 있다. 복원이 끝나면 양쪽의 `/tmp` 사본을 지운다
(`shred -u /tmp/easydoc-cutover.dump`).

### 4.3 PostgreSQL만 띄우고 복원

```bash
# 새 서버
cd ~/project/easy-doc
COMPOSE="-f compose.yml -f compose.pilot.yml -f compose.production.yml"
docker compose $COMPOSE config --quiet
docker compose $COMPOSE up -d postgres

# 비어 있는지 확인 — 0이어야 한다
docker compose $COMPOSE exec -T postgres sh -ec \
  'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -c "select count(*) from pg_tables where schemaname = current_schema()"'

docker compose $COMPOSE exec -T postgres sh -ec \
  'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --no-privileges' \
  < /tmp/easydoc-cutover.dump
```

### 4.4 복원 검증

`flyway_schema_history` 건수와 위 §4.1의 건수가 **같아야** 한다.

```bash
docker compose $COMPOSE exec -T postgres sh -ec \
  'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -c "
     select 1, count(*) from flyway_schema_history
     union all select 2, count(*) from users
     union all select 3, count(*) from workspaces
     union all select 4, count(*) from documents
     union all select 5, count(*) from conversions
     union all select 6, count(*) from subscription_payments
     union all select 7, count(*) from credit_transactions
     union all select 8, count(*) from personal_data_access_logs
     order by 1"'
docker compose $COMPOSE exec -T postgres sh -ec \
  'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -c "select version from flyway_schema_history order by installed_rank desc limit 1"'
```

마지막 값은 옛 호스트와 같아야 한다(이 저장소의 최신 마이그레이션은 V51이다). `version`은
문자열 컬럼이라 `max(version)`은 "9"를 51보다 크게 본다 — 위처럼 `installed_rank`로 정렬한다. 적재한 이미지가
더 새 마이그레이션을 담고 있으면 다음 단계에서 `backend-api`가 그 차이만 적용한다 — 정상이다.
건수가 다르거나 복원이 오류로 끝나면 **여기서 멈춘다.** DNS는 아직 옛 호스트를 가리키고 있어
`docker compose $COMPOSE down -v`로 볼륨을 지우고 처음부터 다시 할 수 있다.

## 5. 첫 기동

아래 `$COMPOSE`는 §4.3에서 정의한 세 파일 묶음이다(새 셸에서는 다시 정의한다).

```bash
cd ~/project/easy-doc
COMPOSE="-f compose.yml -f compose.pilot.yml -f compose.production.yml"
docker compose $COMPOSE up -d --wait
docker compose $COMPOSE ps
curl --fail --silent http://127.0.0.1:8100/health
curl --fail --silent -I http://127.0.0.1:3100/
```

`EASYDOC_DEPLOYMENT_MODE=production`이면 `./docker_startup.sh`도 같은 세 파일을 쓰고
`--build`를 붙이지 않는다. `--build`가 필요한 상황이 생기면 그건 이미지를 적재하지 않은
것이다 — 서버에서 빌드하지 않고 §3으로 돌아간다.

DNS 전환 전에 공개 Host로 미리 확인한다(응답하는 서버는 새 서버다).

```bash
curl --fail --silent --resolve 'easydoc.kr:443:115.68.192.50' https://easydoc.kr/api/health
curl -s -o /dev/null -w '%{http_code}\n' --resolve 'www.easydoc.kr:443:115.68.192.50' \
  https://www.easydoc.kr/        # 301
```

## 6. DNS 전환

`easydoc.kr`과 `www.easydoc.kr`의 A 레코드를 **115.68.192.50**으로 바꾼다.

- 전환 몇 시간 전에 TTL을 낮춰 두면 되돌리기가 빠르다. 현재 TTL과 DNS 공급자는 이 문서에서
  **확인하지 않았다** — 운영자가 콘솔에서 확인한다.
- AAAA 레코드가 옛 호스트를 가리키고 있으면 함께 지우거나 바꾼다. 존재 여부 **미확인**.
- 인증서는 같은 파일을 쓰므로 재발급이 없다. 만료일은 이 문서에서 **미확인** — 콘솔이나
  `openssl x509 -enddate -noout -in <crt>`로 확인한다.

전파를 확인한다.

```bash
dig +short easydoc.kr A; dig +short www.easydoc.kr A
```

## 7. 전환 뒤 확인

| 항목 | 확인 방법 | 기대 |
| --- | --- | --- |
| health | `curl -s https://easydoc.kr/api/health` | `database`·`queue` 모두 true |
| 공개 화면 | `curl -s https://easydoc.kr/ \| grep -c '<h1'` | 1 이상 |
| www 301 | `curl -sI https://www.easydoc.kr/` | 301 + `Location: https://easydoc.kr/` |
| :80 301 | `curl -sI http://easydoc.kr/` | 301 + https apex |
| chaebee 공존 | chaebee.net 의 기존 화면 | 전과 같다 |
| OAuth 로그인 | 구글·카카오·네이버로 실제 로그인 | 끝까지 성공. `403 Invalid CORS request`가 보이면 `.env`의 공개 URL을 본다 |
| Toss 카드 등록 콜백 | 외부에서 `https://easydoc.kr/api/payments/toss/billing/callback`이 도달하는지(운영자 1회 등록) | 도달. `state`·`authKey`가 로그에 남지 않는 것도 함께 확인 |
| SMS(SENS) | 휴대폰 인증 1건 실발송 | 수신 |
| 메일(SMTP) | 변환 완료 알림 또는 이메일 인증 1건 | 수신 |
| 백업 | `docker compose $COMPOSE ps postgres-backup` 과 `ls -l backups/postgres/` | healthy, `latest.dump` 생성 |
| 로그 | `docker compose $COMPOSE logs --tail=50 backend-api backend-worker` | 기동 완료, ERROR 없음 |

새 서버의 **공개 IP가 바뀌었다**는 사실이 외부 연동에 영향을 주는지는 이 문서에서
**확인하지 않았다.** 최소한 아래 셋은 전환 직후에 실제로 한 번씩 돌려 본다 — Toss·SENS·SMTP
어느 쪽이든 발신 IP 기반 제한이 걸려 있으면 여기서 드러난다.

## 8. 롤백

DNS를 되돌리는 것이 롤백이다. **확인이 끝날 때까지 옛 호스트 스택은 멈춘 상태로 그대로
둔다**(`down`이 아니라 `stop`이었으므로 컨테이너와 볼륨이 남아 있다).

1. A 레코드를 옛 호스트 IP로 되돌린다.
2. 옛 호스트에서 `docker compose -f compose.yml -f compose.pilot.yml up -d --wait`.
3. 새 서버는 `docker compose $COMPOSE stop`으로 멈춘다(볼륨은 남긴다).

전환 뒤 새 서버에 들어온 쓰기는 옛 호스트에 없다. 롤백이 늦어질수록 그 간격이 커지므로
§7 확인은 전환 직후에 한 번에 끝낸다. 확인이 끝나고 며칠 운영한 뒤에야 옛 호스트 스택을
정리한다(그때도 백업을 먼저 내린다).

## 9. 메모리 관찰 항목

RAM 3,915 MB에 Apache·Tomcat·Next.js·MariaDB가 이미 상주하는 서버다(그 상태의 여유가 약
2.7 GB). 기본 상한의 합은 그 여유 **안에** 들어간다.

| 컨테이너 | `mem_limit` | JVM 힙 |
| --- | --- | --- |
| backend-api | 768 MB | `-Xms128m -Xmx512m` |
| backend-worker | 640 MB | `-Xms128m -Xmx384m` |
| postgres | 512 MB | — (`shared_buffers=128MB`) |
| frontend | 64 MB | — |
| postgres-backup | 256 MB | — |
| **합** | **2,240 MB** | |

여유 약 2,700 MB − 상한 합 2,240 MB ≈ **460 MB**가 남는다(위 수치는 모두 `free -m`과 같은
1,024 기준 단위다 — `mem_limit: 768m`도 compose가 768 MiB로 읽는다). 상한은 "여기까지만
쓴다"는 뜻이고 예약이 아니므로 실제 사용량은 이보다 작다(JVM 두 개의 RSS는 힙 + metaspace +
스레드 스택 + 직접 버퍼 합이라 각각 상한의 70~90% 선을 쓴다고 보면 된다). 그래도 460 MB는
Tomcat이나 Next.js가 평소보다 커지는 것까지 흡수할 만큼 넉넉하지는 않다 — 첫 기동 뒤 아래
수치를 실제로 한 번 보고 판단한다.

```bash
free -m
swapon --show
docker stats --no-stream
ps -eo pid,rss,args --sort=-rss | head
```

- **swap이 켜져 있는지 먼저 본다.** 리사이즈 재부팅 뒤 `/swapfile`(8 GB)은 남아 있지만
  활성 상태가 아니었고 `/etc/fstab`에도 없었다. `bootstrap-server.sh`가 그 둘을 모두
  처리한다(§10). `swapon --show`가 비어 있으면 상한 합이 여유를 넘는 순간 OOM killer로
  바로 간다.
- `free -m`의 **available이 500 MB 미만**으로 내려가면 상한을 줄인다. 먼저 줄일 곳은
  `EASYDOC_WORKER_JAVA_TOOL_OPTIONS`(변환 동시성이 낮으면 `-Xmx256m`까지), 다음이
  `EASYDOC_API_JAVA_TOOL_OPTIONS`(`-Xmx384m`). 함께 `mem_limit`도 같은 비율로 줄인다.
- JVM 플래그를 직접 적을 때 `-XX:+ExitOnOutOfMemoryError`를 빼지 않는다. 빼면 힙이 고갈된
  JVM이 죽지 않고 매달려 `restart: unless-stopped`가 복구하지 못한다.
- 지금 상한에서 JVM은 컨테이너를 server class로 보지 않아 **SerialGC**를 고른다. `mem_limit`을
  1792m 이상으로 올리면 같은 힙 설정에서도 G1으로 바뀌고 GC 스레드가 늘어 Tomcat과 코어를
  더 다툰다 — 올릴 이유가 있을 때만 올린다.
- 컨테이너가 조용히 사라지면 `dmesg -T | grep -i oom`과
  `docker inspect <컨테이너> --format '{{.State.OOMKilled}}'`를 먼저 본다.
- `compose.production.yml`은 파일럿의 `oom_score_adj: -500`을 0으로 되돌린다. 우리 JVM을
  보호하면 커널이 대신 Tomcat이나 Next.js를 고른다 — 이 서버에서는 그쪽이 더 큰 사고다.
- 메모리 상한(`mem_limit`)과 `oom_score_adj`는 `HostConfig` 값이라 **컨테이너를 다시 만들
  때만** 반영된다. 값을 바꾼 뒤에는 `up -d`로 재생성한다. 확인:
  `docker inspect easy-doc-backend-api-1 --format '{{.HostConfig.Memory}} {{.HostConfig.OomScoreAdj}}'`.
- 이 서버에는 earlyoom이 없다(옛 WSL 호스트에만 있다). 설치하지 않았다 — 설치하면 다른
  서비스까지 대상이 되므로 운영자 판단이 필요하다.

## 10. 재부팅 뒤 동작

재부팅 뒤 사람이 손대지 않아도 돌아오는지가 이 서버에서 세 가지로 갈린다.

| 대상 | 복구 방법 | 어디에 있는 설정인가 |
| --- | --- | --- |
| easy-doc 컨테이너 | `docker.service`가 부팅 시 켜지고(`bootstrap-server.sh` 3단계), 컨테이너는 `restart: unless-stopped`(compose.pilot.yml)로 다시 뜬다 | 이 저장소 + bootstrap |
| swap | `/etc/fstab`의 `/swapfile none swap sw 0 0`(`bootstrap-server.sh` 5단계) | 서버 `/etc/fstab` |
| Tomcat · Next.js | **systemd 유닛이 아니다.** deploy 사용자의 crontab이 `@reboot`과 5분마다 `~/bin/ensure-services.sh`를 실행해 띄운다 | **저장소 밖의 서버 설정** |

- easy-doc 쪽은 `docker compose ... down`을 쓰면 컨테이너 자체가 없어져 자동 복구되지
  않는다. 일시 중단에는 `stop`을, 재배포에는 `up -d`를 쓴다(파일럿 실행서와 같다).
- swap은 `bootstrap-server.sh`를 돌린 **뒤에만** 부팅에서 유지된다. 재부팅 뒤
  `swapon --show`가 비어 있으면 fstab 줄이 들어갔는지부터 본다.
- Tomcat·Next.js의 watchdog cron은 이 저장소가 소유하지 않는다 — 서버에 이미 있는 구성이며
  내용·동작을 이 문서에서 확인하지는 않았다. 운영자가 알아야 할 점은 두 가지다.
  1. 5분마다 도는 감시이므로, 우리 작업 때문에 두 서비스가 잠깐 멈추면 **저절로 다시
     뜬다**. 중지한 상태로 두어야 하는 작업이 있으면 cron을 먼저 멈춘다.
  2. 끄는 스위치는 `touch ~/.ensure-services.disabled`다. 끝나면 그 파일을 지운다.
- easy-doc 배포 작업은 이 두 서비스를 건드리지 않는다. `bootstrap-server.sh`도 apache2를
  reload(graceful)만 하고 Tomcat·Next.js·MariaDB는 start/stop/restart하지 않는다.
- 재부팅 뒤 확인 순서: `swapon --show` → `docker compose $COMPOSE ps`(5개 모두 Up) →
  `curl -s https://easydoc.kr/api/health` → chaebee.net 화면.

## 11. 앞단 프록시와 결제 콜백 rate limit

`ops/apache/easydoc.kr.conf`가 `ops/nginx/easydoc.kr.conf`의 역할을 대신한다. 설치와 reload는
`bootstrap-server.sh`가 하고, 손으로 스니펫을 끼워 넣지 않는다. 같은 성질을 유지한다: Host
유지, `X-Forwarded-Proto`/`X-Forwarded-For`, 업로드 10 MB, 연결 5초·응답 180초, TLS 1.2 이상,
OAuth·결제 query string 비기록.

두 가지가 다르다.

1. **기본 vhost가 아니다.** `sites-enabled`는 사전순으로 읽히고 각 포트의 첫 vhost가 기본
   vhost다. `chaebee*`가 앞이라 모르는 Host로 들어온 요청은 chaebee 쪽이 받는다.
   nginx에서는 apex 블록이 443의 기본 server였으므로 이 점이 달라진다.
2. **rate limit 위치.** 호스트 nginx는 `/api/payments/toss/billing/callback`에 클라이언트
   IP당 30r/m을 걸었지만 Apache 2.4에는 내장 대응 기능이 없다. 그래서 그 제한은 컨테이너
   안쪽 nginx(`frontend/nginx.conf`)로 내렸다. 안쪽 nginx는 앞단이 `set`으로 덮어쓴
   `X-Real-IP`를 실제 클라이언트로 쓰고(`set_real_ip_from`을 사설 대역으로 한정), 접속
   로그에 남기는 주소는 종전처럼 앞단 프록시 주소다. 옛 nginx 앞단에서는 바깥 제한을
   통과한 요청만 안쪽 제한을 보므로 동작이 달라지지 않는다.

접속 로그는 nginx와 같이 남기지 않는다(`CustomLog /dev/null easydoc_private_uri`). **지시어
자체를 지우지 않는다** — 빼면 vhost가 메인 서버의 `CustomLog`를 물려받고 그 형식(보통
`combined`)이 OAuth·결제 query string을 그대로 기록한다. 디버깅 때 목적지를 파일로 바꾸더라도
형식은 `easydoc_private_uri`(`%U`, query string 없음)를 그대로 두고, 끝나면 `/dev/null`로
되돌린다. 오류 로그는 vhost 전용 파일에 남으며 `ErrorLogFormat`에서 referer를 뺐다.

Apache 쪽에서 `LogLevel`을 `debug`·`trace1` 이상으로 올리지 않는다 — 그 수준에서는 모듈들이
전체 요청 줄(결제·OAuth query string 포함)을 오류 로그에 남긴다.

## 12. 이 문서에서 확인하지 않은 것

- DNS 공급자·현재 TTL, AAAA 레코드 존재 여부, 인증서 만료일.
- 새 공개 IP에 대한 Toss·NAVER SENS·SMTP 발신 제한(IP 허용 목록 등)의 유무.
- 서버의 송신 방화벽(SMTP 465, LLM provider HTTPS)이 열려 있는지.
- 전환 시점 DB 크기와 그에 따른 덤프·복원 소요 시간.
- 원격 백업(`POSTGRES_BACKUP_REMOTE_ENABLED`)을 새 서버에서도 켤지 여부.
- `~/bin/ensure-services.sh`(Tomcat·Next.js watchdog cron)의 내용과 실제 동작. 저장소 밖의
  서버 설정이라 이 문서는 "있다"와 끄는 방법(`touch ~/.ensure-services.disabled`)만 적는다.
- 첫 기동 뒤 실제 메모리 사용량(§9의 460 MB 여유가 충분한지). 수치를 보고 상한을 조정할지
  운영자가 판단한다.
- `/swapfile`에 유효한 swap 서명이 남아 있는지. 남아 있으면 `bootstrap-server.sh`가
  `swapon`만, 없으면 `mkswap` 뒤 `swapon`한다 — 어느 쪽이든 자동으로 처리되지만 재부팅
  뒤 `swapon --show`로 결과를 확인한다.
