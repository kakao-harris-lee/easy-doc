import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { TermsPage } from './TermsPage'

describe('이용약관 화면', () => {
  it('원본(src/content/legal/terms-of-service.md)의 제목과 버전 문자열을 그린다', () => {
    render(<TermsPage />)

    // TSX에 문구를 옮기지 않았다는 증거 — 원본이 바뀌면 이 값도 같이 바뀐다.
    expect(screen.getByRole('heading', { name: '이용약관', level: 1 })).toBeInTheDocument()
    expect(screen.getByText('terms-2026-12-11')).toBeInTheDocument()
  })

  it('유료 조건의 검토일과 적용일 공고 조건을 보여준다', () => {
    render(<TermsPage />)

    expect(screen.getByText(/검토일: 2026-12-11/)).toBeInTheDocument()
    expect(screen.getByText(/시행일: 2026년 12월 11일/)).toBeInTheDocument()
    expect(screen.getByText(/유료 서비스 적용일: 2026년 11월 1일/)).toBeInTheDocument()
    expect(screen.queryByText(/출시 전 공고로 확정/)).not.toBeInTheDocument()
    expect(screen.queryByText(/확정 전에는 신규 실결제를 받지 않습니다/)).not.toBeInTheDocument()
    expect(screen.queryByText(/이 문서는 초안이며 아직 게시하지 않았다/)).not.toBeInTheDocument()
    expect(screen.queryByText(/확인 필요/)).not.toBeInTheDocument()
  })

  it('세 플랜의 가격·제공량과 플랜을 바꾸는 방법을 보여준다', () => {
    render(<TermsPage />)

    expect(
      screen.getByText(/Start는 월 99,000원에 50크레딧, Basic은 월 190,000원에 200크레딧/),
    ).toBeInTheDocument()
    expect(screen.getByText(/Pro는 월 599,000원에 1,000크레딧/)).toBeInTheDocument()
    expect(
      screen.getByText(/이용 기간 중에는 다른 플랜으로 바꿀 수 없으며/),
    ).toBeInTheDocument()
    expect(
      screen.getByText(/구독 갱신을 중단하고 이용 기간이 끝난 뒤 새 플랜을 결제/),
    ).toBeInTheDocument()
  })

  it('제9조의 해지·환불 기준을 구체적인 수치로 보여준다', () => {
    render(<TermsPage />)

    // 「고객 지원에서 확인합니다」로 끝나던 자리에 기준이 적혀 있어야 한다(terms-2026-11-17).
    expect(screen.getByText(/결제 승인일로부터 7일 이내/)).toBeInTheDocument()
    // 부분 환불의 분모는 플랜마다 다르다 — 50 을 박아 두지 않는다(terms-2026-12-11).
    expect(
      screen.getByText(/사용하지 않은 크레딧 ÷ 그 결제로 지급된 크레딧/),
    ).toBeInTheDocument()
    expect(screen.queryByText(/지급 크레딧 50/)).not.toBeInTheDocument()
    expect(screen.getByText(/10원 미만은 버립니다/)).toBeInTheDocument()
    expect(screen.getByText(/3영업일 이내에 결제한 카드의 승인을 취소/)).toBeInTheDocument()
    expect(screen.getByText(/플랜·사용량 화면/)).toBeInTheDocument()
    expect(screen.getByText(/구독 갱신 중단」 버튼/)).toBeInTheDocument()
    // 버튼이 사라지는 상태(갱신 실패)에서도 해지 경로가 남아 있어야 한다.
    expect(
      screen.getByText(/버튼이 보이지 않을 때는 제8항의 연락처로 해지를 요청/),
    ).toBeInTheDocument()
    // 크레딧 회수·구독 해지는 청약철회와 부분 환불 모두에 걸리므로 제8항에 둔다.
    expect(
      screen.getByText(/환불 시점에 남아 있는 크레딧은 회수하고 구독은 해지/),
    ).toBeInTheDocument()
  })

  it('부칙에 이번 판의 시행일과 사전 공고를 두지 않은 이유를 남긴다', () => {
    render(<TermsPage />)

    expect(
      screen.getByText(/이 약관\(terms-2026-12-11\)은 2026년 12월 11일부터 시행합니다/),
    ).toBeInTheDocument()
    expect(screen.getByText(/제15조 제1항의 사전 공고 기간을 두지 않았습니다/)).toBeInTheDocument()
    // 플랜별 동의 판의 적용 시작을 부칙에 남긴다 — Start 의 조건은 바뀌지 않았다.
    expect(screen.getByText(/이 약관의 Basic·Pro 유료 조건과/)).toBeInTheDocument()
    expect(
      screen.getByText(/동의 문구는 2026년 12월 11일부터 적용합니다/),
    ).toBeInTheDocument()
    expect(
      screen.getByText(/Start의 가격·제공량·환불 조건은 바뀌지 않았습니다/),
    ).toBeInTheDocument()
  })

  it('표(GFM)를 실제 table 요소로 렌더한다', () => {
    render(<TermsPage />)

    expect(screen.getAllByRole('table').length).toBeGreaterThan(0)
  })
})
