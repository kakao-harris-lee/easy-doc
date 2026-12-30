import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it } from 'vitest'

import { COMPANY_INFO } from '../config/company'
import { DRAFT_NOTICE, SERVICE_DEFINITION } from '../content/identity'
import { TARGET_PLANS } from '../content/plans/targetPlans'
import { LandingPage } from './LandingPage'

function renderLanding() {
  return render(
    <MemoryRouter>
      <LandingPage />
    </MemoryRouter>,
  )
}

describe('랜딩 화면', () => {
  it('누구를 위한 도구인지 제목과 정체성 문장으로 보여 준다', () => {
    renderLanding()

    expect(
      screen.getByRole('heading', {
        name: '어려운 글을 누구나 읽기 쉬운 글로',
        level: 1,
      }),
    ).toBeInTheDocument()
    expect(screen.getByText(SERVICE_DEFINITION)).toBeInTheDocument()
  })

  it('랜딩 제목과 설명에 공통 반응형 규칙을 적용한다', () => {
    renderLanding()

    expect(screen.getByRole('heading', { level: 1 })).toHaveClass('page-title')
    expect(screen.getByText(SERVICE_DEFINITION)).toHaveClass('body-copy')
    expect(screen.getByRole('heading', { name: '문서 예시 살펴보기', level: 2 })).toHaveClass(
      'section-title',
    )
  })

  it('필라인 참조의 랜딩 전용 스코프와 pill 행동을 적용한다', () => {
    const { container } = renderLanding()

    expect(container.querySelector('.landing-root')).not.toBeNull()
    expect(screen.getByRole('heading', { level: 1 })).toHaveClass(
      'page-title',
      'landing-hero-title',
    )
    expect(screen.getByRole('link', { name: '무료로 체험하기' })).toHaveClass(
      'landing-btn',
      'landing-btn-primary',
    )
    expect(screen.getByRole('link', { name: '이용 가이드 보기' })).toHaveClass(
      'landing-btn',
      'landing-btn-outline',
    )
  })

  it('장식용 일러스트와 반복되는 라벨을 두지 않는다', () => {
    const { container } = renderLanding()

    expect(screen.queryAllByRole('img')).toHaveLength(0)
    expect(container.querySelector('.landing-glow')).toBeNull()
    expect(container.textContent).not.toContain('쉬운 글 변환 AI')
    expect(container.textContent).not.toContain('이 서비스가 하는 일')
    expect(container.textContent).not.toContain('월 정기결제 상품 안내')
    expect(container.textContent).not.toContain('일상부터 학습과 업무까지')
  })

  it('첫 화면이 바꾸기 전후 예시를 직접 보여 준다', () => {
    const { container } = renderLanding()
    const hero = container.querySelector('header')!

    const example = within(hero).getByRole('region', { name: '뜻은 그대로, 문장은 쉽게' })
    expect(example).toHaveClass('landing-card')
    expect(
      within(example).getByRole('heading', { name: '뜻은 그대로, 문장은 쉽게', level: 2 }),
    ).toBeInTheDocument()

    // 문장이 인라인 요소로 쪼개져 있으므로 요소 전체의 텍스트로 본다.
    const figures = example.querySelectorAll('figure')
    expect(figures).toHaveLength(2)
    expect(figures[0]).toHaveTextContent(
      '행사 참여를 희망하는 경우 신청 기한 내에 온라인 신청서를 제출하여야 합니다.',
    )
    // 바꾸기 전 면은 검수 화면의 원문 패널과 같은 토큰을 쓴다 — 다크에서도 카드와 갈린다.
    expect(figures[0]).toHaveClass('bg-secondary')
    expect(figures[1]).toHaveTextContent(
      '행사에 참여하려면 신청 기간 안에 온라인 신청서를 보내세요.',
    )
  })

  it('라임은 제목 한 구절과 바꾼 낱말에만 쓰는 형광펜이다', () => {
    const { container } = renderLanding()

    const draft = screen.getByText('쉬운 글 초안').closest('figure')!
    const highlighted = Array.from(draft.querySelectorAll('.landing-highlight'))
    expect(highlighted.map((word) => word.textContent)).toEqual([
      '참여하려면',
      '기간 안에',
      '보내세요',
    ])
    // 바꾼 낱말은 장식 span 이 아니라 <mark> 다 — 낭독기도 강조로 읽는다.
    highlighted.forEach((word) => {
      expect(word.tagName).toBe('MARK')
    })
    // 제목 한 구절 + 바꾼 낱말 셋. 그 밖에는 라임을 쓰지 않는다.
    expect(container.querySelectorAll('.landing-highlight')).toHaveLength(4)
  })

  it('초안 경고는 예시 바로 아래에서 주황 아이콘과 기본 본문색을 쓴다', () => {
    const { container } = renderLanding()
    const hero = container.querySelector('header')!

    const notice = within(hero).getByRole('note')
    expect(notice).toHaveTextContent(DRAFT_NOTICE)
    expect(notice).toHaveClass('notice-warning')
    expect(notice).not.toHaveClass('text-warning')
    expect(notice.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
  })

  it('어떤 문서를 넣고 넣지 않는지 문서 예시 구역 안에서 칩으로 보여 준다', () => {
    renderLanding()

    const examples = screen.getByRole('region', { name: '문서 예시 살펴보기' })
    const fitHeading = within(examples).getByRole('heading', {
      name: '이런 문서에 맞습니다',
      level: 3,
    })
    const skipHeading = within(examples).getByRole('heading', {
      name: '이런 문서는 넣지 마세요',
      level: 3,
    })
    const fitList = fitHeading.nextElementSibling as HTMLElement
    const skipList = skipHeading.nextElementSibling as HTMLElement

    expect(within(fitList).getByText('학교 가정통신문')).toBeInTheDocument()
    expect(within(fitList).getByText('서비스 이용 안내')).toBeInTheDocument()
    expect(within(fitList).getByText('제품 설명')).toBeInTheDocument()
    expect(within(fitList).getByText('행사 공지')).toBeInTheDocument()
    expect(within(skipList).getByText('개인정보가 담긴 글')).toBeInTheDocument()
    expect(within(skipList).getByText('외부에 공개하지 않는 내부 문서')).toBeInTheDocument()
    expect(screen.queryByText('원문 없이 새로 쓸 글')).not.toBeInTheDocument()

    expect(
      within(examples).getByText('원문에 있는 내용만 쉬운 글로 바꾸는 것이 목표입니다.'),
    ).toBeInTheDocument()
  })

  it('문서 작업 흐름은 세 단계와 형식 안내 한 문장이다', () => {
    renderLanding()

    const workflow = screen.getByRole('region', { name: '넣고, 고치고, 내려받기' })
    const steps = within(within(workflow).getByRole('list')).getAllByRole('listitem')
    expect(steps).toHaveLength(3)
    expect(workflow).not.toHaveClass('shadow-card')
    expect(
      within(workflow).getByText(
        'DOCX·HWPX도 줄바꿈·표·쪽 배치가 달라질 수 있고, PDF는 원본 서식을 유지하지 않습니다.',
      ),
    ).toBeInTheDocument()
    expect(within(workflow).queryByText(/구형 HWP·DOC는/)).not.toBeInTheDocument()

    const numerals = workflow.querySelectorAll('.landing-band-step')
    expect(Array.from(numerals).map((numeral) => numeral.textContent)).toEqual(['1', '2', '3'])
  })

  it('첫 화면은 체험과 예시로, 마지막 구역은 가입과 이용 가이드로 보낸다', () => {
    const { container } = renderLanding()
    const article = screen.getByRole('article')
    const hero = container.querySelector('header')!
    const examples = screen.getByRole('region', { name: '문서 예시 살펴보기' })
    const workflow = screen.getByRole('region', { name: '넣고, 고치고, 내려받기' })
    const plans = screen.getByRole('region', { name: '월 정기결제 플랜' })
    const finalActions = screen.getByRole('region', { name: '내 문서를 쉬운 글로 바꿔 보세요' })

    expect(Array.from(article.children)).toEqual([hero, examples, workflow, plans, finalActions])
    expect(within(hero).getByRole('link', { name: '무료로 체험하기' })).toHaveAttribute(
      'href',
      '/signup',
    )
    expect(within(hero).getByRole('link', { name: '문서 예시 보기' })).toHaveAttribute(
      'href',
      '/examples',
    )
    expect(within(examples).getByRole('link', { name: '예시 모두 보기' })).toHaveAttribute(
      'href',
      '/examples',
    )
    expect(within(finalActions).getByRole('link', { name: '무료로 시작하기' })).toHaveAttribute(
      'href',
      '/signup',
    )
    expect(within(finalActions).getByRole('link', { name: '이용 가이드 보기' })).toHaveAttribute(
      'href',
      '/guide',
    )
    expect(finalActions).not.toHaveClass('bg-accent')
  })

  it('공개 요금 안내가 세 플랜의 실제 가격표와 이용 조건을 보여 준다', () => {
    renderLanding()

    const section = screen.getByRole('region', { name: '월 정기결제 플랜' })
    const table = within(section).getByRole('list', { name: '월 정기결제 플랜 가격' })
    const cards = within(table).getAllByRole('listitem')
    expect(table).toHaveClass('landing-card')
    expect(cards).toHaveLength(3)
    expect(TARGET_PLANS.map((plan) => plan.id)).toEqual(['start', 'basic', 'pro'])
    TARGET_PLANS.forEach((plan, index) => {
      const card = cards[index]
      expect(card).toHaveTextContent(plan.name)
      expect(card).toHaveTextContent(plan.audience)
      expect(card).toHaveTextContent(plan.monthlyPriceLabel)
      expect(card).toHaveTextContent(`월 ${plan.monthlyCredits.toLocaleString('ko-KR')}크레딧`)
      expect(card).toHaveTextContent(plan.sourceCharacters)
      expect(card).toHaveTextContent(plan.pageEquivalent)
    })

    // 기능은 세 플랜이 같다 — 카드마다 반복하지 않고 공통 목록 한 번만 적는다.
    TARGET_PLANS[0]?.features.forEach((feature) => {
      expect(section).toHaveTextContent(feature.label)
    })
    expect(
      within(section).getByRole('heading', { name: '세 플랜 공통 기능', level: 3 }),
    ).toBeInTheDocument()
    expect(
      within(section).getByRole('heading', { name: '이용 조건', level: 3 }),
    ).toBeInTheDocument()
    expect(section).toHaveTextContent('결제 승인일부터 한 달')
    expect(section).toHaveTextContent('매월 자동 결제')
    expect(section).toHaveTextContent('플랜·사용량 화면에서 구독 갱신 중단')
    expect(section).not.toHaveTextContent('환불 문의')
    expect(screen.queryByRole('link', { name: COMPANY_INFO.supportEmail })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: '이용약관' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: '구독 안내 보기' })).not.toBeInTheDocument()
    expect(
      screen.queryByText('결제 가능 여부와 이용 시작은 플랜·사용량 화면에서 확인하세요.'),
    ).not.toBeInTheDocument()
    expect(screen.queryByText('로그인 후 확인할 수 있습니다.')).not.toBeInTheDocument()
  })

  it('스크롤 등장 블록을 표시하되 첫 렌더에는 숨김 상태를 찍지 않는다', () => {
    const { container } = renderLanding()

    const examples = screen.getByRole('region', { name: '문서 예시 살펴보기' })
    const workflow = screen.getByRole('region', { name: '넣고, 고치고, 내려받기' })
    const finalActions = screen.getByRole('region', { name: '내 문서를 쉬운 글로 바꿔 보세요' })

    // 밴드와 마무리 구역은 통째로 한 덩어리로 떠오른다.
    expect(workflow).toHaveClass('reveal')
    expect(finalActions).toHaveClass('reveal')

    // 목록 안쪽은 항목이 차례로 떠오른다.
    expect(within(workflow).getByRole('list')).toHaveClass('reveal', 'reveal-stagger')
    const exampleCards = within(examples).getAllByRole('list')[0]!
    expect(within(exampleCards).getAllByRole('listitem').length).toBeGreaterThan(1)
    expect(exampleCards).toHaveClass('reveal', 'reveal-stagger')

    // 요금표는 빈 카드 테두리가 먼저 보이지 않도록 한 덩어리로만 떠오른다.
    const priceTable = screen.getByRole('list', { name: '월 정기결제 플랜 가격' })
    expect(priceTable).toHaveClass('reveal')
    expect(priceTable).not.toHaveClass('reveal-stagger')

    // 히어로 제목은 첫 화면에 있으므로 등장 대상이 아니다.
    expect(screen.getByRole('heading', { level: 1 }).closest('.reveal')).toBeNull()

    // jsdom에는 IntersectionObserver가 없다 — 관찰자가 없으면 숨김 상태도 없다.
    expect(container.querySelectorAll('[data-reveal]')).toHaveLength(0)
  })

  it('줄이기 전의 긴 문구를 더는 쓰지 않는다', () => {
    const { container } = renderLanding()

    expect(container.textContent).not.toContain('가정통신문·고객 안내문·제품 설명 예시를')
    expect(container.textContent).not.toContain('쉬운 글 만들기부터 문서로 저장하기까지')
    expect(container.textContent).not.toContain('어려운 낱말의 쉬운 표현도 찾아볼 수 있습니다')
    expect(container.textContent).not.toContain('필요한 분량에 맞춰 고르세요')
  })

  it('경쟁 제품 이름이나 과장된 약속을 적지 않는다', () => {
    const { container } = renderLanding()

    // 요소 경계로 쪼개진 낱말도 잡으려고 textContent 를 통째로 본다.
    expect(container.textContent).not.toMatch(
      /ChatGPT|Gemini|완벽|자동 완성|한 번에|혁신|스마트|누구나 쉽게/,
    )
  })
})
