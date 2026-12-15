import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  ApiError,
  createDocumentFromFile,
  createDocumentFromText,
  listDocuments,
} from '../api/client'
import type { DocumentCreationResult } from '../api/client'
import { getWorkspaceCredits } from '../api/credits'
import type { DocumentCreatedResponse, DocumentListItem } from '../api/types'
import { AuthContext } from '../auth/context'
import type { AuthContextValue } from '../auth/context'
import {
  authContextValue,
  documentItem,
  userResponse,
  workspaceContext,
  workspaceCredits,
  workspaceItem,
} from '../test/factories'
import { SERVICE_DEFINITION } from '../content/identity'
import { DOCUMENT_EXAMPLES } from '../content/documentExamples'
import { WorkspaceContext } from '../workspace/context'
import type { WorkspaceContextValue } from '../workspace/context'
import type { SourceTextState } from '../routes/paths'
import {
  ACCEPTED_EXTENSIONS,
  LONG_TEXT_WARNING_CHARS,
  MAX_CHARS,
  MAX_UPLOAD_BYTES,
  UploadPage,
  VERY_LONG_TEXT_WARNING_CHARS,
} from './UploadPage'

/** 화면이 안내에 쓰는 값은 상수에서 나와야 한다 — 테스트도 같은 상수에서 기대값을 만든다. */
const EXPECTED_FORMATS = ACCEPTED_EXTENSIONS.split(',')
  .map((extension) => extension.replace('.', '').toUpperCase())
  .join(' · ')

const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

/** 2KB짜리 docx. jsdom의 File.size는 넘긴 내용의 바이트 수다. */
function docxFile(name = '안내문.docx'): File {
  return new File(['x'.repeat(2048)], name, { type: DOCX_TYPE })
}

/** 2KB짜리 pdf. 내용은 보지 않는다 — 화면은 확장자만 보고 안내를 고른다. */
function pdfFile(name = '안내문.pdf'): File {
  return new File(['x'.repeat(2048)], name, { type: 'application/pdf' })
}

/** 2KB짜리 txt. 붙여넣기(`text`)와 달리 업로드한 평문 파일이다. */
function txtFile(name = '안내문.txt'): File {
  return new File(['x'.repeat(2048)], name, { type: 'text/plain' })
}

/** 파일 올리기 모드로 바꾸고 파일 입력을 돌려준다. */
async function chooseFileMode(user: ReturnType<typeof userEvent.setup>): Promise<HTMLInputElement> {
  await user.click(screen.getByRole('radio', { name: '파일 올리기' }))
  return screen.getByLabelText('바꿀 파일') as HTMLInputElement
}

/**
 * 브라우저가 파일 선택 대화상자를 닫는 순서를 그대로 흉내 낸다.
 *
 * 실제 브라우저는 **초점을 파일 입력에 되돌려 놓은 뒤** change를 알린다 — 그래서 change를
 * 받아 그 입력을 감추면 초점이 갈 곳을 잃는다. `userEvent.upload()`는 반대로 change를 낸
 * 다음 입력을 다시 focus 하므로(user-event의 `behavior.click`) 이 순서를 재현하지 못한다.
 * 초점이 어디로 가는지를 재는 테스트에서만 이 도우미를 쓴다.
 */
function selectFileLikeBrowser(input: HTMLInputElement, file: File) {
  input.focus()
  fireEvent.change(input, { target: { files: [file] } })
}

/**
 * `createDocumentFromText`·`createDocumentFromFile`의 성공 응답(C2) — 202의
 * `X-Credit-Balance` 헤더를 흉내 낸다. 기본값은 헤더가 없는 경우(null)다.
 */
function documentCreationResult(
  overrides: Partial<DocumentCreatedResponse> = {},
  creditBalance: number | null = null,
): DocumentCreationResult {
  return {
    document: {
      document_id: 'd1',
      conversion_id: 'c1',
      status: 'pending',
      char_count: 7,
      reading_level: 'grade_5_6',
      reserved_credits: 0.1,
      ...overrides,
    },
    creditBalance,
  }
}

vi.mock('../api/client', async (importOriginal) => ({
  // ApiError는 화면이 instanceof로 가르므로 진짜 클래스를 그대로 쓴다.
  ...(await importOriginal<typeof import('../api/client')>()),
  createDocumentFromText: vi.fn(),
  createDocumentFromFile: vi.fn(),
  listDocuments: vi.fn(),
}))

vi.mock('../api/credits', () => ({
  getWorkspaceCredits: vi.fn(),
}))

/** GET /documents 한 쪽. 「다음 할 일」은 이 응답만 근거로 삼는다(§7). */
function documentPage(items: DocumentListItem[]) {
  return { items, limit: 20, offset: 0, has_more: false }
}

/**
 * 변환 화면 자리의 스텁. 화면이 실어 보낸 라우터 state(sourceText·readingLevel)를
 * 그대로 보여준다 — 제출이 선택 맥락을 다음 화면에 넘기는지를 여기서 잰다.
 */
function ConversionStub() {
  const location = useLocation()
  const state = location.state as SourceTextState | null
  return (
    <div>
      <h2>변환 화면</h2>
      {state?.sourceText !== undefined && <p>넘긴 원문: {state.sourceText}</p>}
      {state?.readingLevel !== undefined && <p>넘긴 레벨: {state.readingLevel}</p>}
    </div>
  )
}

/** 화면 한 벌. 작업 공간이 바뀌는 상황을 재려면 같은 트리를 다시 그려야 한다. */
function page(
  workspace: Partial<WorkspaceContextValue> = {},
  auth: Partial<AuthContextValue> = {},
) {
  return (
    <AuthContext.Provider value={authContextValue(auth)}>
      <WorkspaceContext.Provider value={workspaceContext(workspace)}>
        <MemoryRouter initialEntries={['/']}>
          <Routes>
            <Route path="/" element={<UploadPage />} />
            <Route path="/conversions/:conversionId" element={<ConversionStub />} />
            <Route path="/verify-email" element={<h2>이메일 인증 화면</h2>} />
          </Routes>
        </MemoryRouter>
      </WorkspaceContext.Provider>
    </AuthContext.Provider>
  )
}

function renderPage(
  workspace: Partial<WorkspaceContextValue> = {},
  auth: Partial<AuthContextValue> = {},
) {
  return render(page(workspace, auth))
}

beforeEach(() => {
  vi.mocked(createDocumentFromText).mockReset()
  vi.mocked(createDocumentFromFile).mockReset()
  // 기본값은 "문서 없음"이다 — 그 경우 이 화면은 아무것도 제안하지 않으므로(제안이
  // 곧 이 화면의 대표 행동과 같은 말이 된다) 나머지 테스트가 제안에 영향받지 않는다.
  vi.mocked(listDocuments).mockReset().mockResolvedValue(documentPage([]))
  // 기본값은 조회 실패다 — 크레딧을 다루지 않는 나머지 테스트는 "가용" 문구 없이
  // 필요 크레딧만 보이는 상태로 남는다. 크레딧을 재는 테스트만 명시로 성공을 덮어쓴다.
  vi.mocked(getWorkspaceCredits).mockReset().mockRejectedValue(new ApiError(500, '조회 실패'))
})

describe('업로드 화면', () => {
  it('변환 화면 제목과 안내에 공통 반응형 규칙을 적용한다', () => {
    renderPage()

    expect(screen.getByRole('heading', { name: '문서 변환하기' })).toHaveClass('page-title')
    expect(screen.getByRole('button', { name: '쉬운 글로 바꾸기' })).toHaveClass(
      'min-h-12',
      'whitespace-normal',
    )
  })

  describe('예시 불러오기', () => {
    it.each(DOCUMENT_EXAMPLES)(
      '$category 원문을 넣되 명시적으로 변환하기 전에는 제출하지 않는다',
      async (example) => {
        const user = userEvent.setup()
        vi.mocked(createDocumentFromText).mockResolvedValue(documentCreationResult())
        renderPage()
        await user.click(screen.getByText('예시 불러오기', { selector: 'summary' }))
        await user.click(screen.getByRole('button', { name: example.category }))
        expect(screen.getByLabelText('문서 제목')).toHaveValue(example.title)
        expect(screen.getByLabelText('바꿀 글')).toHaveValue(example.original)
        expect(
          screen.getByText('예시 불러오기', { selector: 'summary' }).parentElement,
        ).not.toHaveAttribute('open')
        expect(screen.getByText('예시 불러오기', { selector: 'summary' })).toHaveFocus()
        expect(createDocumentFromText).not.toHaveBeenCalled()
        expect(createDocumentFromFile).not.toHaveBeenCalled()
        await user.click(screen.getByRole('button', { name: '쉬운 글로 바꾸기' }))
        expect(createDocumentFromText).toHaveBeenCalledWith(example.original, 'w1', example.title)
      },
    )

    it('기존 제목과 글은 교체를 취소하면 그대로 둔다', async () => {
      const user = userEvent.setup()
      renderPage()
      await user.click(screen.getByText('예시 불러오기', { selector: 'summary' }))
      fireEvent.change(screen.getByLabelText('문서 제목'), { target: { value: '작성 중인 제목' } })
      fireEvent.change(screen.getByLabelText('바꿀 글'), {
        target: { value: '작성 중인 글을 보존하세요.' },
      })
      await user.click(screen.getByRole('button', { name: '고객 안내문' }))
      expect(screen.getByLabelText('바꿀 글')).toHaveValue('작성 중인 글을 보존하세요.')
      await user.click(screen.getByRole('button', { name: '취소' }))
      expect(screen.getByLabelText('문서 제목')).toHaveValue('작성 중인 제목')
      expect(screen.getByLabelText('바꿀 글')).toHaveValue('작성 중인 글을 보존하세요.')
      expect(createDocumentFromText).not.toHaveBeenCalled()
    })

    it('선택한 파일도 확인 후에만 교체하고 읽기 수준은 유지한다', async () => {
      const user = userEvent.setup()
      renderPage()
      await user.click(screen.getByText('예시 불러오기', { selector: 'summary' }))
      const input = await chooseFileMode(user)
      await user.upload(input, docxFile())
      await user.click(screen.getByRole('radio', { name: /레벨 1/ }))
      await user.click(screen.getByRole('button', { name: '가정통신문' }))
      expect(screen.getByRole('radio', { name: '파일 올리기' })).toBeChecked()
      await user.click(screen.getByRole('button', { name: '예시로 바꾸기' }))
      expect(screen.getByRole('radio', { name: /글 붙여넣기/ })).toBeChecked()
      expect(screen.getByLabelText('바꿀 글')).toHaveValue(DOCUMENT_EXAMPLES[0]?.original)
      expect(screen.getByRole('radio', { name: /레벨 1/ })).toBeChecked()
      await chooseFileMode(user)
      expect(screen.getByLabelText('바꿀 파일')).toHaveValue('')
      expect(createDocumentFromFile).not.toHaveBeenCalled()
    })
  })

  describe('읽기 수준 선택', () => {
    it('중등 수준은 기본 크레딧으로 접수하며 선택을 요청에 보낸다', async () => {
      const user = userEvent.setup()
      vi.mocked(createDocumentFromText).mockResolvedValue(
        documentCreationResult({ reading_level: 'middle_school', reserved_credits: 0.2 }),
      )
      renderPage()
      const text = '하나 둘 셋 넷 '.padEnd(101, '가')
      await user.type(screen.getByLabelText('문서 제목'), '중등 수준 글')
      fireEvent.change(screen.getByLabelText('바꿀 글'), { target: { value: text } })
      await user.click(screen.getByRole('radio', { name: /레벨 1/ }))
      expect(screen.getByText('필요 크레딧 0.2')).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: '쉬운 글로 바꾸기' }))
      expect(createDocumentFromText).toHaveBeenCalledWith(
        text,
        'w1',
        '중등 수준 글',
        false,
        'middle_school',
      )
    })

    it('레벨 번호와 대상 학년이 함께 보이는 라디오이고, 레벨 2가 기본이다', () => {
      renderPage()

      // 숫자만으로 의미를 추측하게 하지 않는다 — 모든 선택지가 대상 학년을 함께 말한다.
      expect(screen.getByRole('radio', { name: '레벨 1 중등' })).toBeEnabled()
      expect(screen.getByRole('radio', { name: '레벨 2 초등 5~6학년' })).toBeChecked()
      expect(screen.getByRole('radio', { name: '레벨 3 초등 3~4학년' })).toBeInTheDocument()
    })

    it('기능 플래그가 없으면 레벨 3은 비활성화하고 다른 레벨은 열어 둔다', () => {
      renderPage()

      expect(screen.getByRole('radio', { name: /레벨 3/ })).toBeDisabled()
      expect(screen.getByRole('radio', { name: /레벨 1/ })).toBeEnabled()
      expect(screen.getByRole('radio', { name: /레벨 2/ })).toBeEnabled()
    })

    it('중등 수준 플래그가 false면 레벨 1을 선택지에서 숨긴다', () => {
      vi.stubEnv('VITE_EASYDOC_MIDDLE_SCHOOL_ENABLED', 'false')
      try {
        renderPage()

        expect(screen.queryByRole('radio', { name: /레벨 1/ })).not.toBeInTheDocument()
        expect(screen.getByRole('radio', { name: /레벨 2/ })).toBeChecked()
      } finally {
        vi.unstubAllEnvs()
      }
    })

    it('라디오는 sr-only가 아니라 선택지 전체를 덮어 실제로 클릭된다', () => {
      renderPage()

      for (const name of [/글 붙여넣기/, '파일 올리기', /레벨 1/, /레벨 2/]) {
        const radio = screen.getByRole('radio', { name })
        expect(radio).not.toHaveClass('sr-only')
        expect(radio).toHaveClass('absolute', 'inset-0', 'size-full', 'opacity-0')
        expect(radio.closest('label')).toHaveClass('relative')
      }
    })

    it('설명 영역은 화면 폭별 최소 높이(모바일 84px, sm 이상 두 줄 44px)로 고정된다', () => {
      renderPage()

      // 320px에서는 설명·크레딧 안내가 각각 두 줄로 감겨 40+4+40=84px(5.25rem)까지
      // 필요하고, sm 이상에서는 한 줄씩 두 줄(44px, min-h-11)이면 된다 — 레벨을 바꿔도
      // 아래 입력창과 제출 버튼이 밀리지 않는다.
      const description = screen.getByText('어려운 말을 줄이고 문장을 짧게 나눠요.')
      expect(description.parentElement).toHaveClass('min-h-[5.25rem]', 'sm:min-h-11')
    })

    it('선택한 수준의 설명만 보여주고 라디오가 그 설명을 가리킨다', async () => {
      vi.stubEnv('VITE_EASYDOC_EXTRA_EASY_ENABLED', 'true')
      try {
        const user = userEvent.setup()
        renderPage()

        const editor = screen.getByRole('region', { name: '변환 입력' })
        const level2 = screen.getByRole('radio', { name: /레벨 2/ })
        expect(editor).toContainElement(level2)
        expect(editor).toContainElement(screen.getByLabelText('바꿀 글'))
        expect(level2).toHaveAccessibleDescription('어려운 말을 줄이고 문장을 짧게 나눠요.')
        await user.click(screen.getByRole('radio', { name: /레벨 1/ }))
        expect(screen.getByRole('radio', { name: /레벨 1/ })).toHaveAccessibleDescription(
          '익숙한 표현으로 핵심 내용을 쉽게 풀어 써요.',
        )
        expect(screen.queryByText('어려운 말을 줄이고 문장을 짧게 나눠요.')).not.toBeInTheDocument()
        expect(screen.queryByText(/최소 1.2배의 크레딧/)).not.toBeInTheDocument()

        await user.click(screen.getByRole('radio', { name: /레벨 3/ }))

        expect(screen.getByText('아주 쉬운 말로 풀고 필요한 설명을 덧붙여요.')).toBeVisible()
        expect(screen.getByText(/최소 1.2배의 크레딧/)).toBeInTheDocument()
        await user.click(screen.getByRole('radio', { name: '파일 올리기' }))
        expect(screen.getByRole('radio', { name: /레벨 3/ })).toBeChecked()
        expect(screen.getByRole('radio', { name: /레벨 3/ })).toHaveAccessibleDescription(
          /최소 1.2배의 크레딧/,
        )
      } finally {
        vi.unstubAllEnvs()
      }
    })

    it('더 쉽게를 고르면 붙여넣기 예상 크레딧을 1.2배 후 0.1 단위로 올림하고 요청에 유지한다', async () => {
      vi.stubEnv('VITE_EASYDOC_EXTRA_EASY_ENABLED', 'true')
      try {
        const user = userEvent.setup()
        vi.mocked(createDocumentFromText).mockResolvedValue(
          documentCreationResult({ reading_level: 'grade_3_4', reserved_credits: 0.3 }),
        )
        renderPage()
        const text = '하나 둘 셋 넷 '.padEnd(101, '가')

        await user.type(screen.getByLabelText('문서 제목'), '더 쉬운 안내')
        fireEvent.change(screen.getByLabelText('바꿀 글'), { target: { value: text } })
        await user.click(screen.getByRole('radio', { name: /레벨 3/ }))

        expect(screen.getByText('필요 크레딧 0.3')).toBeInTheDocument()
        expect(
          screen.getByText('좀 더 긴 문장으로 바뀔 수 있어요(최소 1.2배의 크레딧 소요)'),
        ).toBeInTheDocument()
        await user.click(screen.getByRole('button', { name: '쉬운 글로 바꾸기' }))
        expect(createDocumentFromText).toHaveBeenCalledWith(
          text,
          'w1',
          '더 쉬운 안내',
          false,
          'grade_3_4',
        )
      } finally {
        vi.unstubAllEnvs()
      }
    })

    it('개인정보 경고 재전송에도 선택한 수준을 유지한다', async () => {
      vi.stubEnv('VITE_EASYDOC_EXTRA_EASY_ENABLED', 'true')
      try {
        const user = userEvent.setup()
        vi.mocked(createDocumentFromText)
          .mockRejectedValueOnce(
            new ApiError(422, '개인정보로 보이는 내용이 있습니다.', null, null, null, null, [
              'rrn',
            ]),
          )
          .mockResolvedValueOnce(
            documentCreationResult({ reading_level: 'grade_3_4', reserved_credits: 0.2 }),
          )
        renderPage()

        await user.type(screen.getByLabelText('문서 제목'), '개인정보 안내')
        await user.type(screen.getByLabelText('바꿀 글'), '주민번호 내용을 확인해 주세요')
        await user.click(screen.getByRole('radio', { name: /레벨 3/ }))
        await user.click(screen.getByRole('button', { name: '쉬운 글로 바꾸기' }))
        await user.click(await screen.findByRole('button', { name: '이대로 진행' }))

        expect(createDocumentFromText).toHaveBeenLastCalledWith(
          '주민번호 내용을 확인해 주세요',
          'w1',
          '개인정보 안내',
          true,
          'grade_3_4',
        )
      } finally {
        vi.unstubAllEnvs()
      }
    })
  })

  it('파일보다 글 붙여넣기를 권장하고 이유를 먼저 알린다', () => {
    renderPage()

    expect(screen.getByRole('radio', { name: /글 붙여넣기.*권장/ })).toBeChecked()
    expect(
      screen.queryByText(/가능하면 문서의 글을 복사해 붙여넣어 주세요/),
    ).not.toBeInTheDocument()
    expect(screen.getByText(/파일 구조의 영향을 받지 않아 가장 안정적입니다/)).toBeInTheDocument()
  })

  it('붙여넣은 글을 올리고 변환 화면으로 넘어간다', async () => {
    const user = userEvent.setup()
    vi.mocked(createDocumentFromText).mockResolvedValue(documentCreationResult())
    renderPage()

    await user.type(screen.getByLabelText('문서 제목'), '청년 월세 지원 안내')
    await user.type(screen.getByLabelText('바꿀 글'), '신청 방법을 자세히 안내합니다')
    await user.click(screen.getByRole('button', { name: '쉬운 글로 바꾸기' }))

    expect(vi.mocked(createDocumentFromText)).toHaveBeenCalledWith(
      '신청 방법을 자세히 안내합니다',
      'w1',
      '청년 월세 지원 안내',
    )
    expect(await screen.findByRole('heading', { name: '변환 화면' })).toBeInTheDocument()
  })

  it('생성 응답의 reading_level을 라우터 state로 변환 화면에 넘긴다 — 사용자 입력이 아니라 서버가 접수한 값이다', async () => {
    const user = userEvent.setup()
    vi.mocked(createDocumentFromText).mockResolvedValue(
      documentCreationResult({ reading_level: 'middle_school' }),
    )
    renderPage()

    await user.type(screen.getByLabelText('문서 제목'), '중등 안내문')
    await user.type(screen.getByLabelText('바꿀 글'), '신청 방법을 자세히 안내합니다')
    await user.click(screen.getByRole('radio', { name: /레벨 1/ }))
    await user.click(screen.getByRole('button', { name: '쉬운 글로 바꾸기' }))

    expect(await screen.findByRole('heading', { name: '변환 화면' })).toBeInTheDocument()
    expect(screen.getByText('넘긴 레벨: middle_school')).toBeInTheDocument()
    expect(screen.getByText('넘긴 원문: 신청 방법을 자세히 안내합니다')).toBeInTheDocument()
  })

  it('지금 고른 작업 공간에 담는다', async () => {
    const user = userEvent.setup()
    vi.mocked(createDocumentFromText).mockResolvedValue(documentCreationResult())
    renderPage({
      workspaces: [workspaceItem({ id: 'w1' }), workspaceItem({ id: 'w2', name: '민원 안내' })],
      currentId: 'w2',
    })

    await user.type(screen.getByLabelText('문서 제목'), '민원 안내')
    await user.type(screen.getByLabelText('바꿀 글'), '신청 방법을 자세히 안내합니다')
    await user.click(screen.getByRole('button', { name: '쉬운 글로 바꾸기' }))

    expect(vi.mocked(createDocumentFromText)).toHaveBeenCalledWith(
      '신청 방법을 자세히 안내합니다',
      'w2',
      '민원 안내',
    )
  })

  it('작업 공간을 아직 못 받았어도 올릴 수 있다', async () => {
    const user = userEvent.setup()
    vi.mocked(createDocumentFromText).mockResolvedValue(documentCreationResult())
    renderPage({ workspaces: [], currentId: null })

    await user.type(screen.getByLabelText('문서 제목'), '기본 작업 공간 문서')
    await user.type(screen.getByLabelText('바꿀 글'), '신청 방법을 자세히 안내합니다')
    await user.click(screen.getByRole('button', { name: '쉬운 글로 바꾸기' }))

    // null이면 서버가 기본 작업 공간에 담는다 — 업로드를 막지 않는다.
    expect(vi.mocked(createDocumentFromText)).toHaveBeenCalledWith(
      '신청 방법을 자세히 안내합니다',
      null,
      '기본 작업 공간 문서',
    )
  })

  it('상한을 넘은 글은 서버에 보내지 않고 알린다', async () => {
    const user = userEvent.setup()
    renderPage()

    // 20,000자 상한을 넘긴다. 붙여넣기(paste)로 넣어야 한 글자씩 타이핑하지 않는다.
    await user.click(screen.getByLabelText('바꿀 글'))
    await user.paste('가'.repeat(20001))
    await user.type(screen.getByLabelText('문서 제목'), '긴 원문')
    await user.click(screen.getByRole('button', { name: '쉬운 글로 바꾸기' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('20,000자 이내로 줄여 주세요')
    // 글자 수 안내는 같은 사실을 두 번 알리지 않는다(라이브 영역이 아니다).
    expect(screen.getByLabelText('바꿀 글')).toHaveAttribute('aria-invalid', 'true')
    expect(vi.mocked(createDocumentFromText)).not.toHaveBeenCalled()
  })

  it('surrogate pair 문자(이모지) 2만 자는 코드 포인트 기준으로 상한 이내다', async () => {
    // 백엔드는 유니코드 코드 포인트로 상한을 잰다(DocumentLimits.charCountOf). '😀'는
    // UTF-16으로 2 코드 유닛(surrogate pair)이라 text.length로 세면 4만으로 잘못
    // 잡혀 상한을 넘겼다고 오판한다 — 코드 포인트 2만 개는 실제로는 상한 이내다.
    const user = userEvent.setup()
    vi.mocked(createDocumentFromText).mockResolvedValue(
      documentCreationResult({ char_count: 20000 }),
    )
    renderPage()

    const emoji20000 = '😀 😀 😀 ' + '😀'.repeat(19994)
    await user.click(screen.getByLabelText('바꿀 글'))
    await user.paste(emoji20000)
    await user.type(screen.getByLabelText('문서 제목'), '이모지 문서')

    expect(screen.getByText('20,000 / 20,000자')).toBeInTheDocument()
    expect(screen.getByLabelText('바꿀 글')).toHaveAttribute('aria-invalid', 'false')

    await user.click(screen.getByRole('button', { name: '쉬운 글로 바꾸기' }))

    expect(vi.mocked(createDocumentFromText)).toHaveBeenCalledWith(emoji20000, 'w1', '이모지 문서')
  })

  it('surrogate pair 문자(이모지)가 코드 포인트 기준으로 상한을 넘으면 막는다', async () => {
    const user = userEvent.setup()
    renderPage()

    await user.click(screen.getByLabelText('바꿀 글'))
    await user.paste('😀'.repeat(20001))
    await user.type(screen.getByLabelText('문서 제목'), '이모지 문서')
    await user.click(screen.getByRole('button', { name: '쉬운 글로 바꾸기' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('20,000자 이내로 줄여 주세요')
    expect(screen.getByLabelText('바꿀 글')).toHaveAttribute('aria-invalid', 'true')
    expect(vi.mocked(createDocumentFromText)).not.toHaveBeenCalled()
  })

  it('제목 없이는 서버에 보내지 않는다', async () => {
    const user = userEvent.setup()
    renderPage()

    await user.type(screen.getByLabelText('바꿀 글'), '신청 방법을 자세히 안내합니다')
    await user.click(screen.getByRole('button', { name: '쉬운 글로 바꾸기' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('문서 제목을 입력해 주세요.')
    expect(vi.mocked(createDocumentFromText)).not.toHaveBeenCalled()
  })

  it('3단어 이하 글은 변환 요청을 보내지 않는다', async () => {
    const user = userEvent.setup()
    renderPage()

    await user.type(screen.getByLabelText('문서 제목'), '짧은 안내')
    await user.type(screen.getByLabelText('바꿀 글'), '신청하세요 지금 바로')
    await user.click(screen.getByRole('button', { name: '쉬운 글로 바꾸기' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('4단어 이상인 문장을 입력해 주세요.')
    expect(vi.mocked(createDocumentFromText)).not.toHaveBeenCalled()
  })

  it('서버가 거절하면 그 사유를 보여준다', async () => {
    const user = userEvent.setup()
    vi.mocked(createDocumentFromText).mockRejectedValue(
      new ApiError(422, '변환할 수 있는 길이를 넘었습니다'),
    )
    renderPage()

    await user.type(screen.getByLabelText('문서 제목'), '긴 문서')
    await user.type(screen.getByLabelText('바꿀 글'), '긴 문서를 자세히 안내합니다')
    await user.click(screen.getByRole('button', { name: '쉬운 글로 바꾸기' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('변환할 수 있는 길이를 넘었습니다')
    expect(screen.queryByRole('heading', { name: '변환 화면' })).not.toBeInTheDocument()
  })

  it('현재 작업 공간 맥락 라벨을 반복하지 않는다', () => {
    renderPage({ workspaces: [workspaceItem({ id: 'w1', name: '복지정책팀' })], currentId: 'w1' })

    expect(screen.queryByText('복지정책팀 · 새 변환')).not.toBeInTheDocument()
  })

  it('파일을 고르면 파일명·크기·형식을 카드로 보여준다', async () => {
    const user = userEvent.setup()
    renderPage()

    const input = await chooseFileMode(user)
    await user.upload(input, docxFile())

    expect(screen.getByText('안내문.docx')).toBeInTheDocument()
    expect(screen.getByText('DOCX · 2KB')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '안내문.docx 파일 제거' })).toBeInTheDocument()
  })

  it('연속된 긴 파일명을 생략하지 않고 파일 카드 레이아웃을 유지한다', async () => {
    const user = userEvent.setup()
    const longFilename = `${'가'.repeat(180)}.docx`
    renderPage()

    const input = await chooseFileMode(user)
    await user.upload(input, docxFile(longFilename))

    const filename = screen.getByText(longFilename)
    expect(filename).toHaveClass('long-text')
    expect(filename).not.toHaveClass('truncate')
    expect(filename.parentElement).toHaveClass('min-w-0', 'flex-1')
    expect(screen.getByText('DOCX · 2KB')).toBeInTheDocument()
    const remove = screen.getByRole('button', { name: `${longFilename} 파일 제거` })
    expect(remove).toBeInTheDocument()
    expect(remove).toHaveClass('size-11', 'shrink-0')
  })

  it('txt 파일도 올릴 수 있고 파일 등록으로 제출된다', async () => {
    const user = userEvent.setup()
    vi.mocked(createDocumentFromFile).mockResolvedValue(documentCreationResult())
    renderPage()

    const input = await chooseFileMode(user)
    await user.upload(input, txtFile())

    // 확장자 기준 표시일 뿐이다 — 붙여넣기(`text`)와 구분되는 업로드 파일 형식임을
    // 화면이 TXT로 보여준다.
    expect(screen.getByText('안내문.txt')).toBeInTheDocument()
    expect(screen.getByText('TXT · 2KB')).toBeInTheDocument()

    await user.type(screen.getByLabelText('문서 제목'), '안내문')
    await user.click(screen.getByRole('button', { name: '쉬운 글로 바꾸기' }))

    expect(vi.mocked(createDocumentFromFile)).toHaveBeenCalledWith(
      expect.objectContaining({ name: '안내문.txt' }),
      'w1',
      '안내문',
    )
  })

  it('파일을 고른 뒤 초점이 <body>로 떨어지지 않는다', async () => {
    const user = userEvent.setup()
    renderPage()

    const input = await chooseFileMode(user)
    selectFileLikeBrowser(input, docxFile())

    // 대화상자가 닫힌 직후 초점을 갖고 있는 것은 방금 고른 그 파일 입력이다. 파일을
    // 고르면 그 입력이 `display:none`이 되므로, 화면이 초점을 옮겨 두지 않으면 초점은
    // <body>로 떨어진다 — 키보드 사용자는 Tab 위치를 잃고 낭독기는 무엇이 선택됐는지도,
    // 새로 나타난 카드도 알리지 못한다. 그렇게 감추기만 하는 리팩터가 다시 들어오면
    // 여기서 걸려야 한다.
    expect(document.activeElement).not.toBe(document.body)
    // jsdom은 CSS를 적용하지 않아 감춘 입력도 계속 초점을 받을 수 있다. 그래서 위
    // 단언만으로는 부족하고 「감춰진 입력에 초점이 남아 있지 않다」까지 함께 못박는다.
    expect(input).not.toHaveFocus()
  })

  it('파일을 고르면 초점이 선택한 파일 카드로 옮겨간다', async () => {
    const user = userEvent.setup()
    renderPage()

    const input = await chooseFileMode(user)
    selectFileLikeBrowser(input, docxFile())

    // 초점이 옮겨가는 것만으로 낭독기가 "선택한 파일 안내문.docx"를 읽는다 — 제거
    // 버튼에 초점을 주면 "제거"만 읽혀 무슨 파일인지 알 수 없다.
    const card = screen.getByRole('group', { name: '선택한 파일 안내문.docx' })
    expect(card).toHaveFocus()
    // 초점만 받고 탭 순서에는 끼지 않는다.
    expect(card).toHaveAttribute('tabindex', '-1')
  })

  it('제거하면 초점이 다시 파일 입력으로 돌아온다', async () => {
    const user = userEvent.setup()
    renderPage()

    const input = await chooseFileMode(user)
    await user.upload(input, docxFile())
    await user.click(screen.getByRole('button', { name: '안내문.docx 파일 제거' }))

    // 방금 누른 제거 버튼이 사라졌다. 선택 경로가 카드로 옮긴 초점이 이 복귀를 가로채면
    // 안 된다 — 두 경로는 서로 다른 표시를 보고 각자의 자리로만 초점을 옮긴다.
    expect(input).toHaveFocus()
  })

  it('제거하면 카드가 사라지고 같은 파일을 다시 고를 수 있다', async () => {
    const user = userEvent.setup()
    renderPage()

    const input = await chooseFileMode(user)
    await user.upload(input, docxFile())
    await user.click(screen.getByRole('button', { name: '안내문.docx 파일 제거' }))

    expect(screen.queryByText('안내문.docx')).not.toBeInTheDocument()
    // 상태만 비우고 DOM 값을 남기면 브라우저가 "값이 그대로"라고 보아 change를 내지
    // 않는다 — 방금 지운 파일을 다시 고르지 못하는 흔한 고장이다.
    expect(input.value).toBe('')

    await user.upload(input, docxFile())
    expect(screen.getByText('안내문.docx')).toBeInTheDocument()
  })

  it('제거한 파일은 제출에도 쓰이지 않는다', async () => {
    const user = userEvent.setup()
    renderPage()

    const input = await chooseFileMode(user)
    await user.upload(input, docxFile())
    await user.click(screen.getByRole('button', { name: '안내문.docx 파일 제거' }))
    await user.type(screen.getByLabelText('문서 제목'), '안내문')
    await user.click(screen.getByRole('button', { name: '쉬운 글로 바꾸기' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('변환할 파일을 선택해 주세요.')
    expect(vi.mocked(createDocumentFromFile)).not.toHaveBeenCalled()
  })

  it('글자 수는 상한의 80% 미만이면 보조색, 그 이상이면 주의색으로 알린다', async () => {
    const user = userEvent.setup()
    renderPage()

    const threshold = MAX_CHARS * 0.8
    await user.click(screen.getByLabelText('바꿀 글'))
    await user.paste('가 가 가 ' + '가'.repeat(threshold - 7))

    const belowCounter = screen.getByText(`${(threshold - 1).toLocaleString('ko-KR')} / 20,000자`)
    expect(belowCounter).toHaveClass('text-muted-foreground')
    expect(belowCounter).not.toHaveClass('text-warning')

    await user.paste('가')

    const atCounter = screen.getByText(`${threshold.toLocaleString('ko-KR')} / 20,000자`)
    expect(atCounter).toHaveClass('text-warning')
    // 80%는 아직 오류가 아니다 — 입력은 유효한 상태로 남는다.
    expect(screen.getByLabelText('바꿀 글')).toHaveAttribute('aria-invalid', 'false')
  })

  it('1,000자부터 긴 문서 처리 시간 안내를, 5,000자부터 문단 분할 안내를 보인다', async () => {
    const user = userEvent.setup()
    renderPage()

    await user.click(screen.getByLabelText('바꿀 글'))
    await user.paste('가'.repeat(LONG_TEXT_WARNING_CHARS))

    expect(
      screen.getByText(
        '긴 문서입니다. 변환에 시간이 더 걸릴 수 있으니 필요 크레딧을 확인해 주세요.',
      ),
    ).toBeInTheDocument()
    expect(
      screen.queryByText('긴 문서입니다. 문단을 나누어 변환하면 결과를 검토하기 더 쉽습니다.'),
    ).not.toBeInTheDocument()

    await user.paste('가'.repeat(VERY_LONG_TEXT_WARNING_CHARS - LONG_TEXT_WARNING_CHARS))

    expect(
      screen.queryByText(
        '긴 문서입니다. 변환에 시간이 더 걸릴 수 있으니 필요 크레딧을 확인해 주세요.',
      ),
    ).not.toBeInTheDocument()
    expect(
      screen.getByText('긴 문서입니다. 문단을 나누어 변환하면 결과를 검토하기 더 쉽습니다.'),
    ).toBeInTheDocument()
  })

  describe('크레딧 안내 (C2)', () => {
    it('필요 크레딧은 100자마다 0.1을 올림하고, 가용 조회 전에는 필요 크레딧만 보여준다', async () => {
      const user = userEvent.setup()
      // beforeEach가 조회 실패를 기본값으로 둔다 — "가용"이 끝까지 나타나지 않는다.
      renderPage()

      await user.click(screen.getByLabelText('바꿀 글'))
      await user.paste('가'.repeat(1001))

      expect(screen.getByText('필요 크레딧 1.1')).toBeInTheDocument()
      expect(screen.queryByText(/가용/)).not.toBeInTheDocument()
    })

    it('가용 크레딧 조회가 성공하면 필요 크레딧 옆에 가용을 덧붙인다', async () => {
      vi.mocked(getWorkspaceCredits).mockResolvedValue(workspaceCredits({ available: 5 }))
      const user = userEvent.setup()
      renderPage()

      await user.click(screen.getByLabelText('바꿀 글'))
      await user.paste('가'.repeat(2000))

      expect(await screen.findByText('필요 크레딧 2 / 가용 5')).toBeInTheDocument()
    })

    it('1,000자 경계 — 정확히 1,000자는 1크레딧, 1자만 넘겨도 1.1크레딧이다', async () => {
      const user = userEvent.setup()
      renderPage()

      await user.click(screen.getByLabelText('바꿀 글'))
      await user.paste('가'.repeat(1000))

      expect(screen.getByText('필요 크레딧 1')).toBeInTheDocument()

      await user.paste('가')

      expect(screen.getByText('필요 크레딧 1.1')).toBeInTheDocument()
    })

    it('집행이 꺼져 있으면 필요/가용 옆에 그 사실을 덧붙인다', async () => {
      vi.mocked(getWorkspaceCredits).mockResolvedValue(
        workspaceCredits({ available: 5, enforced: false }),
      )
      const user = userEvent.setup()
      renderPage()

      await user.click(screen.getByLabelText('바꿀 글'))
      await user.paste('가'.repeat(2000))

      expect(
        await screen.findByText('필요 크레딧 2 / 가용 5 (지금은 집행되지 않습니다)'),
      ).toBeInTheDocument()
    })

    it('집행 중이면 그 안내를 보여주지 않는다', async () => {
      vi.mocked(getWorkspaceCredits).mockResolvedValue(
        workspaceCredits({ available: 5, enforced: true }),
      )
      const user = userEvent.setup()
      renderPage()

      await user.click(screen.getByLabelText('바꿀 글'))
      await user.paste('가'.repeat(2000))

      await screen.findByText('필요 크레딧 2 / 가용 5')
      expect(screen.queryByText(/지금은 집행되지 않습니다/)).not.toBeInTheDocument()
    })

    it('워크스페이스당 한 번만 조회한다', async () => {
      vi.mocked(getWorkspaceCredits).mockResolvedValue(workspaceCredits({ available: 5 }))
      const user = userEvent.setup()
      renderPage()

      await screen.findByText(/필요 크레딧/)
      vi.mocked(getWorkspaceCredits).mockClear()

      await user.click(screen.getByLabelText('바꿀 글'))
      await user.paste('가')
      await user.paste('나')

      expect(vi.mocked(getWorkspaceCredits)).not.toHaveBeenCalled()
    })

    it('크레딧이 부족해 402를 받으면 서버 문구와 필요·가용 크레딧을 함께 보여준다', async () => {
      const user = userEvent.setup()
      vi.mocked(createDocumentFromText).mockRejectedValue(
        new ApiError(402, '크레딧이 부족합니다. 상위 플랜을 선택해 주세요.', null, null, 1, 2),
      )
      renderPage()

      await user.type(screen.getByLabelText('문서 제목'), '청년 월세 지원 안내')
      await user.type(screen.getByLabelText('바꿀 글'), '신청 방법을 자세히 안내합니다')
      await user.click(screen.getByRole('button', { name: '쉬운 글로 바꾸기' }))

      expect(await screen.findByRole('alert')).toHaveTextContent(
        '크레딧이 부족합니다. 상위 플랜을 선택해 주세요. 필요 2 · 가용 1',
      )
      expect(screen.queryByRole('heading', { name: '변환 화면' })).not.toBeInTheDocument()
    })

    // 202가 X-Credit-Balance를 실으면 setAvailableCredits를 부른다 — 대부분 곧바로
    // navigate로 덮이는 「보험」 갱신이라 화면에 남는 값으로는 관찰되지 않는다. 이
    // 테스트는 그 값이 있어도(4) 제출·이동이 그대로 성공한다는 것만 고정한다.
    it('202가 X-Credit-Balance를 실어도 제출은 그대로 성공한다', async () => {
      const user = userEvent.setup()
      vi.mocked(createDocumentFromText).mockResolvedValue(documentCreationResult({}, 4))
      renderPage()

      await user.type(screen.getByLabelText('문서 제목'), '청년 월세 지원 안내')
      await user.type(screen.getByLabelText('바꿀 글'), '신청 방법을 자세히 안내합니다')
      await user.click(screen.getByRole('button', { name: '쉬운 글로 바꾸기' }))

      expect(await screen.findByRole('heading', { name: '변환 화면' })).toBeInTheDocument()
    })
  })

  describe('개인정보 경고용 검출 (422)', () => {
    /** `X-Personal-Data-Kinds`가 실린 422 — `createDocumentFromText`·`createDocumentFromFile`이 던진다. */
    function personalDataDetected(kinds: string[] = ['rrn']): ApiError {
      return new ApiError(
        422,
        '개인정보로 보이는 내용이 있습니다. 확인 후 다시 시도하세요.',
        null,
        null,
        null,
        null,
        kinds,
      )
    }

    it('붙여넣기에서 검출되면 경고와 "이대로 진행"이 보이고, 누르면 재전송되어 성공한다', async () => {
      const user = userEvent.setup()
      vi.mocked(createDocumentFromText)
        .mockRejectedValueOnce(personalDataDetected())
        .mockResolvedValueOnce(documentCreationResult())
      renderPage()

      await user.type(screen.getByLabelText('문서 제목'), '주민등록번호 안내')
      await user.type(
        screen.getByLabelText('바꿀 글'),
        '주민등록번호는 900101-1234568 입니다 확인해 주세요',
      )
      await user.click(screen.getByRole('button', { name: '쉬운 글로 바꾸기' }))

      const warning = await screen.findByRole('alert')
      const proceed = within(warning).getByRole('button', { name: '이대로 진행' })

      await user.click(proceed)

      expect(vi.mocked(createDocumentFromText)).toHaveBeenNthCalledWith(
        1,
        '주민등록번호는 900101-1234568 입니다 확인해 주세요',
        'w1',
        '주민등록번호 안내',
      )
      expect(vi.mocked(createDocumentFromText)).toHaveBeenNthCalledWith(
        2,
        '주민등록번호는 900101-1234568 입니다 확인해 주세요',
        'w1',
        '주민등록번호 안내',
        true,
      )
      expect(await screen.findByRole('heading', { name: '변환 화면' })).toBeInTheDocument()
    })

    it('파일 업로드에서 검출되면 경고와 "이대로 진행"이 보이고, 누르면 재전송되어 성공한다', async () => {
      const user = userEvent.setup()
      vi.mocked(createDocumentFromFile)
        .mockRejectedValueOnce(personalDataDetected(['card']))
        .mockResolvedValueOnce(documentCreationResult())
      renderPage()

      const input = await chooseFileMode(user)
      await user.upload(input, docxFile())
      await user.type(screen.getByLabelText('문서 제목'), '카드번호 안내')
      await user.click(screen.getByRole('button', { name: '쉬운 글로 바꾸기' }))

      const warning = await screen.findByRole('alert')
      await user.click(within(warning).getByRole('button', { name: '이대로 진행' }))

      expect(vi.mocked(createDocumentFromFile)).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ name: '안내문.docx' }),
        'w1',
        '카드번호 안내',
        true,
      )
      expect(await screen.findByRole('heading', { name: '변환 화면' })).toBeInTheDocument()
    })

    it('검출 없이 일반 422를 받으면 경고 대신 일반 오류 문단을 보여준다', async () => {
      const user = userEvent.setup()
      vi.mocked(createDocumentFromText).mockRejectedValue(
        new ApiError(422, '지원 형식: docx, pdf, hwpx, txt'),
      )
      renderPage()

      await user.type(screen.getByLabelText('문서 제목'), '안내문')
      await user.type(screen.getByLabelText('바꿀 글'), '충분한 단어가 있는 본문')
      await user.click(screen.getByRole('button', { name: '쉬운 글로 바꾸기' }))

      expect(await screen.findByRole('alert')).toHaveTextContent('지원 형식: docx, pdf, hwpx, txt')
      expect(screen.queryByRole('button', { name: '이대로 진행' })).not.toBeInTheDocument()
    })

    it('경고가 뜬 뒤 본문을 바꾸면 경고가 사라진다 — 그 경고는 지운 입력에만 해당한다', async () => {
      const user = userEvent.setup()
      vi.mocked(createDocumentFromText).mockRejectedValue(personalDataDetected())
      renderPage()

      await user.type(screen.getByLabelText('문서 제목'), '주민등록번호 안내')
      await user.type(
        screen.getByLabelText('바꿀 글'),
        '주민등록번호는 900101-1234568 입니다 확인해 주세요',
      )
      await user.click(screen.getByRole('button', { name: '쉬운 글로 바꾸기' }))
      await screen.findByRole('alert')

      await user.type(screen.getByLabelText('바꿀 글'), ' 추가 입력')

      expect(screen.queryByRole('button', { name: '이대로 진행' })).not.toBeInTheDocument()
    })

    it(
      '제목을 바꾼 뒤 "이대로 진행"을 누르면 바뀐 현재 제목으로 재전송한다 ' +
        '(경고가 떴을 때의 옛 값을 클로저에 가둔 채 재전송하면 안 된다)',
      async () => {
        const user = userEvent.setup()
        vi.mocked(createDocumentFromText)
          .mockRejectedValueOnce(personalDataDetected())
          .mockResolvedValueOnce(documentCreationResult())
        renderPage()

        await user.type(screen.getByLabelText('문서 제목'), '처음 제목')
        await user.type(
          screen.getByLabelText('바꿀 글'),
          '주민등록번호는 900101-1234568 입니다 확인해 주세요',
        )
        await user.click(screen.getByRole('button', { name: '쉬운 글로 바꾸기' }))
        await screen.findByRole('alert')

        // 제목은 본문·파일·모드가 아니므로 바꿔도 경고가 남아 있다 — "이대로 진행"이
        // 재전송 시점에 현재 제목을 다시 읽는지가 이 테스트의 요점이다.
        await user.type(screen.getByLabelText('문서 제목'), ' (수정됨)')
        await user.click(screen.getByRole('button', { name: '이대로 진행' }))

        expect(vi.mocked(createDocumentFromText)).toHaveBeenNthCalledWith(
          2,
          '주민등록번호는 900101-1234568 입니다 확인해 주세요',
          'w1',
          '처음 제목 (수정됨)',
          true,
        )
        expect(await screen.findByRole('heading', { name: '변환 화면' })).toBeInTheDocument()
      },
    )
  })

  it('안내 카드의 지원 형식·크기는 코드 상수에서 나온다', () => {
    renderPage()

    const guide = screen.getByRole('region', { name: '이 작업에서 일어나는 일' })
    expect(within(guide).getByText(EXPECTED_FORMATS)).toBeInTheDocument()
    expect(
      within(guide).getByText(`${(MAX_UPLOAD_BYTES / 1024 / 1024).toLocaleString('ko-KR')}MB 이내`),
    ).toBeInTheDocument()
    expect(
      within(guide).getByText(`한 번에 ${MAX_CHARS.toLocaleString('ko-KR')}자까지`),
    ).toBeInTheDocument()
  })

  it('머리말과 입력 영역에서 중복 안내를 제거한다', () => {
    renderPage()

    expect(screen.queryByText(SERVICE_DEFINITION)).not.toBeInTheDocument()
    expect(screen.queryByText(/· 새 변환/)).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: '원문 입력' })).not.toBeInTheDocument()
    expect(
      screen.queryByText('가능하면 문서의 글을 복사해 붙여넣어 주세요. 파일도 올릴 수 있습니다.'),
    ).not.toBeInTheDocument()
    expect(screen.queryByText('변환할 내용을 어떻게 넣을까요?')).not.toBeInTheDocument()
    expect(
      screen.getByText('원문에 있는 내용만 짧은 문장과 쉬운 표현으로 바꾼 초안을 만듭니다.'),
    ).toBeInTheDocument()
  })

  it('제안은 한 건만, 대표 행동보다 아래에 보여준다', async () => {
    // 네 조건이 모두 있는 목록이다. 규칙의 우선순위는 nextAction.test.ts가 고정하고,
    // 여기서는 "화면에 하나만 나온다"만 본다.
    vi.mocked(listDocuments).mockResolvedValue(
      documentPage([
        documentItem({ id: 'd1', conversion_id: 'c1', status: 'failed', title: '실패 문서' }),
        documentItem({ id: 'd2', conversion_id: 'c2', status: 'processing', title: '진행 문서' }),
        documentItem({
          id: 'd3',
          conversion_id: 'c3',
          status: 'done',
          reviewed_at: null,
          title: '초안 문서',
        }),
      ]),
    )
    renderPage()

    const suggestion = await screen.findByRole('complementary', { name: '다음 할 일' })
    expect(within(suggestion).getAllByRole('link')).toHaveLength(1)
    expect(within(suggestion).getByText('쉬운 글 초안을 검수해 주세요')).toBeInTheDocument()
    expect(within(suggestion).getByRole('link', { name: '‘초안 문서’ 검수 열기' })).toHaveAttribute(
      'href',
      '/conversions/c3',
    )

    // 대표 행동은 여전히 제출 버튼 하나뿐이다(§5.3, §14) — 제안은 링크로만 나타난다.
    expect(screen.getAllByRole('button', { name: '쉬운 글로 바꾸기' })).toHaveLength(1)
    expect(within(suggestion).queryByRole('button')).not.toBeInTheDocument()
  })

  it('검수가 모두 끝났으면 홈에 완료 문서 안내와 링크를 표시하지 않는다', async () => {
    vi.mocked(listDocuments).mockResolvedValue(
      documentPage([
        documentItem({
          status: 'done',
          conversion_id: 'c1',
          reviewed_at: null,
          feedback_submitted_at: '2026-09-12T01:00:00Z',
          title: '완료 문서',
        }),
        documentItem({
          id: 'd2',
          status: 'done',
          conversion_id: 'c2',
          reviewed_at: '2026-09-12T01:00:00Z',
          feedback_submitted_at: null,
        }),
      ]),
    )
    await act(async () => {
      renderPage()
    })
    expect(listDocuments).toHaveBeenCalled()
    expect(screen.queryByRole('complementary', { name: '다음 할 일' })).not.toBeInTheDocument()
    expect(screen.queryByText('검수한 내용을 파일로 내려받을 수 있습니다')).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /문서 열기/ })).not.toBeInTheDocument()
  })

  it('목록 조회가 실패해도 문서 등록은 그대로 동작한다', async () => {
    const user = userEvent.setup()
    vi.mocked(listDocuments).mockRejectedValue(new ApiError(500, '문서를 불러오지 못했습니다'))
    vi.mocked(createDocumentFromText).mockResolvedValue(documentCreationResult())
    renderPage()

    await user.type(screen.getByLabelText('문서 제목'), '청년 월세 지원 안내')
    await user.type(screen.getByLabelText('바꿀 글'), '신청 방법을 자세히 안내합니다')
    await user.click(screen.getByRole('button', { name: '쉬운 글로 바꾸기' }))

    expect(await screen.findByRole('heading', { name: '변환 화면' })).toBeInTheDocument()
    // 보조 제안이 실패한 것을 오류로 알리지 않는다 — 핵심 흐름을 가리는 소음이다.
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.queryByRole('complementary', { name: '다음 할 일' })).not.toBeInTheDocument()
  })

  it('이 화면이 곧 새 변환이므로 문서가 없으면 아무것도 제안하지 않는다', async () => {
    renderPage()

    expect(await screen.findByRole('button', { name: '쉬운 글로 바꾸기' })).toBeInTheDocument()
    expect(screen.queryByRole('complementary', { name: '다음 할 일' })).not.toBeInTheDocument()
  })

  it('제안 근거는 지금 고른 작업 공간으로 좁혀 조회한다', async () => {
    renderPage({
      workspaces: [workspaceItem({ id: 'w1' }), workspaceItem({ id: 'w2', name: '민원 안내' })],
      currentId: 'w2',
    })

    await screen.findByRole('button', { name: '쉬운 글로 바꾸기' })
    expect(vi.mocked(listDocuments)).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceId: 'w2' }),
      expect.anything(),
    )
    // 좁히지 않은 조회가 한 번도 끼지 않았는지까지 본다 — 아래 「작업 공간이 정해지기
    // 전에는 부르지 않는다」와 같은 사실을 조회 인자 쪽에서 못박는다.
    for (const [params] of vi.mocked(listDocuments).mock.calls) {
      expect(params?.workspaceId).toBe('w2')
    }
  })

  it('작업 공간이 정해지기 전에는 문서 목록을 조회하지 않는다', async () => {
    renderPage({ workspaces: [], currentId: null })

    // 화면이 다 그려지고 effect가 돌 기회를 준 뒤에 본다.
    await screen.findByRole('button', { name: '쉬운 글로 바꾸기' })

    // 재는 것은 「제안이 안 보인다」가 아니라 **호출 자체가 없다**는 사실이다.
    // 작업 공간을 아직 모르는 채로 조회하면 요청에 workspace_id가 빠지고 서버는 기본
    // 범위로 답한다. 그 응답이 근거로 들어오면 화면은 "‘복지정책팀’ · 새 변환"이라고
    // 말하면서 다른 작업 공간의 문서 제목을 이어서 검수하라고 권하게 된다. 넓게 불러
    // 두고 화면에서만 거르는 방식으로 되돌리면 그 제목은 이미 브라우저에 와 있으므로,
    // 빈 화면을 재는 것으로는 회귀를 잡지 못한다.
    expect(vi.mocked(listDocuments)).not.toHaveBeenCalled()
    expect(screen.queryByRole('complementary', { name: '다음 할 일' })).not.toBeInTheDocument()
  })

  it('작업 공간이 정해지면 그때 그 작업 공간으로 좁혀 조회한다', async () => {
    vi.mocked(listDocuments).mockResolvedValue(
      documentPage([
        documentItem({
          id: 'd1',
          conversion_id: 'c1',
          status: 'done',
          reviewed_at: null,
          title: '민원 안내문',
        }),
      ]),
    )
    const { rerender } = render(page({ workspaces: [], currentId: null }))
    await screen.findByRole('button', { name: '쉬운 글로 바꾸기' })
    expect(vi.mocked(listDocuments)).not.toHaveBeenCalled()

    // 목록이 도착했다. 미룬 조회는 여기서 나가야 한다 — 안 부르는 것이 아니라 늦게
    // 부르는 것이 이 갈래의 값이다.
    rerender(
      page({ workspaces: [workspaceItem({ id: 'w2', name: '민원 안내' })], currentId: 'w2' }),
    )

    expect(await screen.findByRole('complementary', { name: '다음 할 일' })).toBeInTheDocument()
    expect(vi.mocked(listDocuments)).toHaveBeenCalledTimes(1)
    expect(vi.mocked(listDocuments)).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceId: 'w2' }),
      expect.anything(),
    )
  })

  it('작업 공간을 바꾸면 이전 작업 공간의 제안이 화면에 남지 않는다', async () => {
    vi.mocked(listDocuments).mockResolvedValueOnce(
      documentPage([
        documentItem({
          id: 'd1',
          conversion_id: 'c1',
          status: 'done',
          reviewed_at: null,
          title: '복지정책팀 문서',
        }),
      ]),
    )
    const { rerender } = render(
      page({ workspaces: [workspaceItem({ id: 'w1', name: '복지정책팀' })], currentId: 'w1' }),
    )
    expect(await screen.findByText(/복지정책팀 문서/)).toBeInTheDocument()

    // 새 작업 공간의 응답은 아직 오지 않았다.
    vi.mocked(listDocuments).mockReturnValue(new Promise(() => undefined))
    rerender(
      page({ workspaces: [workspaceItem({ id: 'w2', name: '민원 안내' })], currentId: 'w2' }),
    )

    // 응답을 기다리는 동안 이전 공간의 제목이 남아 있으면, 화면은 민원 안내에서 작업
    // 중이라고 말하면서 복지정책팀 문서를 이어서 하라고 권하게 된다.
    expect(screen.queryByText(/복지정책팀 문서/)).not.toBeInTheDocument()
    expect(screen.queryByRole('complementary', { name: '다음 할 일' })).not.toBeInTheDocument()
  })

  it('파일 모드에서 DOCX·HWPX 구조 변형과 PDF 추출 오류 가능성을 올리기 전에 알린다', async () => {
    const user = userEvent.setup()
    renderPage()

    await chooseFileMode(user)

    const notice = screen.getByRole('region', { name: '파일 형식별 안내' })
    expect(
      within(notice).getByText(/DOCX·HWPX는 원본 구조와 서식을 최대한 유지하지만/),
    ).toBeInTheDocument()
    expect(within(notice).getByText(/일부 구조가 바뀔 수 있습니다/)).toBeInTheDocument()
    expect(
      within(notice).getByText(/PDF는 .* 텍스트가 일부 누락되거나 잘못 추출될 수 있습니다/),
    ).toBeInTheDocument()
    expect(
      within(notice).getByText(/결과는 레이아웃과 스타일 없이 TXT로 내려받습니다/),
    ).toBeInTheDocument()
  })

  /**
   * 형식 제약은 정보이지 행동이 아니다. 경고 자체를 버튼·링크로 만들면
   * 사용자가 추가 확인이나 설정을 해야 한다고 오해한다.
   */
  it('파일 형식별 안내를 조작 요소로 만들지 않는다', async () => {
    const user = userEvent.setup()
    renderPage()

    await chooseFileMode(user)

    const notice = screen.getByRole('region', { name: '파일 형식별 안내' })
    expect(within(notice).queryByRole('button')).not.toBeInTheDocument()
    expect(within(notice).queryByRole('link')).not.toBeInTheDocument()
  })

  it('파일을 고른 뒤에도 형식별 안내가 남는다', async () => {
    const user = userEvent.setup()
    renderPage()

    const input = await chooseFileMode(user)
    await user.upload(input, pdfFile())

    expect(screen.getByRole('group', { name: '선택한 파일 안내문.pdf' })).toBeInTheDocument()
    expect(screen.getByRole('region', { name: '파일 형식별 안내' })).toBeInTheDocument()
  })

  describe('이메일 인증', () => {
    /** jsdom에는 없는 `scrollIntoView` — 배너 링크로 스크롤하는 효과를 여기서 흉내 낸다. */
    const scrollIntoView = vi.fn()

    beforeEach(() => {
      scrollIntoView.mockClear()
      Element.prototype.scrollIntoView = scrollIntoView
    })

    it('이메일이 인증되지 않았으면 배너와 인증 화면 링크를 보여준다', () => {
      renderPage({}, { user: userResponse({ email_verified: false }) })

      expect(screen.getByText('이메일 인증 후 문서를 변환할 수 있습니다.')).toBeInTheDocument()
      const link = screen.getByRole('link', { name: '이메일 인증하기' })
      expect(link).toHaveAttribute('href', '/verify-email')
      // §10 터치 대상 44px — 배너가 flex 컨테이너라 이 링크는 인라인 링크 예외에서 빠진다.
      // `min-h-11`(44px)이 이 앱의 다른 조작 대상과 같은 하한을 준다(e2e a11y.spec.ts E17).
      expect(link).toHaveClass('min-h-11', 'underline')
    })

    it('최초 렌더에서는 배너가 보여도 초점과 스크롤을 빼앗지 않는다', () => {
      renderPage({}, { user: userResponse({ email_verified: false }) })

      const link = screen.getByRole('link', { name: '이메일 인증하기' })
      // 초점·스크롤 피드백은 서버가 막았다는 403에 대한 응답이다 — 화면을 여는 것만으로
      // 사용자의 초점 위치를 가로채면 안 된다.
      expect(link).not.toHaveFocus()
      expect(scrollIntoView).not.toHaveBeenCalled()
    })

    it('이메일이 인증되었으면 배너를 보여주지 않는다', () => {
      renderPage()

      expect(
        screen.queryByText('이메일 인증 후 문서를 변환할 수 있습니다.'),
      ).not.toBeInTheDocument()
    })

    it('업로드가 403(이메일 미인증)으로 거절되면 일반 오류 대신 배너를 보여준다', async () => {
      const user = userEvent.setup()
      vi.mocked(createDocumentFromText).mockRejectedValue(
        new ApiError(403, '이메일 인증 후 문서를 변환할 수 있습니다'),
      )
      renderPage()

      await user.type(screen.getByLabelText('문서 제목'), '청년 월세 지원 안내')
      await user.type(screen.getByLabelText('바꿀 글'), '신청 방법을 자세히 안내합니다')
      await user.click(screen.getByRole('button', { name: '쉬운 글로 바꾸기' }))

      expect(
        await screen.findByText('이메일 인증 후 문서를 변환할 수 있습니다.'),
      ).toBeInTheDocument()
      expect(screen.getByRole('link', { name: '이메일 인증하기' })).toBeInTheDocument()
      // 같은 사실을 일반 오류 문단으로 한 번 더 말하지 않는다.
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(screen.queryByRole('heading', { name: '변환 화면' })).not.toBeInTheDocument()
    })

    it('403으로 배너가 새로 생기면 인증 링크로 초점을 옮기고 화면 안으로 스크롤한다', async () => {
      const user = userEvent.setup()
      vi.mocked(createDocumentFromText).mockRejectedValue(
        new ApiError(403, '이메일 인증 후 문서를 변환할 수 있습니다'),
      )
      renderPage()

      await user.type(screen.getByLabelText('문서 제목'), '청년 월세 지원 안내')
      await user.type(screen.getByLabelText('바꿀 글'), '신청 방법을 자세히 안내합니다')
      await user.click(screen.getByRole('button', { name: '쉬운 글로 바꾸기' }))

      const link = await screen.findByRole('link', { name: '이메일 인증하기' })
      // 배너만 켜면 화면 밖에 있을 수 있고 시각 변화도 없다 — 막혔다는 피드백은
      // 초점 이동과 스크롤로 준다. smooth가 아닌 즉시 스크롤이라 reduced-motion을
      // 해치지 않는다.
      expect(link).toHaveFocus()
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' })
    })

    it('배너가 이미 보일 때 403을 받아도 다시 초점을 옮기고 스크롤한다', async () => {
      const user = userEvent.setup()
      vi.mocked(createDocumentFromText).mockRejectedValue(
        new ApiError(403, '이메일 인증 후 문서를 변환할 수 있습니다'),
      )
      renderPage({}, { user: userResponse({ email_verified: false }) })

      const link = screen.getByRole('link', { name: '이메일 인증하기' })
      expect(link).not.toHaveFocus()
      expect(scrollIntoView).not.toHaveBeenCalled()

      await user.type(screen.getByLabelText('문서 제목'), '청년 월세 지원 안내')
      await user.type(screen.getByLabelText('바꿀 글'), '신청 방법을 자세히 안내합니다')
      await user.click(screen.getByRole('button', { name: '쉬운 글로 바꾸기' }))

      // 배너가 이미 true라 setEmailVerificationRequired(true)만으로는 화면이 바뀌지
      // 않는다 — 무반응처럼 보이지 않게 403마다 초점·스크롤을 반복한다.
      expect(link).toHaveFocus()
      expect(scrollIntoView).toHaveBeenCalledTimes(1)
      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' })
    })
  })
})
