import type { ReadingLevel } from '../api/types'

/**
 * 변환 레벨 하나의 화면 표현.
 *
 * 레벨 번호(`name`)만으로는 의미를 추측하게 되므로 대상 학년(`audience`)을 항상 함께
 * 쓴다. 업로드의 선택지, 진행 화면, 결과 머리가 모두 이 정의 하나를 읽는다 — 같은
 * 레벨을 화면마다 다른 말로 부르면 사용자는 자기가 고른 것이 맞는지 확인할 수 없다.
 */
export interface ReadingLevelDefinition {
  value: ReadingLevel
  /** 짧은 이름. 예: `레벨 1` */
  name: string
  /** 대상 학년. 예: `초등 5~6학년` */
  audience: string
  /** 선택지 아래에 붙는 한 줄 설명. */
  description: string
}

const BY_VALUE: Record<ReadingLevel, ReadingLevelDefinition> = {
  middle_school: {
    value: 'middle_school',
    name: '레벨 1',
    audience: '중등',
    description: '익숙한 표현으로 핵심 내용을 쉽게 풀어 써요.',
  },
  grade_5_6: {
    value: 'grade_5_6',
    name: '레벨 2',
    audience: '초등 5~6학년',
    description: '어려운 말을 줄이고 문장을 짧게 나눠요.',
  },
  grade_3_4: {
    value: 'grade_3_4',
    name: '레벨 3',
    audience: '초등 3~4학년',
    description: '아주 쉬운 말로 풀고 필요한 설명을 덧붙여요.',
  },
}

/** 선택지에 나열하는 순서. 화면에 보이는 것만 걸러 쓰는 것은 부르는 쪽 몫이다. */
export const READING_LEVELS: readonly ReadingLevelDefinition[] = [
  BY_VALUE.middle_school,
  BY_VALUE.grade_5_6,
  BY_VALUE.grade_3_4,
]

export function readingLevelDefinition(level: ReadingLevel): ReadingLevelDefinition {
  return BY_VALUE[level]
}
