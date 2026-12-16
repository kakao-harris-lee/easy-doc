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
  it('누구를 위한 도구인지와 문서 변환 이미지를 보여 준다', () => {
    renderLanding()

    expect(
      screen.getByRole('heading', {
        name: '어려운 글을 누구나 읽기 쉬운 글로',
        level: 1,
      }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('img', {
        name: '복잡한 문서가 짧고 읽기 쉬운 문장으로 바뀌는 모습',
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

  it('초안 경고는 주황 아이콘과 기본 본문색을 사용한다', () => {
    renderLanding()

    const notice = screen.getByRole('note')
    expect(notice).toHaveTextContent(DRAFT_NOTICE)
    expect(notice).toHaveClass('notice-warning')
    expect(notice).not.toHaveClass('text-warning')
    expect(notice.querySelector('svg')).toHaveAttribute('aria-hidden', 'true')
  })

  it('어떤 문서를 넣고 넣지 않는지 칩으로 보여 준다', () => {
    renderLanding()

    expect(screen.getByRole('heading', { name: '일상부터 학습과 업무까지' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '이런 문서에 맞습니다' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: '이런 문서는 넣지 마세요' })).toBeInTheDocument()

    expect(screen.getByText('학교 가정통신문')).toBeInTheDocument()
    expect(screen.getByText('서비스 이용 안내')).toBeInTheDocument()
    expect(
      within(screen.getByRole('region', { name: '일상부터 학습과 업무까지' })).getByText(
        '제품 설명',
      ),
    ).toBeInTheDocument()
    expect(screen.getByText('개인정보가 담긴 글')).toBeInTheDocument()
    expect(screen.queryByText('원문 없이 새로 쓸 글')).not.toBeInTheDocument()
    expect(screen.getByText('외부에 공개하지 않는 내부 문서')).toBeInTheDocument()

    expect(
      screen.getByText('원문에 있는 내용만 쉬운 글로 바꾸는 것이 목표입니다.'),
    ).toBeInTheDocument()
  })

  it('변환 예시와 문서 작업 흐름을 보여 준다', () => {
    renderLanding()

    expect(screen.getByRole('heading', { name: '뜻은 그대로, 문장은 쉽게' })).toBeInTheDocument()
    expect(screen.getByText(/행사 참여를 희망하는 경우/)).toBeInTheDocument()
    expect(screen.getByText(/행사에 참여하려면 신청 기간 안에/)).toBeInTheDocument()
    expect(screen.getByText(/결과는 직접 확인하고 고칠 수 있습니다/)).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { name: '쉬운 글 만들기부터 문서로 저장하기까지' }),
    ).toBeInTheDocument()
  })

  it('핵심 예시만 라임 강조를 쓰고 설명 카드와 일러스트 번짐은 낮춘다', () => {
    const { container } = renderLanding()

    const example = screen.getByRole('region', { name: '뜻은 그대로, 문장은 쉽게' })
    const fit = screen.getByRole('region', { name: '일상부터 학습과 업무까지' })
    const workflow = screen.getByRole('region', {
      name: '쉬운 글 만들기부터 문서로 저장하기까지',
    })
    const simplified = screen.getByText(/행사에 참여하려면 신청 기간 안에/).closest('figure')

    expect(example).toHaveClass('landing-card')
    expect(example).not.toHaveClass('shadow-card')
    expect(fit).not.toHaveClass('shadow-card')
    expect(workflow).not.toHaveClass('shadow-card')
    expect(simplified).toHaveClass('landing-example-result')
    expect(simplified).not.toHaveClass('bg-selection')
    expect(container.querySelectorAll('.landing-glow')).toHaveLength(2)
    expect(container.querySelector('.landing-glow')).toHaveClass('landing-glow', 'blur-xl')
    expect(container.querySelector('.landing-glow')).not.toHaveClass('opacity-40')
    expect(container.querySelector('.landing-glow')).not.toHaveClass('blur-2xl')
  })

  it('첫 화면은 체험과 예시로, 마지막 구역은 가입과 이용 가이드로 보낸다', () => {
    const { container } = renderLanding()
    const article = screen.getByRole('article')
    const hero = container.querySelector('header')!
    const examples = screen.getByRole('region', { name: '문서 예시 살펴보기' })
    const finalActions = screen.getByRole('region', { name: '내 문서를 쉬운 글로 바꿔 보세요' })

    expect(article.firstElementChild).toBe(hero)
    expect(hero.nextElementSibling).toBe(examples)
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
    expect(
      within(examples).getByRole('heading', { name: '뜻은 그대로, 문장은 쉽게', level: 3 }),
    ).toBeVisible()
    expect(examples.nextElementSibling).toBe(
      screen.getByRole('region', { name: '쉬운 글 만들기부터 문서로 저장하기까지' }),
    )
    expect(article.lastElementChild).toBe(finalActions)
    expect(within(finalActions).getByRole('link', { name: '무료로 시작하기' })).toHaveAttribute(
      'href',
      '/signup',
    )
    expect(within(finalActions).getByRole('link', { name: '이용 가이드 보기' })).toHaveAttribute(
      'href',
      '/guide',
    )
  })

  it('공개 요금 안내가 세 플랜의 실제 가격표와 이용 조건을 보여 준다', () => {
    renderLanding()

    const section = screen.getByRole('region', { name: '월 정기결제 플랜' })
    const cards = within(
      within(section).getByRole('list', { name: '월 정기결제 플랜 가격' }),
    ).getAllByRole('listitem')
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

  it('경쟁 제품 이름이나 과장된 약속을 적지 않는다', () => {
    const { container } = renderLanding()

    // 요소 경계로 쪼개진 낱말도 잡으려고 textContent 를 통째로 본다.
    expect(container.textContent).not.toMatch(
      /ChatGPT|Gemini|완벽|자동 완성|한 번에|혁신|스마트|누구나 쉽게/,
    )
  })
})
