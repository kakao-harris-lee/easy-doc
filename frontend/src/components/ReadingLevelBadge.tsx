import type { ReadingLevel } from '../api/types'
import { readingLevelDefinition } from '../conversion/readingLevels'
import { Badge } from './ui/Badge'

interface ReadingLevelBadgeProps {
  /**
   * 표시할 레벨. 서버 응답도 라우터 state도 아직 없으면(기록 재진입의 첫 순간) `null`이다
   * — 그때 임의의 기본 레벨을 추정하지 않고 같은 높이의 「확인 중」 자리를 유지한다
   * (너비는 레벨마다 다르므로 높이만 맞춘다).
   */
  level: ReadingLevel | null
}

/**
 * 진행·결과 머리 아래 같은 자리에 놓이는 변환 레벨 요약.
 *
 * 사용자가 고른 레벨이 입력 화면에서 사라지지 않고 결과까지 이어진다는 것을 보여주는
 * 것이 목적이므로, 숫자만이 아니라 대상 학년까지 함께 적는다(변환 레벨 정의는
 * `conversion/readingLevels.ts` 한 곳이 정본이다).
 *
 * 별도의 live region을 만들지 않는다 — 진행 화면에는 이미 상태를 알리는
 * `role="status"`가 하나 있고, 레벨 교체는 사용자 행동에 대한 응답이 아니라 조회
 * 결과의 반영이다.
 */
export function ReadingLevelBadge({ level }: ReadingLevelBadgeProps) {
  if (level === null) {
    return (
      <Badge tone="neutral" withIcon={false} className="min-h-7">
        변환 레벨 · 확인 중
      </Badge>
    )
  }
  const definition = readingLevelDefinition(level)
  return (
    <Badge tone="neutral" withIcon={false} className="min-h-7">
      변환 레벨 · {definition.name} · {definition.audience}
    </Badge>
  )
}
