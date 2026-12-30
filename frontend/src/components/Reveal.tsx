import {
  useEffect,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type ElementType,
  type JSX,
} from 'react'

import { cn } from '../lib/utils'

/**
 * 화면(뷰포트) 아래쪽 10%는 등장 기준에서 뺀다 — 블록이 화면 끝에 1px 걸친 순간이 아니라
 * 실제로 읽기 시작할 때 떠오르게 한다.
 */
const REVEAL_ROOT_MARGIN = '0px 0px -10% 0px'

/** 움직임을 줄여 달라고 한 사용자에게는 아무것도 숨기지 않는다. */
const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

/**
 * `as`는 내장 태그 이름만 받는다 — ref를 넘기지 않는 함수 컴포넌트를 받으면 관찰할 요소를
 * 잡지 못해 등장 효과가 조용히 꺼진다. 타입으로 그 실수를 막는다.
 */
type RevealTag = keyof JSX.IntrinsicElements

type RevealOwnProps<T extends RevealTag> = {
  readonly as?: T
  readonly stagger?: boolean
  readonly className?: string
}

type RevealProps<T extends RevealTag> = RevealOwnProps<T> &
  Omit<ComponentPropsWithoutRef<T>, keyof RevealOwnProps<T>>

/**
 * 스크롤하며 떠오르는 블록.
 *
 * `data-reveal`의 초깃값은 없음이다 — 정적 프리렌더(`renderToStaticMarkup`)와 첫 클라이언트
 * 렌더에는 숨김 상태가 찍히지 않는다. 숨겨진 마크업이 프리렌더 HTML에 들어가면 JS 없는
 * 화면과 검색로봇에 본문이 보이지 않기 때문이다. 숨김은 첫 페인트 뒤, 아직 화면 아래에
 * 있는 블록에만 붙는다.
 *
 * 시간·거리 값은 CSS 변수(`.reveal`)에 있다. `stagger`는 자기 자신이 아니라 직계 자식을
 * 차례로 떠오르게 한다.
 */
export function Reveal<T extends RevealTag = 'div'>({
  as,
  stagger = false,
  className,
  ...rest
}: RevealProps<T>) {
  const Tag = (as ?? 'div') as ElementType
  const elementRef = useRef<HTMLElement | null>(null)
  const [state, setState] = useState<'pending' | 'shown' | undefined>(undefined)

  useEffect(() => {
    const element = elementRef.current
    if (element === null) {
      return
    }
    // jsdom과 구형 브라우저에는 관찰자가 없다 — 그때는 내용을 그대로 둔다.
    if (typeof IntersectionObserver === 'undefined') {
      return
    }
    if (
      typeof window.matchMedia === 'function' &&
      window.matchMedia(REDUCED_MOTION_QUERY).matches
    ) {
      return
    }

    let first = true
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1]
        if (entry === undefined) {
          return
        }
        if (first) {
          first = false
          // 관찰을 걸면 콜백이 곧바로 한 번 온다. 이미 보이거나 위로 지나간 블록을
          // 지금 숨기면 첫 페인트 뒤에 깜빡이므로, 그런 블록은 건드리지 않고 끝낸다.
          if (entry.isIntersecting || entry.boundingClientRect.top < window.innerHeight) {
            stopWatching()
            return
          }
          setState('pending')
          return
        }
        if (entry.isIntersecting) {
          // 한 번 등장하면 되돌아가지 않는다 — 오르내릴 때마다 사라지면 읽기를 방해한다.
          // 관찰만 끊고 focusin 감시는 남긴다: 여기서부터 최대 520ms(+stagger) 페이드가
          // 도는데, 그 사이에 Tab이 닿으면 포커스 링까지 반투명해지기 때문이다.
          setState('shown')
          observer.disconnect()
        }
      },
      { rootMargin: REVEAL_ROOT_MARGIN },
    )

    /**
     * 블록 안의 링크·버튼에 Tab으로 닿으면 그 자리에서 선명하게 보여 준다.
     *
     * `'shown'`으로 보내지 않는다 — 520ms(+stagger 지연) 페이드가 도는 동안 포커스 링이
     * 반투명해 WCAG 2.4.7(Focus Visible)을 어긴다. 속성을 떼면 숨김 규칙도 전이 규칙도
     * 걸리지 않아, 숨어 있던 블록은 전이 없이 보이고 이미 페이드 중이던 블록은 남은
     * 전이가 취소되며 즉시 선명해진다. `focusin`은 버블되므로 중첩된 Reveal
     * (밴드 section + 안쪽 ol)도 함께 열린다.
     */
    const showWithoutTransition = (): void => {
      setState(undefined)
      stopWatching()
    }

    /**
     * 관찰과 포커스 감시를 함께 끊는다. 여기까지 온 블록은 더 바뀔 일이 없다 —
     * 무장하지 않기로 한 블록, focusin으로 이미 선명해진 블록, 언마운트가 그렇다.
     * 등장(`'shown'`)은 여기에 들어오지 않는다: 페이드가 끝날 때까지 포커스를 받아야 한다.
     */
    const stopWatching = (): void => {
      observer.disconnect()
      element.removeEventListener('focusin', showWithoutTransition)
    }

    element.addEventListener('focusin', showWithoutTransition)
    observer.observe(element)
    return stopWatching
  }, [])

  return (
    <Tag
      {...rest}
      ref={elementRef}
      className={cn('reveal', stagger && 'reveal-stagger', className)}
      data-reveal={state}
    />
  )
}
