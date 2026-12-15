/** 스켈레톤 한 줄. 길이를 달리해 글줄처럼 보이게 한다. */
function Line({ width }: { width: string }) {
  return <span className="block h-3 rounded-full bg-muted" style={{ width }} />
}

/**
 * 다음 화면(검수)의 쉬운 글 결과 패널을 미리 보여주는 스켈레톤(§6.3).
 *
 * 진행 화면에서는 이 스켈레톤이 왼쪽 원문 패널과 같은 `lg:grid-cols-2` 그리드의
 * 오른쪽 칸을 채운다 — 검수 화면의 결과 패널과 같은 테두리·패딩·제목 행·본문 최소
 * 높이를 쓰므로, 완료 순간에 자리와 크기가 그대로 이어진다. 가짜 원문 칸은 만들지
 * 않는다 — 원문은 진행 중에도 실제 값이 왼쪽에 이미 있다.
 *
 * 두 가지 규칙을 지킨다.
 *
 * 1. **하나의 로딩 상태 이름만 낭독한다**(§11). 블록 하나하나가 읽히면 의미 없는 소리가
 *    수십 번 나므로, 바깥을 `role="img"`로 묶어 이름을 한 번만 준다 — `role="img"`는
 *    자식을 표현 전용으로 만들어 안쪽 블록이 따로 읽히지 않는다.
 * 2. **움직이지 않는다**(§12). 이 화면의 반복 모션은 진행 문장 옆 회전 표시 하나뿐이다.
 *    스켈레톤까지 깜빡이면 한 화면에 반복 모션이 둘이 된다.
 */
export function ResultSkeleton() {
  return (
    <div
      role="img"
      aria-label="검수 화면 미리보기입니다. 결과를 준비하고 있습니다."
      className="min-w-0 rounded-[12px] border-2 border-primary/40 bg-selection p-4 sm:p-5"
    >
      {/* 검수 화면 결과 패널의 제목 행과 같은 자리(제목 + 배지). */}
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="block h-3 w-28 rounded-full bg-muted-foreground/25" />
        <span className="block h-6 w-16 rounded-full bg-muted-foreground/25" />
      </div>
      {/* 본문 자리는 결과 편집기의 최소 높이(`.review-textarea`의 min-h-80)와 맞춘다. */}
      <div className="flex min-h-80 flex-col gap-3 rounded-[10px] border border-input bg-card p-4">
        <Line width="100%" />
        <Line width="92%" />
        <Line width="97%" />
        <Line width="70%" />
        <Line width="88%" />
        <Line width="45%" />
      </div>
    </div>
  )
}
