import { act, render } from '@testing-library/react'
import { StrictMode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { Reveal } from './Reveal'

interface ObserverStub {
  callback: IntersectionObserverCallback
  options: IntersectionObserverInit | undefined
  observe: ReturnType<typeof vi.fn>
  disconnect: ReturnType<typeof vi.fn>
}

/**
 * jsdom에는 IntersectionObserver가 없다. 콜백을 직접 부를 수 있도록 대역을 세우고
 * 만들어진 관찰자를 순서대로 돌려준다 — 등장 판단은 콜백 안에만 있기 때문이다.
 */
function stubIntersectionObserver(): ObserverStub[] {
  const observers: ObserverStub[] = []
  class FakeIntersectionObserver {
    readonly observe = vi.fn()
    readonly unobserve = vi.fn()
    readonly disconnect = vi.fn()

    constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
      observers.push({
        callback,
        options,
        observe: this.observe,
        disconnect: this.disconnect,
      })
    }
  }
  vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver)
  return observers
}

/** 관찰자 콜백이 받는 항목. 판단에 쓰는 두 값만 채우고 나머지는 쓰지 않는다. */
function entryAt({ isIntersecting, top }: { isIntersecting: boolean; top: number }) {
  return {
    isIntersecting,
    boundingClientRect: { top } as DOMRectReadOnly,
  } as IntersectionObserverEntry
}

function fire(observer: ObserverStub, entry: IntersectionObserverEntry): void {
  act(() => {
    observer.callback([entry], null as unknown as IntersectionObserver)
  })
}

/** 화면 아래(뷰포트 높이보다 아래)에 있는 블록. */
function belowFold(): IntersectionObserverEntry {
  return entryAt({ isIntersecting: false, top: window.innerHeight + 200 })
}

/** 블록 안의 링크에 Tab으로 닿은 것 — focusin은 버블되어 블록까지 올라온다. */
function focusChild(block: Element): void {
  act(() => {
    block.querySelector('a')!.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
  })
}

describe('Reveal', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('정적 렌더에는 숨김 상태를 찍지 않는다', () => {
    const html = renderToStaticMarkup(<Reveal>본문</Reveal>)

    expect(html).toContain('class="reveal"')
    expect(html).not.toContain('data-reveal')
    expect(html).toContain('본문')
  })

  it('화면 아래 블록은 숨겼다가 들어올 때 한 번만 보여 준다', () => {
    const observers = stubIntersectionObserver()
    const { container } = render(<Reveal>본문</Reveal>)
    const element = container.firstElementChild

    expect(observers).toHaveLength(1)
    const observer = observers[0]!
    expect(observer.options?.rootMargin).toBe('0px 0px -10% 0px')
    expect(observer.observe).toHaveBeenCalledWith(element)

    fire(observer, belowFold())
    expect(element).toHaveAttribute('data-reveal', 'pending')
    expect(observer.disconnect).not.toHaveBeenCalled()

    fire(observer, entryAt({ isIntersecting: true, top: 100 }))
    expect(element).toHaveAttribute('data-reveal', 'shown')
    expect(observer.disconnect).toHaveBeenCalled()
  })

  it('이미 화면 안에 있는 블록은 숨기지 않는다', () => {
    const observers = stubIntersectionObserver()
    const { container } = render(<Reveal>본문</Reveal>)

    fire(observers[0]!, entryAt({ isIntersecting: true, top: 80 }))

    expect(container.firstElementChild).not.toHaveAttribute('data-reveal')
    expect(observers[0]!.disconnect).toHaveBeenCalled()
  })

  it('위로 지나간 블록도 숨기지 않는다', () => {
    const observers = stubIntersectionObserver()
    const { container } = render(<Reveal>본문</Reveal>)

    fire(observers[0]!, entryAt({ isIntersecting: false, top: -400 }))

    expect(container.firstElementChild).not.toHaveAttribute('data-reveal')
    expect(observers[0]!.disconnect).toHaveBeenCalled()
  })

  it('pending 뒤에도 화면에 들어오기 전에는 숨김을 유지하고 계속 관찰한다', () => {
    const observers = stubIntersectionObserver()
    const { container } = render(<Reveal>본문</Reveal>)
    const observer = observers[0]!

    fire(observer, belowFold())
    fire(observer, belowFold())

    expect(container.firstElementChild).toHaveAttribute('data-reveal', 'pending')
    expect(observer.disconnect).not.toHaveBeenCalled()
  })

  it('언마운트하면 관찰을 끊는다', () => {
    const observers = stubIntersectionObserver()
    const { unmount } = render(<Reveal>본문</Reveal>)

    expect(observers[0]!.disconnect).not.toHaveBeenCalled()
    unmount()
    expect(observers[0]!.disconnect).toHaveBeenCalled()
  })

  it('StrictMode의 두 번 마운트에서도 pending에서 shown으로 간다', () => {
    const observers = stubIntersectionObserver()
    const { container } = render(
      <StrictMode>
        <Reveal>본문</Reveal>
      </StrictMode>,
    )
    // 개발 모드의 StrictMode는 effect를 한 번 되돌렸다 다시 건다 — 마지막 관찰자가 산 것이다.
    const observer = observers[observers.length - 1]!

    fire(observer, belowFold())
    expect(container.firstElementChild).toHaveAttribute('data-reveal', 'pending')

    fire(observer, entryAt({ isIntersecting: true, top: 100 }))
    expect(container.firstElementChild).toHaveAttribute('data-reveal', 'shown')
  })

  it('숨은 블록 안으로 포커스가 들어오면 전이 없이 바로 보여 준다', () => {
    const observers = stubIntersectionObserver()
    const { container } = render(
      <Reveal>
        <a href="/examples">예시 모두 보기</a>
      </Reveal>,
    )
    const element = container.firstElementChild!
    const observer = observers[0]!

    fire(observer, belowFold())
    expect(element).toHaveAttribute('data-reveal', 'pending')

    // 'shown'이 아니라 속성 제거다 — 페이드 중에는 포커스 링이 반투명하다(WCAG 2.4.7).
    focusChild(element)

    expect(element).not.toHaveAttribute('data-reveal')
    expect(observer.disconnect).toHaveBeenCalled()
  })

  it('숨기지 않은 블록에서는 포커스가 아무것도 바꾸지 않는다', () => {
    const observers = stubIntersectionObserver()
    const { container } = render(
      <Reveal>
        <a href="/examples">예시 모두 보기</a>
      </Reveal>,
    )
    const unarmed = container.firstElementChild!

    fire(observers[0]!, entryAt({ isIntersecting: true, top: 80 }))
    focusChild(unarmed)

    expect(unarmed).not.toHaveAttribute('data-reveal')
    expect(observers[0]!.disconnect).toHaveBeenCalledTimes(1)
  })

  it('등장 중인 블록에 포커스가 오면 남은 전이를 취소하고 즉시 선명해진다', () => {
    const observers = stubIntersectionObserver()
    const { container } = render(
      <Reveal>
        <a href="/examples">예시 모두 보기</a>
      </Reveal>,
    )
    const element = container.firstElementChild!
    const observer = observers[0]!

    fire(observer, belowFold())
    fire(observer, entryAt({ isIntersecting: true, top: 100 }))
    expect(element).toHaveAttribute('data-reveal', 'shown')

    // shown은 최대 520ms(+stagger) 페이드다 — 그 사이에 Tab이 닿으면 포커스 링이
    // 반투명하므로, 관찰이 끝난 뒤에도 focusin 감시는 남아 있어야 한다.
    focusChild(element)

    expect(element).not.toHaveAttribute('data-reveal')
  })

  it('움직임 줄이기를 켠 사용자에게는 관찰자를 만들지 않는다', () => {
    const observers = stubIntersectionObserver()
    vi.stubGlobal(
      'matchMedia',
      vi.fn((query: string) => ({ matches: query.includes('prefers-reduced-motion') })),
    )

    const { container } = render(<Reveal>본문</Reveal>)

    expect(observers).toHaveLength(0)
    expect(container.firstElementChild).not.toHaveAttribute('data-reveal')
  })

  it('IntersectionObserver가 없으면 관찰자를 만들지 않고 자식을 그대로 그린다', () => {
    // 대역을 먼저 세워 두고 지운다 — 그래야 «만들지 않았음»을 결과가 아니라 직접 잰다.
    const observers = stubIntersectionObserver()
    vi.stubGlobal('IntersectionObserver', undefined)

    const { container } = render(<Reveal>본문</Reveal>)

    expect(observers).toHaveLength(0)
    expect(container.firstElementChild).not.toHaveAttribute('data-reveal')
    expect(container).toHaveTextContent('본문')
  })

  it('stagger와 as, 나머지 props를 그대로 넘긴다', () => {
    const { container } = render(
      <Reveal as="section" stagger aria-labelledby="reveal-heading" className="landing-band">
        <h2 id="reveal-heading">제목</h2>
      </Reveal>,
    )
    const element = container.firstElementChild!

    expect(element.tagName).toBe('SECTION')
    expect(element).toHaveClass('reveal', 'reveal-stagger', 'landing-band')
    expect(element).toHaveAttribute('aria-labelledby', 'reveal-heading')
  })

  it('stagger를 주지 않으면 reveal-stagger를 붙이지 않는다', () => {
    const { container } = render(<Reveal>본문</Reveal>)

    expect(container.firstElementChild).toHaveClass('reveal')
    expect(container.firstElementChild).not.toHaveClass('reveal-stagger')
  })
})
