import { act, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ApiError, NETWORK_ERROR_STATUS, getConversion, getDocumentSource } from '../api/client'
import type { ReadingLevel } from '../api/types'
import { POLL_INTERVAL_MS, POLL_TIMEOUT_MS } from '../conversion/useConversionPolling'
import { conversion, documentSource, workspaceContext } from '../test/factories'
import { WorkspaceContext } from '../workspace/context'
import { ConversionPage } from './ConversionPage'

vi.mock('../api/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/client')>()),
  getConversion: vi.fn(),
  getDocumentSource: vi.fn(),
}))

/**
 * 화면을 연다.
 *
 * `state`는 **접수 직후에만** 실려 오는 라우터 state다(붙여넣기 원문 `sourceText`,
 * 생성 응답의 `readingLevel`). 파일로 올렸거나 기록에서 다시 들어왔거나 그냥 새로고침한
 * 경로를 재려면 이 값을 주지 않는다 — 그 세 경로가 옛 화면에서 왼쪽 패널이 비던 자리다.
 */
function renderPage(state?: { sourceText?: string; readingLevel?: ReadingLevel }) {
  return render(
    // 화면이 맥락으로 보여주는 작업 공간은 제공자에서 온다(§6.3).
    <WorkspaceContext.Provider value={workspaceContext()}>
      <MemoryRouter
        initialEntries={[
          {
            pathname: '/conversions/c1',
            state: state ?? null,
          },
        ]}
      >
        <Routes>
          <Route path="/conversions/:conversionId" element={<ConversionPage />} />
        </Routes>
      </MemoryRouter>
    </WorkspaceContext.Provider>,
  )
}

/** 단계 표시 한 줄을 상태 문구까지 함께 읽는다. */
function stage(label: string): HTMLElement {
  const item = screen.getAllByRole('listitem').find((li) => li.textContent?.includes(label))
  if (item === undefined) {
    throw new Error(`단계 표시에 "${label}"이(가) 없습니다`)
  }
  return item
}

/** 폴링 주기만큼 시간을 흘려보내고, 그 사이 오간 응답 처리까지 끝낸다. */
async function tick(times = 1) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * times)
  })
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.mocked(getConversion).mockReset()
  vi.mocked(getDocumentSource).mockReset()
  vi.mocked(getDocumentSource).mockResolvedValue(documentSource())
})

afterEach(() => {
  vi.useRealTimers()
})

describe('변환 폴링', () => {
  it('대기 → 처리 중 → 완료 순으로 화면이 바뀐다', async () => {
    vi.mocked(getConversion)
      .mockResolvedValueOnce(conversion({ status: 'pending', easy_text: null }))
      .mockResolvedValueOnce(conversion({ status: 'processing', easy_text: null }))
      .mockResolvedValue(conversion({ status: 'done' }))
    renderPage()

    // 첫 조회는 주기를 기다리지 않고 바로 나간다.
    await act(async () => {})
    expect(screen.getByRole('status')).toHaveTextContent('변환을 기다리고 있습니다')

    await tick()
    expect(screen.getByRole('status')).toHaveTextContent('쉬운 글로 바꾸고 있습니다')

    await tick()
    expect(screen.getByRole('heading', { name: '쉬운 글 확인' })).toBeInTheDocument()
  })

  it('실패하면 원인 → 보존된 것 → 다음 행동 순서로 보여준다', async () => {
    vi.mocked(getConversion).mockResolvedValue(
      conversion({ status: 'failed', easy_text: null, failure_code: 'LLMTruncatedError' }),
    )
    renderPage()

    await act(async () => {})
    expect(screen.getByRole('link', { name: '변환 기록 보기' })).toHaveClass(
      'min-h-11',
      'whitespace-normal',
    )

    // 원인은 이 화면의 유일한 alert다 — 조언까지 같은 문장에 붙이면 무엇이 일어났는지와
    // 무엇을 할지가 한 덩어리로 낭독된다(§6.3).
    expect(screen.getByRole('alert')).toHaveTextContent('문서가 길어 변환이 도중에 잘렸습니다')
    expect(screen.getByRole('alert')).not.toHaveTextContent('더 짧게 나눠 다시 올려 주세요')

    expect(screen.getByRole('heading', { name: '남아 있는 것' })).toBeInTheDocument()
    expect(screen.getByText(/이 변환은 변환 기록에 남아 있습니다/)).toBeInTheDocument()

    const next = screen.getByRole('heading', { name: '다음에 할 일' })
    expect(next).toBeInTheDocument()
    expect(screen.getByText(/더 짧게 나눠 다시 올려 주세요/)).toBeInTheDocument()
    expect(
      screen.getByRole('link', { name: /문서 다시 올리기|다른 문서 올리기/ }),
    ).toBeInTheDocument()
  })

  it('모르는 사유 코드는 일반 안내로 받고 코드 자체는 화면에 없다', async () => {
    vi.mocked(getConversion).mockResolvedValue(
      conversion({ status: 'failed', easy_text: null, failure_code: 'SomethingNew' }),
    )
    const view = renderPage()

    await act(async () => {})

    expect(screen.getByRole('alert')).toHaveTextContent('변환에 실패했습니다')
    // 사용자에게 의미 없는 내부 코드는 화면 어디에도 나오지 않는다(§6.3).
    expect(view.container.textContent).not.toContain('SomethingNew')
  })

  /**
   * 여기서 재는 것은 "완료 표시를 아끼는가"다.
   *
   * 서버는 `pending`·`processing`만 주고 그 안의 어디까지 진행됐는지는 알려주지 않는다.
   * 그런데 세 단계를 보여주는 화면은 진행률 막대처럼 앞 단계를 하나씩 채우고 싶어진다 —
   * 그 순간 화면은 서버가 말한 적 없는 사실을 단정하게 된다.
   * 이 테스트가 깨진다면 그 되돌림이 일어난 것이므로, 통과시키려고 기대값을 고치지 말고
   * 단계 표시를 되돌려라(ConversionStages의 주석 참고).
   */
  it('아직 이르지 않은 단계를 완료로 표시하지 않는다', async () => {
    vi.mocked(getConversion)
      .mockResolvedValueOnce(conversion({ status: 'pending', easy_text: null }))
      .mockResolvedValue(conversion({ status: 'processing', easy_text: null }))
    renderPage()

    await act(async () => {})
    // pending: 접수만 끝났고 그 뒤는 아직 시작조차 하지 않았다.
    expect(stage('문서 접수')).toHaveTextContent('완료')
    expect(stage('쉬운 글 변환')).not.toHaveTextContent('완료')
    expect(stage('검수 준비')).not.toHaveTextContent('완료')

    await tick()
    // processing: 일이 돌고 있다는 것만 알 뿐 어디까지 됐는지는 모른다 — 앞 단계를 완료로
    // 찍지 않고 '진행 중'으로 둔다.
    expect(stage('쉬운 글 변환')).toHaveTextContent('진행 중')
    expect(stage('검수 준비')).not.toHaveTextContent('완료')
  })

  it('오래 걸리면 실패가 아니라 기록으로 갈 행동을 준다', async () => {
    vi.mocked(getConversion).mockResolvedValue(conversion({ status: 'pending', easy_text: null }))
    renderPage()

    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_TIMEOUT_MS + POLL_INTERVAL_MS)
    })

    const notice = screen.getByRole('status')
    expect(notice).toHaveTextContent('예상보다 오래 걸리고 있습니다')
    // 실패가 아니므로 위험(빨강) 표시를 쓰지 않는다(§6.3).
    expect(screen.queryByRole('alert')).toBeNull()
    expect(notice.querySelector('.form-error, .field-error')).toBeNull()

    const link = screen.getByRole('link', { name: /변환 기록/ })
    expect(link).toHaveAttribute('href', '/history')
  })

  it('상태를 알리는 live region은 하나다', async () => {
    vi.mocked(getConversion).mockResolvedValue(
      conversion({ status: 'processing', easy_text: null }),
    )
    renderPage()

    await act(async () => {})

    // 같은 사실을 두 번 낭독하지 않는다(§11).
    expect(screen.getAllByRole('status')).toHaveLength(1)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('완료되면 더 이상 서버에 묻지 않는다', async () => {
    vi.mocked(getConversion).mockResolvedValue(conversion({ status: 'done' }))
    renderPage()

    await act(async () => {})
    const afterDone = vi.mocked(getConversion).mock.calls.length
    await tick(3)

    expect(vi.mocked(getConversion).mock.calls.length).toBe(afterDone)
  })

  /**
   * **404는 일시적 실패가 아니다.**
   *
   * 서버가 보관 기간이 지난 문서의 변환 조회를 404로 닫으면서, 사용자가 자기 목록에서
   * 만료된 문서를 눌러 이 화면에 닿는 경로가 정상 흐름이 됐다. 그때 계속 물어보면서 진행
   * 표시를 남겨 두면 화면은 「기다리면 된다」고 말하는데 실제로는 영영 오지 않는다.
   */
  it('404를 받으면 폴링을 멈춘다', async () => {
    vi.mocked(getConversion).mockRejectedValue(new ApiError(404, '변환을 찾을 수 없습니다.'))
    renderPage()

    await act(async () => {})
    const afterMissing = vi.mocked(getConversion).mock.calls.length
    await tick(3)

    // 인터벌이 살아 있으면 여기서 호출 수가 계속 늘어난다.
    expect(vi.mocked(getConversion).mock.calls.length).toBe(afterMissing)
  })

  it('404면 기다리는 화면이 아니라 끝난 화면을 보여준다', async () => {
    vi.mocked(getConversion).mockRejectedValue(new ApiError(404, '변환을 찾을 수 없습니다.'))
    renderPage()

    await act(async () => {})

    expect(screen.getByRole('heading', { name: '이 변환을 열 수 없습니다' })).toBeInTheDocument()
    // 진행 표시도 스켈레톤도 남지 않는다 — 「로딩」과 「없음」은 다른 상태다(§9).
    expect(screen.queryByRole('list', { name: '변환 단계' })).toBeNull()
    expect(screen.queryByRole('img', { name: /검수 화면 미리보기/ })).toBeNull()
    expect(screen.queryByText(/변환을 기다리고 있습니다/)).toBeNull()
    expect(screen.queryByText(/변환 상태를 확인하고 있습니다/)).toBeNull()

    // 사유를 단정하지 않는다 — 없는 변환·남의 변환·파기된 문서가 모두 같은 404다.
    const announced = screen.getAllByRole('status')
    expect(announced).toHaveLength(1)
    expect(announced[0]).toHaveTextContent('주소가 잘못됐거나')
    expect(announced[0]).toHaveTextContent('보관 기간이 지나 문서와 함께 파기된')

    // 갈 곳을 준다.
    expect(screen.getByRole('link', { name: /변환 기록 보기/ })).toHaveAttribute('href', '/history')
    expect(screen.getByRole('link', { name: /문서 다시 올리기/ })).toHaveAttribute('href', '/')
  })

  /**
   * 이 회귀를 막는 것이 404 처리만큼 중요하다 — 5xx·네트워크 끊김에서도 멈춰 버리면
   * 잠깐의 장애가 「변환이 사라졌다」로 보인다.
   */
  it.each([
    ['500', new ApiError(500, '서버 오류입니다.')],
    ['네트워크 실패', new ApiError(NETWORK_ERROR_STATUS, '서버에 연결하지 못했습니다.')],
  ])('%s는 여전히 폴링을 이어간다', async (_label, caught) => {
    vi.mocked(getConversion).mockRejectedValue(caught)
    renderPage()

    await act(async () => {})
    const afterFirst = vi.mocked(getConversion).mock.calls.length
    await tick(3)

    expect(vi.mocked(getConversion).mock.calls.length).toBeGreaterThan(afterFirst)
    // 끝난 화면으로 바꾸지 않는다 — 기다리면 풀릴 수 있는 실패다.
    expect(screen.queryByRole('heading', { name: '이 변환을 열 수 없습니다' })).toBeNull()
    expect(screen.getByRole('list', { name: '변환 단계' })).toBeInTheDocument()
  })

  it('화면을 떠나면 폴링을 멈춘다', async () => {
    vi.mocked(getConversion).mockResolvedValue(conversion({ status: 'pending', easy_text: null }))
    const view = renderPage()

    await act(async () => {})
    await tick()
    const beforeUnmount = vi.mocked(getConversion).mock.calls.length
    expect(beforeUnmount).toBeGreaterThan(1)

    view.unmount()
    await tick(3)

    // 인터벌을 정리하지 않으면 여기서 호출 수가 계속 늘어난다.
    expect(vi.mocked(getConversion).mock.calls.length).toBe(beforeUnmount)
  })
})

/**
 * 원문은 **폴링과 다른 궤도**로 온다.
 *
 * 종전에는 붙여넣기 직후 라우터 state 하나뿐이라 파일 업로드·기록 재진입·새로고침에서
 * 왼쪽 패널이 통째로 비었다. 비교할 대상이 없으면 검수가 성립하지 않는다 — 여기서 재는
 * 것은 «어느 경로로 들어와도 원문이 보이는가»와 «로딩·실패·원문을 갈라 말하는가»다.
 */
describe('추출된 원문', () => {
  it('라우터 state가 없는 경로(파일 업로드·새로고침)에서도 원문을 서버에서 가져와 보여준다', async () => {
    vi.mocked(getConversion).mockResolvedValue(conversion({ status: 'done' }))
    vi.mocked(getDocumentSource).mockResolvedValue(
      documentSource({ source_format: 'docx', source_text: '파일에서 뽑은 원문입니다.' }),
    )
    renderPage()

    // 원문 조회는 변환 조회의 첫 응답이 온 **뒤에** 시작한다 — 문서 식별자가 그 응답에만
    // 있기 때문이다. 그래서 두 번 흘려보낸다(이 파일은 가짜 타이머를 쓴다).
    await act(async () => {})
    await act(async () => {})

    expect(screen.getByLabelText('원본 (읽기 전용)')).toHaveValue('파일에서 뽑은 원문입니다.')
    // 문서 식별자는 변환 응답에서 온다 — 주소창에 있는 것은 변환 id뿐이다.
    expect(vi.mocked(getDocumentSource).mock.calls[0]?.[0]).toBe('d1')
  })

  it('변환이 끝나기 전에도 원문을 보여준다', async () => {
    vi.mocked(getConversion).mockResolvedValue(
      conversion({ status: 'processing', easy_text: null }),
    )
    vi.mocked(getDocumentSource).mockResolvedValue(
      documentSource({ source_text: '아직 바꾸는 중인 원문.' }),
    )
    renderPage()

    await act(async () => {})
    await act(async () => {})

    // 결과가 아직 없을 뿐 원문은 이미 있다 — 기다리는 동안 무엇이 변환되는지 보여준다.
    expect(screen.getByRole('heading', { name: '쉬운 글로 바꾸는 중' })).toBeInTheDocument()
    expect(screen.getByLabelText('원본 (읽기 전용)')).toHaveValue('아직 바꾸는 중인 원문.')
  })

  it('404면 원문을 못 불러왔다고 말한다', async () => {
    vi.mocked(getConversion).mockResolvedValue(conversion({ status: 'done' }))
    vi.mocked(getDocumentSource).mockRejectedValue(new ApiError(404, '문서를 찾을 수 없습니다.'))
    renderPage()

    await act(async () => {})
    await act(async () => {})

    expect(screen.getByRole('heading', { name: '원문을 불러오지 못함' })).toBeInTheDocument()
    expect(screen.getByText('원문을 찾을 수 없습니다.')).toBeInTheDocument()
    expect(screen.queryByLabelText('원본 (읽기 전용)')).not.toBeInTheDocument()
  })

  it('불러오는 중에는 못 불러왔다고 말하지 않는다', async () => {
    vi.mocked(getConversion).mockResolvedValue(conversion({ status: 'done' }))
    // 끝나지 않는 조회 — «아직 답이 오지 않은» 순간을 그대로 붙잡아 둔다.
    vi.mocked(getDocumentSource).mockReturnValue(new Promise(() => undefined))
    renderPage()

    await act(async () => {})

    expect(screen.getByRole('heading', { name: '원문 불러오는 중' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: '원문을 불러오지 못함' })).not.toBeInTheDocument()
    expect(screen.queryByText('원문을 찾을 수 없습니다.')).not.toBeInTheDocument()
  })

  it('붙여넣기 원문이 있어도 서버 응답으로 갈아탄다', async () => {
    vi.mocked(getConversion).mockResolvedValue(conversion({ status: 'done' }))
    vi.mocked(getDocumentSource).mockResolvedValue(
      documentSource({ source_text: '서버가 뽑아 둔 원문.' }),
    )
    renderPage({ sourceText: '넘겨받은 원문.' })

    // 라우터 state 덕에 첫 화면부터 왼쪽이 비지 않는다.
    expect(screen.getByLabelText('원본 (읽기 전용)')).toHaveValue('넘겨받은 원문.')

    await act(async () => {})
    await act(async () => {})

    // 그러나 최종 진실은 서버 응답이다.
    expect(screen.getByLabelText('원본 (읽기 전용)')).toHaveValue('서버가 뽑아 둔 원문.')
  })

  /**
   * 실패 화면에서 원문이 **가장 쓸모 있다.** 이 화면이 시키는 다음 행동이 「문서 다시
   * 올리기」이므로, 추출된 원문이 눈앞에 있으면 그대로 복사해 재시도할 수 있다.
   */
  it('변환에 실패해도 원문을 보여 주고, 실패 사유가 여전히 유일한 alert다', async () => {
    vi.mocked(getConversion).mockResolvedValue(
      conversion({ status: 'failed', easy_text: null, failure_code: 'LLMTruncatedError' }),
    )
    vi.mocked(getDocumentSource).mockResolvedValue(
      documentSource({ source_text: '실패한 변환의 원문.' }),
    )
    renderPage()

    await act(async () => {})
    await act(async () => {})

    const panel = screen.getByLabelText('원본 (읽기 전용)')
    expect(panel).toHaveValue('실패한 변환의 원문.')
    // 원문을 실제로 불러왔을 때만 「남아 있는 것」이 그 사실을 함께 말한다.
    expect(screen.getByText(/추출한 원문도 아래에 그대로 있습니다/)).toBeInTheDocument()

    // 실패 사유가 이 화면의 유일한 alert다 — 원문 패널이 두 번째 목소리로 끼어들지
    // 않는다(§11).
    const alerts = screen.getAllByRole('alert')
    expect(alerts).toHaveLength(1)
    expect(alerts[0]).toHaveTextContent('문서가 길어 변환이 도중에 잘렸습니다')

    // 1순위는 무엇이 잘못됐고 다음에 뭘 하느냐다 — 원문은 그 아래에 온다.
    const next = screen.getByRole('heading', { name: '다음에 할 일' })
    expect(next.compareDocumentPosition(panel)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it('원문을 못 불러온 실패 화면은 원문이 남아 있다고 말하지 않는다', async () => {
    vi.mocked(getConversion).mockResolvedValue(
      conversion({ status: 'failed', easy_text: null, failure_code: 'LLMTruncatedError' }),
    )
    vi.mocked(getDocumentSource).mockRejectedValue(new ApiError(404, '문서를 찾을 수 없습니다.'))
    renderPage()

    await act(async () => {})
    await act(async () => {})

    expect(screen.getByRole('heading', { name: '원문을 불러오지 못함' })).toBeInTheDocument()
    expect(screen.queryByText(/추출한 원문도 아래에 그대로 있습니다/)).not.toBeInTheDocument()
    // 실패 사유는 여전히 하나뿐이다 — 원문을 못 불러온 것은 alert 로 알리지 않는다.
    expect(screen.getAllByRole('alert')).toHaveLength(1)
  })

  it('원문은 폴링하지 않는다 — 변환을 몇 번을 더 물어도 한 번만 가져온다', async () => {
    vi.mocked(getConversion).mockResolvedValue(conversion({ status: 'pending', easy_text: null }))
    renderPage()

    await act(async () => {})
    await tick(3)

    expect(vi.mocked(getConversion).mock.calls.length).toBeGreaterThan(1)
    expect(vi.mocked(getDocumentSource).mock.calls).toHaveLength(1)
  })
})

/**
 * 사용자가 입력 화면에서 고른 레벨이 진행·결과까지 이어지는가.
 *
 * 첫 폴링 전에는 생성 응답이 실어 보낸 라우터 state의 레벨을, 응답이 오면 서버 값을
 * 보여준다. 기록 재진입처럼 둘 다 없는 첫 순간에는 임의의 기본 레벨을 추정하지 않고
 * 「확인 중」 자리를 유지한다.
 */
describe('변환 레벨 표시', () => {
  it('접수 직후에는 생성 응답의 레벨을 첫 조회 전부터 보여준다', () => {
    // 첫 조회가 끝나지 않는 순간을 그대로 붙잡아 둔다.
    vi.mocked(getConversion).mockReturnValue(new Promise(() => undefined))
    renderPage({ sourceText: '원문.', readingLevel: 'grade_3_4' })

    expect(screen.getByText('변환 레벨 · 레벨 3 · 초등 3~4학년')).toBeInTheDocument()
    expect(screen.queryByText('변환 레벨 · 확인 중')).not.toBeInTheDocument()
  })

  it('첫 조회가 오면 서버 응답의 레벨로 갈아탄다', async () => {
    vi.mocked(getConversion).mockResolvedValue(
      conversion({ status: 'pending', easy_text: null, reading_level: 'grade_5_6' }),
    )
    renderPage({ sourceText: '원문.', readingLevel: 'grade_3_4' })

    expect(screen.getByText('변환 레벨 · 레벨 3 · 초등 3~4학년')).toBeInTheDocument()

    await act(async () => {})
    expect(screen.getByText('변환 레벨 · 레벨 2 · 초등 5~6학년')).toBeInTheDocument()
    expect(screen.queryByText(/레벨 3/)).not.toBeInTheDocument()
  })

  it('라우터 state가 없는 재진입은 첫 조회 전까지 확인 중 자리를 유지하고 기본 레벨을 추정하지 않는다', async () => {
    vi.mocked(getConversion).mockReturnValue(new Promise(() => undefined))
    renderPage()

    expect(screen.getByText('변환 레벨 · 확인 중')).toBeInTheDocument()
    expect(screen.queryByText(/레벨 2/)).not.toBeInTheDocument()
  })

  it('완료 뒤에도 같은 레벨이 결과 머리의 요약 행에 남는다', async () => {
    vi.mocked(getConversion).mockResolvedValue(
      conversion({ status: 'done', reading_level: 'grade_3_4' }),
    )
    renderPage()

    await act(async () => {})

    expect(screen.getByRole('heading', { name: '쉬운 글 확인' })).toBeInTheDocument()
    expect(screen.getByText('변환 레벨 · 레벨 3 · 초등 3~4학년')).toBeInTheDocument()
    expect(screen.getByText('변환 완료')).toBeInTheDocument()
  })

  it('레벨 배지는 live region을 만들지 않는다 — 상태 안내는 기존 하나뿐이다', async () => {
    vi.mocked(getConversion).mockResolvedValue(
      conversion({ status: 'processing', easy_text: null }),
    )
    renderPage({ readingLevel: 'grade_5_6' })

    await act(async () => {})

    expect(screen.getByText('변환 레벨 · 레벨 2 · 초등 5~6학년')).toBeInTheDocument()
    expect(screen.getAllByRole('status')).toHaveLength(1)
  })
})

describe('진입 초점과 진행 골격', () => {
  it('새 변환으로 진입하면 상단으로 스크롤하고 진행 h1으로 초점을 옮긴다', async () => {
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    try {
      vi.mocked(getConversion).mockResolvedValue(conversion({ status: 'pending', easy_text: null }))
      renderPage({ sourceText: '원문.', readingLevel: 'grade_5_6' })

      await act(async () => {})

      expect(screen.getByRole('heading', { name: '쉬운 글로 바꾸는 중' })).toHaveFocus()
      expect(scrollTo).toHaveBeenCalledWith(0, 0)
    } finally {
      scrollTo.mockRestore()
    }
  })

  it('기록 재진입처럼 state가 없으면 초점과 스크롤을 건드리지 않는다', async () => {
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    try {
      vi.mocked(getConversion).mockResolvedValue(conversion({ status: 'pending', easy_text: null }))
      renderPage()

      await act(async () => {})

      expect(screen.getByRole('heading', { name: '쉬운 글로 바꾸는 중' })).not.toHaveFocus()
      expect(scrollTo).not.toHaveBeenCalled()
    } finally {
      scrollTo.mockRestore()
    }
  })

  it('진행 화면의 원문과 스켈레톤은 검수 화면과 같은 lg 2열에 놓이고, 스켈레톤은 결과 패널 하나만 그린다', async () => {
    vi.mocked(getConversion).mockResolvedValue(conversion({ status: 'pending', easy_text: null }))
    renderPage()

    await act(async () => {})

    const skeletons = screen.getAllByRole('img', { name: /검수 화면 미리보기/ })
    expect(skeletons).toHaveLength(1)
    const skeleton = skeletons[0] as HTMLElement
    // 검수 화면의 결과 패널과 같은 골격이다 — 완료 순간 열 구성이 갈라지지 않는다.
    expect(skeleton.parentElement).toHaveClass('lg:grid-cols-2')
    expect(skeleton).toHaveClass('border-primary/40', 'bg-accent')
  })
})
