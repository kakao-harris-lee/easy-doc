# easydoc.kr 운영 서버 실행서

`deploy@easydoc.kr:~/project/easy-doc`를 운영 배포 디렉터리로, 그 서버를 https://easydoc.kr 의
서비스 서버로 쓴다. 지금 서비스는 다른 호스트(WSL 박스)에서
`compose.yml` + `compose.pilot.yml`로 돌고 호스트 nginx가 `127.0.0.1:3100`으로 프록시한다.
이 문서는 그 스택을 이 서버로 옮기는 절차다. 파일럿 운영 절차 일반(키 회전, 백업 확인,
크레딧 조정, 접속기록 점검 등)은 [`docs/pilot-runbook.md`](pilot-runbook.md)를 그대로 쓰되,
**이 서버의 모든 `docker compose` 명령은 세 파일(`-f compose.yml -f compose.pilot.yml -f
compose.production.yml`)을 함께 쓴다 — 일회성 운영 명령도 예외가 아니다.** 파일럿 실행서의
예시는 `-f compose.yml` 하나로 적혀 있으므로 그대로 복사하면 안 된다(§5.1).

**서버 접속 이름은 `easydoc.kr`이다**(`ssh deploy@easydoc.kr` — 공인 DNS의 A 레코드가 이
서버 115.68.192.50을 가리킨다). 2026-12-25 전의 기록에 나오는 `chaebee.net`은 같은 서버의 옛
이름이고 지금은 풀리지 않는다. 다만 서버의 Apache vhost 파일
이름(`chaebee-net.conf`·`chaebeenet-ssl.conf`)에는 그 글자가 남아 있다 — 실제 파일
이름이므로 고치지 않는다(§11).

`easydoc.kr`로 ssh·scp·`ship-images.sh`를 돌리기 전에 **빌드 호스트에서 그 이름이 이 서버로
풀리는지 먼저 본다** — `getent hosts easydoc.kr`가 115.68.192.50(아래 표의 공개 IP)을
돌려줘야 한다. 다른 주소가 나오면 그 호스트가 이름을 가로채고 있는 것이다. 가로채는 자리는
`/etc/hosts`일 수도 있고, WSL처럼 이름 풀이를 Windows에 맡기는 구성에서는 Windows의 hosts
파일(`C:\Windows\System32\drivers\etc\hosts`)일 수도 있다 — 파일럿을 돌리던 빌드 호스트가 그
경우로, `/etc/hosts`는 깨끗한데 이름이 그 호스트 자신으로 풀린다. `~/.ssh/config`에 그
이름을 다시 정의한 `Host` 항목이 없는지도 함께 본다. 이 상태에서 이름을 쓰면 배포 명령이
운영 서버가 아니라 빌드 호스트에서 돈다. ssh가 그 호스트에 그대로 붙으면 `ship-images.sh`는
이미지를 그 호스트 자신의 Docker에 다시 적재하고 종료 코드 0을 낸다 — 출력은 정상 적재와
같고 운영 서버에는 아무것도 가지 않는다. 스크립트는 대상이 운영 서버인지 확인하지 않으므로,
이름이 풀리는 주소를 먼저 보고 적재 뒤에는 운영 서버에서 새 태그가 보이는지
확인한다(`docker image ls`). **가로채는 항목을 지우기 전에는 이름을 쓰지 않는다 — ssh·scp는
`deploy@115.68.192.50`으로, `ship-images.sh`는 `--target deploy@115.68.192.50`(또는
`EASYDOC_SHIP_TARGET=deploy@115.68.192.50`)으로 IP를 직접 준다.** 그 항목을 지우면 그
호스트의 브라우저·curl도 `easydoc.kr`에서 운영 서버를 본다 — 옛 파일럿 스택을 눈으로 볼
때는 `127.0.0.1:3100`이나 `curl --resolve`를 쓴다(§8).

이관 절차 가운데 §1·§2·§4.2의 복사는 IP로 적혀 있다 — DNS 전환(§6) 전에는 `easydoc.kr`이
아직 옛 호스트를 가리키기 때문이다. §3의 적재는 이관 뒤에도 배포마다 다시 쓰는 단계라 기본
대상(이름)으로 적었다. DNS 전환 전에 §3을 돌릴 때는 같은 이유로 `--target`에 IP를 준다.

## 서버 사실과 함께 도는 서비스

| 항목 | 값 |
| --- | --- |
| OS·사양 | Ubuntu 24.04 x86_64, 4 vCPU, **RAM 3,915 MB**(아래 서비스가 돌고 있는 상태의 여유 약 2.7 GB), 디스크 여유 30 GB |
| swap | `/swapfile` 8 GB가 **있지만 리사이즈 재부팅 뒤 꺼져 있고** `/etc/fstab`에도 없다 — `bootstrap-server.sh`가 켜고 fstab에 넣는다(§10) |
| 공개 IP | 115.68.192.50 |
| 저장소 | `~/project/easy-doc` (GitHub SSH 인증 동작) |
| Docker | **없음** — `ops/production/bootstrap-server.sh`가 설치한다 |
| nginx·certbot | 없음. TLS 앞단은 기존 Apache다 |
| 호스팅 사업자 | 주식회사 스마일서브의 iwinv 가상서버(운영자 통지 2026-12-10). 공개 IP는 APNIC 등록상 `SMILESERV-KR`(115.68.0.0/16, 국가 KR) 대역이다(RDAP 조회 2026-12-10). 사업자가 누리집에 공개한 서버 소재지는 서울특별시 금천구 가산동 데이터센터다. 인스턴스는 국내 존에 있다(운영자의 콘솔 확인 2026-12-10) |
| 사업자 백업 | iwinv의 스냅샷·DR·백업 부가서비스를 신청하지 않았다(운영자 답변 2026-12-10). 가상서버에는 사업자가 기본으로 해 주는 백업이 없다. 백업본은 `postgres-backup` 컨테이너가 같은 서버 안에 만드는 것뿐이다 |
| 접근 | 셸·관리자 접근은 운영자 한 명이다(운영자 답변 2026-12-10). 사업자 기술지원은 사업자 이용약관 제21조에 따라 고객이 신청한 경우에 이루어진다 |
| 재위탁 | 사업자 개인정보처리방침(2026-03-17 개정)의 위탁 목록에 서버 인프라 운영 위탁은 없다(2026-12-10 확인). 없다고 사업자가 명시한 것은 아니다 |

개인정보처리방침 §4(처리위탁)는 위 네 행의 사실을 옮긴 것이다(`privacy-2026-12-11`). 호스팅
사업자, 서버 위치, 백업 방식, 접근자가 바뀌면 **바꾸기 전에** 방침의 새 판을 게시한다.
`POSTGRES_BACKUP_REMOTE_ENABLED`를 켜면 버킷 운영자가 새 수탁자가 되고 보관처가 해외이면
국외이전(§5)에도 해당하므로, 켜기 전에 새 판을 게시한다([`docs/legal/README.md`](legal/README.md)
「고칠 때」).

이 서버에는 다른 서비스가 이미 돌고 있고 **계속 돌아야 한다.**

| 서비스 | 포트 | 메모 |
| --- | --- | --- |
| Apache 2.4 | 80, 443 | vhost `chaebee-net.conf`, `chaebeenet-ssl.conf`. `proxy`·`proxy_http`·`ssl`·`rewrite`·`headers` 모듈이 이미 켜져 있다 |
| Tomcat | 8080, 8005, 8009 | **호스트 8080은 이미 쓰인다** |
| Next.js | 3000 | |
| MariaDB | 127.0.0.1:3306 | |

easy-doc이 이 서버에서 쓰는 호스트 포트는 **`127.0.0.1:3100`(프런트) 하나뿐이다.**
`compose.yml`의 `127.0.0.1:8080:80`은 `compose.pilot.yml`이 `!override`로 3100으로 바꾸므로
Tomcat과 부딪히지 않고, API의 `127.0.0.1:8100`과 PostgreSQL의 `5432`는 오버레이가 닫는다
(`compose.production.yml`의 `ports: !reset []`, `compose.pilot.yml`의 `ports: !reset []`).
**이 서버는 우리만 쓰는 호스트가 아니므로 loopback을 신뢰 경계로 보지 않는다** — 같은 서버의
다른 사용자·프로세스도 loopback 포트에 붙을 수 있다. 그래서 공개 경로 하나만 남기고,
API·DB는 Compose 네트워크 안에서만 접근한다. 직접 봐야 할 때는 `docker compose … exec`를 쓴다.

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
scp /tmp/easydoc.key.pem /tmp/easydoc.crt.pem deploy@115.68.192.50:/tmp/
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
scp ~/project/easy-doc/.env deploy@115.68.192.50:~/project/easy-doc/.env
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

**결제 런타임 프로필은 이 이관으로 바뀌지 않는다.** `EASYDOC_RUNTIME_PROFILE`과
`EASYDOC_WORKER_PROFILES_INCLUDE`는 옛 호스트의 `.env`에 있는 값을 **그대로 가져온다** —
오늘 파일럿은 둘 다 `local`이고 결제는 `toss_test`다. 호스트를 옮기는 작업과 `production`
/`toss_live`로 바꾸는 작업은 **다른 일**이며, 후자는
[`docs/pilot-runbook.md`](pilot-runbook.md)의 「Production Start 출시 게이트」가 정하는
별도의 의도된 변경이다. 바꿀 때는 두 변수를 **함께** 바꾼다 — 한 줄만 바꾸면 상시 컨테이너와
`admin-grant` 같은 일회성 명령이 서로 다른 결제 설정으로 돈다. 이관 당일에는 두 줄을 건드리지
않는 것이 정상이다.

메모리 상한과 PostgreSQL 설정은 `.env`에 적지 않으면 `compose.production.yml`의 기본값을
쓴다(값과 뜻은 `.env.example`의 「운영 서버 메모리 상한」, 계산은 §9 참고).

백업 컨테이너는 `${POSTGRES_BACKUP_UID:-1000}`로 돈다. `id -u deploy`가 1000이 아니면
`.env`에 `POSTGRES_BACKUP_UID`·`POSTGRES_BACKUP_GID`를 적는다.

```bash
id -u deploy; id -g deploy
install -d -m 700 ~/project/easy-doc/backups/postgres
```

## 3. 이미지 빌드와 적재

빌드 호스트에서 운영 서버와 같은 아키텍처의 이미지를 만든다.
Gradle 빌드가 운영 서비스의 가용 메모리를 소모하므로 운영 서버에서는 이미지를 빌드하지 않는다.

이관이 끝난 뒤의 업그레이드는 이 절 대신 §13(GitHub Actions)으로 할 수 있다 — 러너가 같은
규칙의 태그로 이미지를 만들어 같은 방식(`docker save | ssh docker load`)으로 싣고 서버에서
바꿔 띄운다. 이 절은 첫 적재와, GitHub를 쓸 수 없을 때의 수동 경로로 남긴다. 백업 이미지는
§13이 다루지 않으므로 언제나 이 절의 절차를 쓴다.

```bash
# 빌드 호스트에서 — 먼저 적재 대상을 본다. 대상은 기본값 deploy@easydoc.kr 이다(머리말).
# 다른 주소가 나오거나 DNS 전환(§6) 전이면 아래 ship-images.sh 두 명령에
# --target deploy@115.68.192.50 을 붙인다.
getent hosts easydoc.kr    # DNS 전환 뒤 기준으로 115.68.192.50 이어야 한다

# 평소의 compose 빌드를 쓰고 태그만 환경변수로 정한다
TAG="$(date +%Y%m%d)-$(git rev-parse --short HEAD)"
export BACKEND_IMAGE="easy-doc-backend:${TAG}"
export FRONTEND_IMAGE="easy-doc-frontend:${TAG}"
docker compose -f compose.yml build backend-api frontend

ops/production/ship-images.sh --dry-run "$BACKEND_IMAGE" "$FRONTEND_IMAGE"
ops/production/ship-images.sh "$BACKEND_IMAGE" "$FRONTEND_IMAGE"
```

빌드 호스트의 `.env`에서 읽는 Vite 기능 플래그는 운영 설정과 맞춘다.
`--dry-run`은 네트워크 연결 없이 전송 대상과 이미지 이름을 표시한다.
실행할 때마다 지정한 이미지를 압축해 한 번의 SSH 연결로 전송하고 `docker load`로 적재한다.
전송 결과는 Docker의 출력과 종료 코드로 확인한다.
그 둘은 대상 이름이 빌드 호스트 자신으로 풀렸을 때도 정상이므로(머리말), 적재 뒤 운영 서버에서
`docker image ls`에 새 태그(위에서 정한 `$TAG`의 값)가 보이는지도 확인한다.

최초 설치하거나 백업 이미지가 변경되면 빌드 호스트에서 백업 이미지도 빌드하고 전송한다.

```bash
docker compose -f compose.yml -f compose.pilot.yml build postgres-backup
ops/production/ship-images.sh easy-doc-postgres-backup:local
```

이미지 인자를 생략하면 `BACKEND_IMAGE`, `FRONTEND_IMAGE`, `POSTGRES_BACKUP_IMAGE`를 사용한다.
이 경우 `FRONTEND_IMAGE`는 필수이며 백엔드와 백업 이미지의 기본 태그는 `:local`이다.
`pgvector/pgvector:pg16`은 운영 서버에서 Docker Hub로부터 받는다.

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

대조용 건수를 같은 시점에 **파일로** 적어 둔다. 쓰기를 멈춘 뒤에 뽑아야 복원본과 비교할 수
있다. public 스키마의 모든 테이블을 세고, 새 서버에서 §4.4가 **같은 질의**를 돌린다.

```bash
docker compose -f compose.yml -f compose.pilot.yml exec -T postgres sh -ec \
  'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -F"|" -c "
     select relname,
            (xpath(E'"'"'/row/c/text()'"'"',
                   query_to_xml(format(E'"'"'select count(*) as c from %I.%I'"'"', schemaname, relname),
                                false, true, '"'"''"'"')))[1]::text::bigint as rows
       from pg_stat_user_tables
      where schemaname = '"'"'public'"'"'
      order by relname"' > /tmp/counts-old.txt
# `>` 는 psql 이 돌기 전에 파일을 비운다 — psql 이 실패하면 빈 파일이 남고, 그 빈 파일은
# §4.4 의 diff 를 그냥 통과한다. 비어 있으면 **여기서 멈춘다.**
if [ -s /tmp/counts-old.txt ]; then
  wc -l < /tmp/counts-old.txt
  head -5 /tmp/counts-old.txt
else
  echo '건수 수집이 실패했다(빈 파일) — 이관을 계속하지 않는다. psql 오류를 먼저 본다.'
fi
```

이 파일을 덤프와 함께 새 서버로 복사한다(§4.2). 줄 수가 저장소의 테이블 수(2026-12 기준
V51까지 50여 개)와 자릿수가 다르면 그것도 멈출 이유다.

### 4.2 새 서버로 복사

```bash
scp /tmp/easydoc-cutover.dump /tmp/easydoc-cutover.sha256 /tmp/counts-old.txt \
  deploy@115.68.192.50:/tmp/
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
  'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner --no-privileges \
     --single-transaction --exit-on-error' \
  < /tmp/easydoc-cutover.dump
echo "pg_restore exit=$?"
```

**이 종료 코드를 눈으로 확인하는 것이 이 단계의 합격 조건이다.** `0`이 아니면 다음 단계로
가지 않는다.

세 옵션 조합의 차이는 **종료 코드가 아니라 실패 뒤에 DB에 남는 것**이다. 복원 도중 오류가
하나 생기는 상황을 만들어 PostgreSQL 16.14에서 측정한 결과다(두 표 `t_a`·`t_b`를 담은 덤프를,
`t_b`만 미리 있는 DB에 복원 — `t_a`는 성공하고 `t_b`에서 충돌한다).

| 옵션 | 종료 코드 | 마지막 출력 | 복원 뒤 DB |
| --- | --- | --- | --- |
| 없음 | 1 | `pg_restore: warning: errors ignored on restore: 3` | `t_a,t_b` — **첫 오류 뒤에도 계속 진행**해 `t_a`가 3행까지 복원되고, `t_b`는 COPY가 중복 키로 또 실패 |
| `--exit-on-error` | 1 | 첫 오류 한 줄 | `t_a,t_b` — 첫 오류에서 **멈추지만** 그 전에 성공한 것(빈 `t_a`)은 남는다 |
| `--single-transaction --exit-on-error` | 1 | 첫 오류 한 줄 | `t_b`만 — **덤프에서 적용된 것이 아무것도 없다**(복원 전 상태) |

- 즉 기본값도 0으로 끝나지는 않는다. 문제는 **첫 오류 뒤에도 계속 진행해 일부만 복원된 DB를
  남기는 것**이고, 그 상태로 다음 단계에 가면 Flyway가 반쯤 복원된 스키마 위에서 돈다.
- `--exit-on-error`만으로도 즉시 멈추지만, 이미 적용된 부분은 남는다. `--single-transaction`
  (이 옵션은 `--exit-on-error`를 포함한다)이 있어야 **되돌아간다** — 실패하면 DB가 복원 전
  상태라 볼륨을 다시 만들지 않고 바로 재시도할 수 있다.
- 빈 DB에 정상 복원되는 경우에는 세 조합 모두 종료 코드 0이고 결과가 같다. 이 옵션들은
  "아무 일도 없을 때"가 아니라 "중간에 무언가 실패할 때"를 위한 것이다.
- 큰 덤프에서 `--single-transaction`이 메모리·락 때문에 실패하면, **그때만**
  `--exit-on-error`만 남기고 다시 시도한다. 그 경우 실패하면 위 표의 가운데 줄처럼 일부가
  남으므로, DB를 지우고(§4.3 처음부터) 다시 시작한다.
- 복원은 평소보다 메모리를 더 쓴다. 필요하면 이 단계 동안만 `.env`에
  `EASYDOC_POSTGRES_MEMORY_LIMIT=1g`, `EASYDOC_POSTGRES_MAINTENANCE_WORK_MEM=128MB`를 두고
  `docker compose $COMPOSE up -d postgres`로 컨테이너를 다시 만든 뒤, 끝나고 되돌린다
  (`mem_limit`은 `HostConfig`라 컨테이너 재생성 때만 반영된다). 앱이 아직 떠 있지 않은
  단계라 이때는 여유가 가장 많다.

### 4.4 복원 검증 — public 스키마 **전체** 테이블을 대조한다

표를 몇 개 골라 세면 고르지 않은 표가 비어 있어도 통과한다. 양쪽에서 **같은 질의**로 전체
테이블의 건수를 뽑아 `diff`로 비교한다(§4.1에서 옛 호스트 쪽 결과를 이미 저장해 두었다).

```bash
# 새 서버
cd ~/project/easy-doc
COMPOSE="-f compose.yml -f compose.pilot.yml -f compose.production.yml"
docker compose $COMPOSE exec -T postgres sh -ec \
  'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -F"|" -c "
     select relname,
            (xpath(E'"'"'/row/c/text()'"'"',
                   query_to_xml(format(E'"'"'select count(*) as c from %I.%I'"'"', schemaname, relname),
                                false, true, '"'"''"'"')))[1]::text::bigint as rows
       from pg_stat_user_tables
      where schemaname = '"'"'public'"'"'
      order by relname"' > /tmp/counts-new.txt

# 두 파일 중 하나라도 비어 있으면 diff 는 "차이 없음"으로 통과한다 — 먼저 거른다.
if [ -s /tmp/counts-old.txt ] && [ -s /tmp/counts-new.txt ]; then
  wc -l /tmp/counts-old.txt /tmp/counts-new.txt
  if diff -u /tmp/counts-old.txt /tmp/counts-new.txt; then echo '건수 전부 일치'; fi
else
  echo '건수 파일이 비었다 — 비교하지 않는다. 어느 쪽이 비었는지 보고 그 psql 부터 고친다.'
fi
```

`query_to_xml`로 테이블마다 실제 `count(*)`를 돌린다 — `pg_stat_user_tables.n_live_tup`은
추정치이고 복원 직후에는 `ANALYZE` 전이라 0으로 나온다. 뷰는 `pg_stat_user_tables`에
없으므로 자동으로 빠진다.

마이그레이션 버전도 같아야 한다.

```bash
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
# API는 호스트 포트를 열지 않는다(§5.1 아래) — 공개 경로와 컨테이너 안에서 확인한다.
curl --fail --silent -I http://127.0.0.1:3100/
curl --fail --silent http://127.0.0.1:3100/api/health
docker compose $COMPOSE exec backend-api curl --fail --silent http://localhost:8100/health
```

`EASYDOC_DEPLOYMENT_MODE=production`이면 `./docker_startup.sh`도 같은 세 파일을 쓰고
`--build`를 붙이지 않는다. `--build`가 필요한 상황이 생기면 그건 이미지를 적재하지 않은
것이다 — 서버에서 빌드하지 않고 §3으로 돌아간다. `./docker_startup.sh restart`는 `down`
뒤 `up -d`라서 컨테이너를 다시 만들고 그 사이 서비스가 끊긴다(DB 볼륨은 남는다). 설정만
바꿀 때는 `up -d`를 쓰고, `mem_limit`·`oom_score_adj` 같은 `HostConfig` 변경을 반영해야 할
때만 `restart`를 쓴다. `./docker_startup.sh reset`은 production 모드에서 거부된다 — DB
볼륨을 지우는 명령이다.

### 5.1 모든 compose 명령은 세 파일을 함께 쓴다 — 일회성 명령도

이 서버에서 `docker compose`를 칠 때는 **항상** `-f compose.yml -f compose.pilot.yml -f
compose.production.yml` 셋을 함께 준다. 파일을 빼면 다음이 조용히 달라진다.

| 빼먹은 파일 | 결과 |
| --- | --- |
| `compose.production.yml` | `build:`가 살아나 **이 서버에서 이미지를 빌드**하려 하고, 메모리 상한·포트 축소가 빠진다. 이미지 태그 필수화(`:?`)도 사라져 옛 `:local` 이미지가 뜬다 |
| `compose.pilot.yml` | `restart: unless-stopped`·로그 회전·CORS·SMS 필수값·백업 서비스가 빠지고, DB가 호스트 포트를 연다 |
| 둘 다(= `-f compose.yml`만) | 위 둘이 모두 빠진다. 파일럿 실행서의 일회성 명령 예시가 이 형태이므로 **그대로 복사하면 안 된다** |

[`docs/pilot-runbook.md`](pilot-runbook.md)의 운영 절차(키 회전, 사용량 리포트, 크레딧
조정, 접속기록 점검, 관리자 부여)는 `docker compose -f compose.yml …` 한 파일로 적혀 있다.
이 서버에서는 그 모든 명령의 `-f` 부분만 세 파일로 바꿔 읽는다. `admin-grant`,
`credit-grant`, `usage-report`, `access-log-report`, `rotate-keys`, `migrate`가 모두
그렇다(여섯 프로필 모두 파일럿 실행서와 백엔드 코드에 있는 이름이다).

예: 파일럿 실행서의 사용량 리포트는 이렇게 적혀 있다.

```bash
# 파일럿 실행서 그대로 — 이 서버에서는 쓰지 않는다
docker compose -f compose.yml run --rm -v "$PWD:/out" backend-worker \
  java -jar /app/easy-doc-worker.jar --spring.profiles.active=usage-report \
  --out=/out/usage-report.csv --actor-email=<운영자 이메일>
```

이 서버에서는 이렇게 쓴다.

```bash
cd ~/project/easy-doc
COMPOSE="-f compose.yml -f compose.pilot.yml -f compose.production.yml"
docker compose $COMPOSE run --rm -v "$PWD:/out" backend-worker \
  java -jar /app/easy-doc-worker.jar --spring.profiles.active=usage-report \
  --out=/out/usage-report.csv --actor-email=<운영자 이메일>
```

`run --rm`도 `BACKEND_IMAGE`를 요구하므로 `.env`에 태그가 있어야 하고, 적재된 그 이미지로
돈다 — 빌드하지 않는다. 명령을 치기 전에 한 번 확인하는 습관을 들인다.

```bash
docker compose $COMPOSE config --quiet   # 모델이 유효한지
```

`.env`에 `COMPOSE_FILE=compose.yml:compose.pilot.yml:compose.production.yml`을 두면 맨
`docker compose`도 세 파일을 읽는다(측정 확인: 그렇게 두면 `mem_limit`·포트 축소·백업
서비스가 모두 적용되고, 명시적 `-f`는 여전히 그것을 덮어쓰므로 `docker_startup.sh`는 영향이
없다). **이 문서의 기본 절차로 채택하지 않았다** — 세 가지 때문이다.

1. `env_file: .env`가 이 값을 **모든 컨테이너 환경변수로 주입한다**(렌더된 config에서 확인).
   읽는 코드는 없어 무해하지만, 앱 설정이 아닌 값이 앱 환경에 들어간다.
2. 경로가 **현재 디렉터리 기준**이다. 저장소 루트가 아닌 곳에서 치면
   `stat /compose.yml: no such file or directory`로 끝난다(`--project-directory`를 줘도
   그렇다). cron이나 다른 디렉터리에서 돌리는 스크립트에서 헷갈린다.
3. `.env.example`은 CI와 새 개발자가 그대로 복사한다. 거기에 두면 로컬에서 맨
   `docker compose up`이 갑자기 파일럿·운영 오버레이를 집어 이미지 태그 필수화(`:?`)로
   실패한다.

운영자가 이 서버에서만 쓰기로 하면 위 세 가지를 알고 `.env`에 직접 한 줄 넣으면 된다. 그래도
이 문서의 명령은 `-f` 세 개를 계속 명시한다 — 읽는 사람이 어느 파일이 적용되는지 보도록.

DNS 전환 전에 공개 Host로 미리 확인한다(응답하는 서버는 새 서버다).

```bash
curl --fail --silent --resolve 'easydoc.kr:443:115.68.192.50' https://easydoc.kr/api/health
# www는 http로 확인한다 — 인증서에 www 이름이 없어 https://www 는 TLS에서 끊긴다(§7).
curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' --resolve 'www.easydoc.kr:80:115.68.192.50' \
  http://www.easydoc.kr/         # 301 https://easydoc.kr/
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

아래 표의 `$COMPOSE`는 새 셸마다 다시 정의한다. **정의하지 않고 `docker compose`를 치면
`compose.yml` 하나만 읽혀** 다른 스택을 다루게 된다(예: `stop`이 `postgres-backup`을 남긴다).

```bash
cd ~/project/easy-doc
COMPOSE="-f compose.yml -f compose.pilot.yml -f compose.production.yml"
```

| 항목 | 확인 방법 | 기대 |
| --- | --- | --- |
| health | `curl -s https://easydoc.kr/api/health` | `database`·`queue` 모두 true |
| 공개 화면 | `curl -s https://easydoc.kr/ \| grep -c '<h1'` | 1 이상 |
| www 301 | `curl -sI http://www.easydoc.kr/` | 301 + `Location: https://easydoc.kr/`. https가 아니라 **http**로 본다(표 아래) |
| :80 301 | `curl -sI http://easydoc.kr/` | 301 + https apex |
| 기존 서비스 공존 | 같은 서버의 기존 사이트 화면 | 전과 같다 |
| OAuth 로그인 | 구글·카카오·네이버로 실제 로그인 | 끝까지 성공. `403 Invalid CORS request`가 보이면 `.env`의 공개 URL을 본다 |
| Toss 카드 등록 콜백 | 외부에서 `https://easydoc.kr/api/payments/toss/billing/callback`이 도달하는지(운영자 1회 등록) | 도달. `state`·`authKey`가 로그에 남지 않는 것도 함께 확인 |
| SMS(SENS) | 휴대폰 인증 1건 실발송 | 수신 |
| 메일(SMTP) | 변환 완료 알림 또는 이메일 인증 1건 | 수신 |
| 백업 | `docker compose $COMPOSE ps postgres-backup` 과 `ls -l backups/postgres/` | healthy, `latest.dump` 생성 |
| 로그 | `docker compose $COMPOSE logs --tail=50 backend-api backend-worker` | 기동 완료, ERROR 없음 |
| API 직접 | `docker compose $COMPOSE exec backend-api curl -s http://localhost:8100/health` | 같은 결과(호스트 포트는 열려 있지 않다) |

**www는 http 301로만 apex에 보낸다(운영자 결정 2026-10-02, 2026-12-27 재확인 — www 인증서를
두지 않는다. 배경은 `docs/plans/2026-10-02-search-engine-exposure.md` 머리말).**
§1에서 복사하는 GoGetSSL 인증서에는 이름이 `easydoc.kr` 하나만 있다(SAN `DNS:easydoc.kr`).
그래서 `https://www.easydoc.kr/`은 301을 받기 전에 TLS 단계에서 인증서 이름 불일치로 끊긴다 —
브라우저는 경고 화면을 띄우고 `curl`은 종료 코드 60이다. 443의 www vhost도 301을 내도록
설정돼 있지만(`curl -k`로 보인다) 인증서를 검증하는 클라이언트는 거기까지 가지 못한다.
`http://www.easydoc.kr/…`은 :80 vhost가 경로와 query string을 유지한 채
`https://easydoc.kr/…`로 301 보낸다. 두 가지를 지킨다.

- 안내문·링크·외부 서비스 등록에는 `https://easydoc.kr`만 적는다. `https://www.…` 링크는
  www 이름이 든 인증서를 두지 않는 한 서버 쪽에서 고칠 방법이 없다 — 서버가 응답을 보내기
  전에 끊긴다.
- 응답에 HSTS(`Strict-Transport-Security`)를 넣게 되더라도 `includeSubDomains`는 붙이지
  않는다. 붙이면 apex를 한 번 다녀간 브라우저가 `http://www`를 https로 올려 이 301에 닿지
  못한다.

새 서버의 **공개 IP가 바뀌었다**는 사실이 외부 연동에 영향을 주는지는 이 문서에서
**확인하지 않았다.** 최소한 아래 셋은 전환 직후에 실제로 한 번씩 돌려 본다 — Toss·SENS·SMTP
어느 쪽이든 발신 IP 기반 제한이 걸려 있으면 여기서 드러난다.

## 8. 롤백

DNS를 되돌리는 것이 롤백이다. **확인이 끝날 때까지 옛 호스트 스택은 멈춘 상태로 그대로
둔다**(`down`이 아니라 `stop`이었으므로 컨테이너와 볼륨이 남아 있다).

**순서를 지킨다 — 두 스택이 동시에 쓰기를 받는 순간을 만들지 않는다.** DNS 전파에는 시간이
걸리므로, 옛 호스트를 먼저 켜면 그 사이 일부 사용자는 새 서버에 쓰고 일부는 옛 호스트에
쓴다. 그러면 어느 쪽도 완전한 데이터가 아니게 되고 합칠 방법이 없다.

```bash
# 새 서버 — 새 셸이면 반드시 다시 정의한다(정의 없이 치면 compose.yml 하나만 읽힌다)
cd ~/project/easy-doc
COMPOSE="-f compose.yml -f compose.pilot.yml -f compose.production.yml"
```

1. **새 서버를 먼저 멈춘다.** `docker compose $COMPOSE stop` (볼륨은 남긴다 — 전환 뒤
   들어온 쓰기가 그 안에 있고, 나중에 꺼내야 할 수도 있다). 이 시점부터 사이트는
   503/502이며, 그것이 의도다.
2. **그 다음 A 레코드를 옛 호스트 IP로 되돌린다.**
3. **마지막에 옛 호스트를 켠다.** `docker compose -f compose.yml -f compose.pilot.yml up -d --wait`
   (DNS가 아직 새 서버를 가리키는 동안 옛 호스트가 떠 있어도, 1번에서 새 서버가 멈춰
   있으므로 쓰기를 받는 곳은 한 곳뿐이다.)
4. 새 서버의 쓰기를 살려야 하면 멈춘 볼륨에서 `pg_dump`로 꺼내 운영자가 판단한다. 자동으로
   합치지 않는다.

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
- **PostgreSQL이 OOM kill 되면** 순서대로 줄인다: `EASYDOC_POSTGRES_SHARED_BUFFERS`
  (128MB → 96MB, 가장 큰 고정 할당), `EASYDOC_POSTGRES_MAINTENANCE_WORK_MEM`(64MB → 32MB,
  VACUUM·인덱스 작업 때만 쓴다), `EASYDOC_POSTGRES_WORK_MEM`(4MB → 2MB, 커넥션·정렬마다
  곱해진다), `EASYDOC_POSTGRES_MAX_CONNECTIONS`(50 → 30, 백엔드 프로세스 수를 줄인다).
  `EASYDOC_POSTGRES_EFFECTIVE_CACHE_SIZE`는 플래너 힌트라 실제 메모리를 쓰지 않으므로
  여기서 손댈 값이 아니다. 반대로 상한을 올려야 한다면 `EASYDOC_POSTGRES_MEMORY_LIMIT`
  하나로 올리고, 모든 변경은 `up -d`로 컨테이너를 다시 만들어야 반영된다.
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
  `curl -s https://easydoc.kr/api/health` → 같은 서버의 기존 사이트 화면. 새 셸이므로
  `cd ~/project/easy-doc`과 `COMPOSE="-f compose.yml -f compose.pilot.yml -f
  compose.production.yml"`를 먼저 다시 정의한다.
- `./docker_startup.sh restart`는 재부팅과 비슷한 다운타임을 만든다 — `down`(컨테이너·네트워크
  삭제, 볼륨 유지) 뒤 `up -d`다. 설정 반영만 필요하면 `up -d`를, `HostConfig`(메모리 상한·
  `oom_score_adj`) 변경에는 `restart`를 쓴다. `reset`은 production 모드에서 거부된다.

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

   이 신뢰의 경계는 **공개 클라이언트까지**다. 앞단이 헤더를 덮어쓰고 컨테이너 포트는
   `127.0.0.1:3100`에만 열려 있으므로 외부에서는 위조할 수 없다. 반면 **이 서버에 셸이
   있는 로컬 프로세스**는 3100에 직접 붙어 임의의 `X-Real-IP`를 보낼 수 있다 — 공유
   호스트이므로 loopback은 신뢰 경계가 아니다. 그 결과는 자기 요청의 제한 키와 관리자
   접속기록의 접속지 정보를 흐리는 것까지다.

안쪽 nginx는 OAuth 반환 경로의 오류 로그도 버린다. 계약의
`POST /auth/oauth/{provider}/callback`·`.../link/callback`과, 공급자가 브라우저를 되돌리는
SPA 라우트 `/auth/{provider}/callback?code=…&state=…` 셋 다 `code`·`state`를 query string에
싣고, nginx의 upstream·파일 열기 진단은 access_log 형식과 무관하게 원래 요청 줄을 적는다.
세 경로 모두 `error_log /dev/null`인 전용 location으로 보내며 프록시·정적 응답 동작은 그대로다.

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
- 원격 백업(`POSTGRES_BACKUP_REMOTE_ENABLED`)은 이 서버에서 꺼져 있다. 2026-12-10에 서버
  `.env`에 그 줄이 없음을 확인했고, 같은 날 운영자가 외부 백업 없이 일반 구매를 열기로
  정했다. 방침 `privacy-2026-12-11`은 꺼져 있음을 전제로 한다. 백업본은 이 서버의 것뿐이므로
  서버나 디스크를 잃으면 거래 기록을 되살릴 수 없다. 나중에 켠다면 위 「서버 사실과 함께 도는
  서비스」의 순서대로 방침의 새 판을 먼저 게시한다.
- `~/bin/ensure-services.sh`(Tomcat·Next.js watchdog cron)의 내용과 실제 동작. 저장소 밖의
  서버 설정이라 이 문서는 "있다"와 끄는 방법(`touch ~/.ensure-services.disabled`)만 적는다.
- 첫 기동 뒤 실제 메모리 사용량(§9의 460 MB 여유가 충분한지). 수치를 보고 상한을 조정할지
  운영자가 판단한다.
- `/swapfile`에 유효한 swap 서명이 남아 있는지. 남아 있으면 `bootstrap-server.sh`가
  `swapon`만, 없으면 `mkswap` 뒤 `swapon`한다 — 어느 쪽이든 자동으로 처리되지만 재부팅
  뒤 `swapon --show`로 결과를 확인한다.
- 이 서버에 **다른 사용자가 몇 명 있고 누가 loopback에 붙을 수 있는지.** `127.0.0.1:3100`은
  열어 두어야 하므로(Apache가 그리로 프록시한다) 그 포트에 붙을 수 있는 주체는 `X-Real-IP`를
  위조할 수 있다 — §11의 경계 설명 참고. 그 범위가 운영자 혼자가 아니라면 접속기록의 신뢰
  수준을 운영자가 다시 판단해야 한다. 2026-12-10 운영자 답변: 셸·관리자 접근은 운영자 한
  명이다. 같은 장비에서 운영자의 다른 서비스가 함께 돈다.
- iwinv 콘솔에서 본 **인스턴스의 존.** 방침 §4의 "국외이전이 없습니다"가 이것에 기댄다.
  2026-12-10 운영자 답변: 국내 존이다. 인스턴스를 다른 존으로 옮기면 방침을 먼저 고친다.
- 이관 당일의 `EASYDOC_RUNTIME_PROFILE`·`EASYDOC_WORKER_PROFILES_INCLUDE` 실제 값. 이
  문서는 "옛 호스트의 값을 그대로 가져온다"만 정하고(오늘 파일럿은 `local`/`toss_test`),
  파일을 읽어 확인하지는 않았다 — 복사 뒤 두 줄이 같은 쪽을 가리키는지 운영자가 본다.

## 13. GitHub Actions로 배포하기

§5로 서버에 한 번 직접 띄운 뒤의 업그레이드를
[`.github/workflows/deploy.yml`](../.github/workflows/deploy.yml)이 대신한다. **사람이 Actions
화면에서 실행할 때만 돌고 푸시·머지로는 돌지 않는다.** 하는 일은 순서대로 이렇다.

1. **입력 확인** — 확인 칸이 `easydoc.kr`이고 워크플로를 `main`에서 실행했는지 본다.
2. **커밋 확인** — 배포할 커밋을 받아 `main`에 머지된 커밋인지 보고, 이미지 태그를
   `<KST YYYYMMDD>-<짧은 SHA 8자>`로 정한다(§3의 수동 절차와 같은 규칙이다).
3. **CI 확인** — 그 커밋의 `ci.yml`이 `main` 푸시에서 성공했는지 본다. 백엔드 이미지는
   러너에서 띄워 보지 않으므로(암호화 키가 Gradle 태스크에서 온다) 이것이 백엔드 쪽 관문이다.
   PR 안의 커밋은 통과하지 않는다 — 머지 커밋의 SHA를 고른다.
4. **서버 상태 확인** — SSH 키를 깔고 서버에서 `ops/production/deploy.sh preflight`를 돌린다.
   아래 「preflight 가 거절하는 것」을 보고, 서버 `.env`의 읽기 수준 기능
   플래그(`EASYDOC_READING_LEVEL_*`)를 가져온다. 이 단계는 서버를 바꾸지 않는다.
5. **이미지 빌드** — 러너에서 `docker compose -f compose.yml build`로 만든다. `.env`는 빈
   파일로 두므로 프런트 이미지에 박히는 Vite 플래그는 4번에서 가져온 서버 값이나
   `compose.yml`의 기본값에서만 온다(러너의 값이 섞이지 않는다).
6. **프런트 이미지 확인** — 그 이미지를 러너에서 혼자 띄워 `/`가 프리렌더한 홈인지 본다.
7. **적재** — `docker image save | gzip | ssh … docker load`로 보낸다. §3의 `ship-images.sh`와
   같은 경로이며 레지스트리를 쓰지 않는다.
8. **바꿔 띄우기** — 서버에서 `ops/production/deploy.sh deploy`를 돌린다. 저장소를 그 커밋으로
   맞추고 `.env`의 이미지 줄을 바꿔 세 파일 묶음(§5.1)으로 다시 띄운다. `all`이면 먼저 DB
   덤프를 뜬다. 띄운 뒤 아래 「띄운 뒤 확인하는 것」까지 통과해야 성공이다.
9. **확인** — `https://easydoc.kr/api/health`와 `https://easydoc.kr/`(프리렌더한 홈인지)를
   보고 실행 요약에 배포한 이미지를 적는다.

4·8번이 서버에서 돌리는 스크립트는 **워크플로를 실행한 `main`의 것**이다(옛 커밋으로 되돌릴
때도 그렇다). 스크립트는 ssh 표준입력으로 흘러가므로 서버에 복사해 둘 필요가 없다.

### preflight 가 거절하는 것

빌드와 DB 덤프보다 **먼저** 걸러 내므로, 거절된 실행은 서버를 전혀 바꾸지 않는다.

- 그 폴더에서 띄운 `frontend`·`backend-api` 컨테이너가 없거나 여러 개일 때(끝나지 않은
  `docker compose run` 컨테이너가 남은 경우). 두 컨테이너가 **떠 있을 필요는 없다** —
  이번 배포가 그 고장을 고치는 것일 수 있다.
- 추적 파일이 서버에서 수정돼 있을 때. `git checkout`이 운영자의 손수정을 덮어쓰지 않는다.
- 추적되지 않은 파일(무시 대상도 아닌)이 있고 배포할 커밋이 **같은 경로를 덮어쓸** 때.
- `all` 범위에서 `postgres-backup`이 돌고 있지 않을 때 — 배포 전 덤프를 뜰 수 없다.
  끝나지 않은 일회성 `docker compose run postgres-backup` 컨테이너는 여기서 **치지 않는다**
  (게이트가 서비스 컨테이너만 보는 맨 `compose ps -q`를 쓴다).
- `frontend` 범위에서 `backend-api`가 **돌고 있지 않을** 때. 새 프런트 컨테이너는 기동하면서
  `backend-api` 이름을 한 번 풀어 보므로 그대로는 뜨지 못한다. 돌고 있는지는 위에서 하나로
  특정한 서비스 컨테이너를 `docker inspect`로 직접 보므로, 일회성 컨테이너가 이 조건을
  대신 채우지 못한다.
- `frontend` 범위에서 서버 `.env`에 `BACKEND_IMAGE`가 없거나 이미지 이름 꼴이 아닐 때.
- `frontend` 범위에서 `.env`의 `BACKEND_IMAGE`와 **실제로 떠 있는** `backend-api` 이미지가
  다를 때. 아래 「배포된 백엔드 커밋」 되짚기가 엉뚱한 짝을 비교하게 된다.
- `frontend` 범위에서 배포된 백엔드 이미지의 태그로 커밋을 되짚을 수 없거나, 그 커밋과
  이번 커밋 사이에 `backend-kotlin`이 바뀌었을 때.

### 띄운 뒤 확인하는 것

`up --wait`만으로는 모자라다 — `backend-worker`에는 healthcheck가 없어 프로세스가 뜬
순간 `--wait`가 만족된다. 반대로 `up --wait`는 이 배포가 바꾸지 않은 서비스(`postgres`,
`postgres-backup`)가 healthy가 아니어도 실패한다. 그래서 **`up`의 성공 여부와 상관없이**
바꿔 띄운 서비스마다 아래를 확인하고, 둘을 합쳐 판정한다.

- `all`은 확인 전에 `EASYDOC_DEPLOY_SETTLE_SECONDS`(기본 20)초를 기다려 Spring이 실패할
  시간을 준다.
- 바뀐 서비스의 **모든** 컨테이너가 기대한 이미지로, `running` 상태이며, 다시 뜨기를
  되풀이하고 있지 않을 것(`State.Restarting`이 false, `RestartCount`가 0). 여기서 보는
  목록은 `compose ps -q <서비스>`라 끝나지 않은 일회성 `compose run` 컨테이너(옛 이미지로
  남아 있을 수 있다)는 끼지 않는다.
- healthcheck가 있는 서비스(`backend-api`)는 health가 `healthy`일 것. `starting`과
  `unhealthy`는 실패로 본다 — `all`에서 `up --wait`가 실패하는 가장 흔한 이유가
  `backend-api`가 끝내 healthy가 되지 않는 것이기 때문이다. healthcheck가 없는
  서비스(`frontend`, `backend-worker`)는 `none`으로 나오고 그대로 통과한다.
- 프런트는 서버 자신이 `compose port frontend 80`으로 주소를 얻어 `/`를 요청해 200인지 본다
  (프록시를 타지 않고, 한 번에 10초를 넘기지 않는다).

**「확인 통과」는 딱 이 다섯 가지다** — 기대한 이미지, `running`, 되풀이 재시작 없음,
healthcheck가 있으면 `healthy`, 그리고 프런트가 `/`에 응답. 그 이상(변환이 실제로 되는지,
DB 마이그레이션이 올라갔는지)은 보지 않는다.

판정은 이렇다.

| `up` | 확인 | 결과 |
| --- | --- | --- |
| 성공 | 통과 | 배포 성공 |
| 성공 | 실패 | 실패. 아래 「되돌리기」의 판단표를 탄다 |
| 실패 | 실패 | 실패. 아래 「되돌리기」의 판단표를 탄다 |
| 실패 | 통과 | 실패로 끝내되 **되돌리지 않는다**. 바꾼 서비스는 위 다섯 가지를 모두 만족한다. `all`이면 이 배포가 바꾸지 않은 서비스(`postgres`, `postgres-backup`)가 준비되지 않은 것이므로 로그의 상태 표에서 찾아 §5로 고친다. `frontend` 범위는 `--no-deps frontend`라 프런트만 기다리므로 다른 서비스 탓이 아니다 — compose가 무엇을 실패로 봤는지 상태 표와 로그로 본다 |

### GitHub에 넣을 값

Settings > Environments에서 `production` 환경을 만들고 **그 환경의 Secret**으로 넣는다.
환경에는 Required reviewers(운영자 본인)와 Deployment branches `main`만을 걸어 둔다.

서버 주소·계정·경로는 이 문서 머리말이 이미 공개하고 있으므로 Secret 이 그 사실을 숨기지는
않는다. Secret 으로 두는 이유는 두 가지다. **Actions 로그에 그 값이 그대로 찍히지
않고(`***`로 가려진다)**, 서버를 옮기거나 계정을 바꿀 때 **커밋 없이** 값을 고칠 수 있다.

| Secret | 값 |
| :--- | :--- |
| `DEPLOY_SSH_KEY` | 이 배포 전용으로 새로 만든 개인키 전체(`ssh-keygen -t ed25519 -N '' -f easydoc-deploy`의 `easydoc-deploy` 내용). 평소 쓰는 키도, 같은 서버에 있는 goyostudio의 배포 키도 재사용하지 않는다 — 키 하나가 두 서비스의 배포 권한이 되지 않게 한다 |
| `DEPLOY_KNOWN_HOSTS` | 서버의 호스트 키. `ssh-keyscan <서버>`의 출력을, 서버에서 `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`로 본 지문과 맞춰 본 뒤 넣는다 |
| `DEPLOY_HOST` | 서버 주소. `ssh-keyscan`에 적은 것과 글자 그대로 같아야 한다 |
| `DEPLOY_USER` | 배포 계정 이름 |
| `DEPLOY_PATH` | 서버의 배포 폴더 절대 경로(`.env`가 있는, 지금 서비스를 띄운 그 폴더) |
| `DEPLOY_PORT` | 선택. SSH 포트(비우면 22) |

### 서버에 필요한 것

- 배포 계정이 `docker` 그룹에 속하고(사실상 root 권한이므로 이 용도로만 쓴다) `DEPLOY_PATH`
  폴더와 `.env`를 쓸 수 있어야 한다. `~/.ssh/authorized_keys`에 위 키의 공개키
  (`easydoc-deploy.pub`)를 **`restrict` 옵션과 함께** 넣는다.

  ```text
  restrict ssh-ed25519 AAAA… easydoc-deploy
  ```

  `restrict`는 포트 포워딩·에이전트 포워딩·X11·TTY·`~/.ssh/rc`를 모두 끈다. 이 키로 할 일은
  명령 실행뿐이라 그 밖은 필요 없다. 명령 자체를 `command="…"`로 묶지는 **못한다** — 이
  워크플로는 같은 키로 `bash -s`(스크립트를 표준입력으로)와 `docker load`(이미지를
  표준입력으로) 두 가지를 실행하기 때문이다. 즉 이 키를 가진 쪽은 그 계정의 셸을 그대로 쓸 수
  있다(그리고 `docker` 그룹이므로 사실상 root다) — 그래서 배포 전용 키이고, Secret 밖으로
  내보내지 않는다.
- SSH 포트가 GitHub 러너에서 닿아야 한다. 러너의 IP는 고정이 아니므로, SSH를 특정 IP에만
  열어 둔 서버에서는 이 워크플로를 쓸 수 없다.
- `DEPLOY_PATH`는 이 저장소를 받은 폴더이고(`origin`이 GitHub, 고친 파일 없음) 그 폴더에서
  스택이 이미 떠 있어야 한다. 폴더 이름이 compose 프로젝트 이름이라 다른 폴더를 적으면 빈 DB
  볼륨이 새로 생기므로, 스크립트는 그 폴더의 `frontend` 컨테이너가 없으면 거절한다.
- 서버에서 `github.com`으로 나가는 접속(`git fetch`)이 돼야 한다.

### 지금 설정(2026-12-30 기준)

- `production` 환경이 있고 Required reviewers는 운영자 본인, Deployment branches는 `main`뿐이다.
- `DEPLOY_HOST`는 `easydoc.kr`이다(머리말의 이름 풀림 주의사항은 GitHub 러너에는 해당하지
  않는다 — 가로채는 hosts 항목은 빌드 호스트 쪽 이야기다).
- `DEPLOY_KNOWN_HOSTS`에는 `easydoc.kr`과 공개 IP 두 이름에 대한 ed25519 호스트 키를 넣어 두었다.
- `DEPLOY_PORT`는 넣지 않았다(22).
- 서버의 `~/.ssh/authorized_keys`에 `restrict`가 붙은 `easydoc-deploy` 줄이 있다.
- 개인키는 GitHub Secret 안에만 있다(빌드 호스트에도, 서버에도 사본을 두지 않았다).

### 실행

Actions > 배포 > Run workflow에서 브랜치는 `main` 그대로 두고, 배포할 커밋(`main`이나 SHA),
범위(`all`·`frontend`), 확인 칸에 `easydoc.kr`을 적는다.

- **`frontend`** — 프런트 컨테이너 하나만 다시 만든다(`up -d --no-build --no-deps --wait
  frontend`). 백엔드는 건드리지 않고 DB 덤프도 뜨지 않는다. 배포된 백엔드 이미지 이후로
  `backend-kotlin`이 바뀐 커밋이거나 `backend-api`가 떠 있지 않으면 거절하고 `all`로
  실행하라고 알린다(위 「preflight 가 거절하는 것」).
- **`all`** — 먼저 DB 덤프를 뜨고(아래) `--no-deps` 없이 다시 띄운다. compose 는 이미지나
  설정이 바뀐 서비스만 다시 만들므로 보통 `backend-api`·`backend-worker`·`frontend` 셋이
  바뀐다(`postgres`와 `postgres-backup`은 `.env`를 읽지 않아 그대로 남는다). `backend-api`가
  다시 뜨는 1분 남짓 API가 끊긴다. **`backend-worker`도 함께 다시 뜨므로 그때 돌고 있던
  변환은 끊긴다** — 진행 중인 변환이 없을 때 돌린다. 백엔드 코드·마이그레이션·설정이 바뀐
  배포는 `all`이다. `postgres-backup`이 돌고 있지 않으면 시작하지 않는다(덤프를 뜰 수 없다).

덤프는 돌고 있는 백업 컨테이너의 입구를 그대로 쓴다
(`docker compose … exec -T postgres-backup /bin/sh /usr/local/bin/easydoc-postgres-backup once`).
평소 백업과 같은 이름으로 `POSTGRES_BACKUP_DIR`(`backups/postgres/`)에 쌓이고 공개된 7일
보존 규칙을 그대로 따른다. 덤프가 실패하면 아무것도 바꾸지 않고 멈춘다.

### 서버에서 바뀌는 것

- `.env`의 `BACKEND_IMAGE`·`FRONTEND_IMAGE` 두 줄만 바뀐다(`frontend`면 한 줄). 다른 줄은
  글자 그대로 남는다.
- **`frontend` 범위로 돌려도 `.env`는 바뀐다.** `compose.yml`의 `env_file: .env`가 백엔드
  서비스에 그 파일을 먹이므로, 그 뒤에 서버에서 맨 `docker compose … up -d`를 치면
  `backend-api`와 `backend-worker`가 함께 다시 만들어진다(API가 잠깐 끊긴다). 프런트만
  건드리려면 아래 수동 대안의 `--no-deps` 형태를 쓴다.
- 저장소가 그 커밋의 **detached HEAD**가 된다. 나중에 서버에서 손으로 `git pull`을 하려면
  `git switch main`을 먼저 한다.
- 배포한 저장소(`easy-doc-frontend`, `all`이면 `easy-doc-backend`)의 옛 태그를 지운다 —
  새 태그와 **방금까지 돌던 이미지** 하나는 남긴다. 다른 저장소
  (`easy-doc-postgres-backup`, `pgvector/pgvector`)와 이름을 잃은 `<none>` 태그는 건드리지
  않는다. **실패로 끝난 실행은 그때 실어 둔 태그를 그대로 남긴다**(정리는 성공한 배포에서만
  한다) — 다음 성공한 배포가 그 태그들을 함께 지운다.
- 배포한 커밋에서 `ops/postgres-backup.sh`가 바뀌었으면 `postgres-backup`을 다시 띄운다 —
  그 파일은 파일 하나로 bind mount 돼 있어서 `git checkout`이 inode를 바꿔도 컨테이너가 옛
  내용을 계속 보기 때문이다.

### 되돌리기

- 「띄운 뒤 확인하는 것」이 **어긋나면**(위 판정표의 2·3행 — 기대한 이미지가 아니거나,
  `running`이 아니거나, 되풀이해 다시 뜨거나, `backend-api`가 `healthy`가 아니거나, 프런트가
  `/`에 응답하지 않으면) 스크립트가 **배포 전 커밋(브랜치에 있었으면 그 브랜치)과 직전
  이미지로 스스로 되돌린다.** 되돌린 뒤에는 **이전 이미지를 기대값 삼아 같은 확인을 다시
  돌려**, 복구된 상태가 그 다섯 가지를 만족하는지 아니면 되돌리고도 어긋나 있는지를 로그에
  적는다. 어느 쪽이든 실행은 실패로 끝난다.
- 다음 세 경우에는 되돌리지 않고 멈춘다. 그때 서버의 `.env`와 커밋은 **새 것 그대로** 남는다.
  1. 바꾼 서비스는 확인을 통과했는데 `up --wait`가 실패한 경우(판정표 4행). 바꾼 서비스가
     「통과」했다는 것은 위 다섯 가지뿐이라는 점에 유의한다 — 그 이상은 서버에서 직접 본다.
  2. 이번 배포가 **Flyway migration을 더하거나 고친 경우**(이름만 바꾼 것도 Flyway에는 새
     migration이다). 또는 배포된 백엔드 이미지가 어느 커밋인지 태그에서 되짚을 수 없는 경우.
     스키마가 이미 올라갔으면 옛 이미지는 뜨지 않는다. migration 파일이 **지워지기만** 한
     배포(옛 커밋으로 되돌리는 경우)는 그대로 되돌린다 — 돌아갈 이미지가 스키마가 더 올라간
     쪽이기 때문이다.
  3. 같은 태그를 다시 배포하다 확인에 실패한 경우. `docker load`가 그 태그의 내용을 덮어써서
     돌아갈 이전 이미지가 남아 있지 않다. 반대로 **같은 태그를 다시 배포해 성공하면 지우는
     이미지도 없다** — 새 태그와 방금까지 돌던 이미지가 같은 것이라 정리 대상이 비어 있다.
- 뜬 뒤에 되돌리려면 **같은 워크플로를 이전 머지 커밋의 SHA로 다시 실행한다**. 러너가 그
  커밋에서 이미지를 다시 만들므로 서버에 옛 이미지가 남아 있지 않아도 된다.
- **그 사이에 마이그레이션이 적용됐으면 옛 이미지는 뜨지 않는다. 워크플로는 DB를 복원하지
  않는다.** 덤프는 서버의 `POSTGRES_BACKUP_DIR`(`backups/postgres/`, `latest.dump`가 최신
  성공본)에 있고, 복원은 운영자가 직접 한다 —
  [`docs/pilot-runbook.md`](pilot-runbook.md) 「PostgreSQL 영속성과 백업」의 `pg_restore`
  절차가 그 방법이며, 그 문서가 적은 대로 **운영 DB 복구는 쓰기를 멈추고 별도 보존본을 만든
  뒤에 하는 파괴적 절차다**(`docker compose down -v`는 쓰지 않는다). 이 서버는 원격 백업이
  꺼져 있어 복구에 쓸 수 있는 것은 이 서버의 덤프뿐이다(§12).
- **GitHub를 쓸 수 없을 때**는 서버에서 직접 한다. 세 파일 묶음(§5.1)으로.

  ```bash
  cd ~/project/easy-doc
  COMPOSE="-f compose.yml -f compose.pilot.yml -f compose.production.yml"
  git checkout --detach <이전 커밋>
  # .env의 BACKEND_IMAGE·FRONTEND_IMAGE를 서버에 남아 있는 이전 태그로 바꾼다
  docker compose $COMPOSE config --quiet
  docker compose $COMPOSE up -d --no-build --wait              # 백엔드까지 되돌릴 때
  docker compose $COMPOSE up -d --no-build --no-deps --wait frontend   # 프런트만 되돌릴 때
  ```

  **`.env`를 고친 뒤에는 맨 `up -d`가 백엔드도 다시 만든다**(`env_file: .env`). 프런트만
  바꾸는 것이 목적이면 반드시 `--no-deps … frontend` 쪽을 쓴다.

- **이 방식을 끄려면** `production` 환경의 Secret을 지우고 서버의 `authorized_keys`에서 그
  공개키를 뺀다. 그러면 §3 + §5의 수동 경로만 남는다.
- 실행을 중간에 취소하거나 45분을 넘기면 서버의 `.env`와 커밋이 바뀐 채 남을 수 있다.
  서버에서 `docker compose $COMPOSE ps`로 상태를 보고 다시 실행한다.

### 이 워크플로가 하지 않는 것

- **백업 이미지(`easy-doc-postgres-backup`)를 빌드·전송하지 않는다.**
  `ops/postgres-backup.Dockerfile`이 바뀐 커밋을 배포하면 그 사실만 알리므로, §3의 백업 이미지
  절차를 따로 따른다.
- **`.env`의 다른 줄을 고치지 않는다.** 비밀값·기능 플래그·메모리 상한 변경은 서버에서
  운영자가 직접 하고(§2), 프런트에 박히는 읽기 수준 플래그를 바꿨으면 그 뒤에 이 워크플로를
  한 번 더 돌려 이미지를 다시 만든다.
- **첫 기동을 하지 않는다.** 볼륨·데이터 이관·Apache는 §1~§5의 몫이다.
- **DB를 복원하지 않는다**(위 「되돌리기」).
