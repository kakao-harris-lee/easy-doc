package kr.easydoc.api.accesslog

import jakarta.servlet.http.HttpServletRequest

/**
 * 관리자 API 요청의 접속지 정보(IP) — 접속기록에 남기는 값. 클라이언트가 임의로 얹을 수
 * 있는 `X-Forwarded-For`가 아니라 `X-Real-IP`를 신뢰한다.
 *
 * 공개 배포에서 이 헤더는 리버스 프록시 **두 겹**을 거쳐 온다.
 *
 *  1. 바깥 TLS 프록시(`ops/nginx/easydoc.kr.conf` 또는 `ops/apache/easydoc.kr.conf`)가
 *     실제 TCP 상대 주소로 `X-Real-IP`를 **덮어쓴다**(nginx `proxy_set_header`, Apache
 *     `RequestHeader set`). 클라이언트가 보낸 값은 여기서 버려진다.
 *  2. 안쪽 `frontend/nginx.conf`가 `set_real_ip_from`(사설 대역) + `real_ip_header
 *     X-Real-IP`로 그 값을 자기 `$remote_addr`로 받아들이고, 뒷단으로 다시 `X-Real-IP`로
 *     붙인다. 신뢰 대역 밖에서 온 `X-Real-IP`는 무시된다.
 *
 * 그래서 보증의 경계는 "공개 클라이언트는 위조할 수 없다"다 — 바깥 프록시가 값을 덮어쓰고,
 * 안쪽 컨테이너 포트는 호스트 loopback(`127.0.0.1:3100`)에만 열려 있다. 반대로 **그 호스트
 * 안의 로컬 프로세스**는 3100에 직접 붙어 임의의 `X-Real-IP`를 보낼 수 있다(운영 서버는
 * 다른 서비스와 공유하는 호스트라 loopback이 신뢰 경계가 아니다). 즉 이 값은 외부 위조에
 * 대해서는 신뢰할 수 있고, 서버에 이미 접근 권한이 있는 주체에 대해서는 그렇지 않다.
 *
 * 헤더가 없으면(프록시를 거치지 않은 직접 접속 — 로컬 개발·테스트) `request.remoteAddr`로
 * 내려간다.
 */
object ClientIpResolver {
    private const val REAL_IP_HEADER = "X-Real-IP"

    fun resolve(request: HttpServletRequest): String = request.getHeader(REAL_IP_HEADER) ?: request.remoteAddr
}
