import { useState } from 'react'
import { useParams } from 'react-router-dom'

import { DocumentExampleCards } from '../components/DocumentExampleCards'
import { TEXT_LINK } from '../components/layoutStyles'
import {
  DOCUMENT_EXAMPLES,
  EXAMPLE_NOTICE,
  EXAMPLES_DESCRIPTION,
  EXAMPLES_INTRO,
  EXAMPLES_PATH,
  exampleDescription,
  examplePath,
  findDocumentExample,
  type DocumentExample,
} from '../content/documentExamples'
import { GUIDE_PATH, HOME_PATH, LOGIN_PATH, SIGNUP_PATH } from '../routes/paths'
import { NotFoundPage } from './NotFoundPage'

const PANEL = 'rounded-2xl border border-border p-5 sm:p-7'

export function ExamplesPage() {
  return (
    <article className="mx-auto max-w-5xl space-y-8 py-4 sm:space-y-10 sm:py-8">
      <header>
        <a href={HOME_PATH} className={`inline-flex min-h-11 items-center ${TEXT_LINK}`}>
          홈
        </a>
        <h1 className="page-title mt-2">쉬운 글 예시</h1>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">{EXAMPLES_DESCRIPTION}</p>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">{EXAMPLES_INTRO}</p>
      </header>
      <DocumentExampleCards heading="h2" />
      <p className="text-sm leading-6 text-muted-foreground">{EXAMPLE_NOTICE}</p>
      <ExampleStart />
    </article>
  )
}

function ExampleStart() {
  return (
    <section className={`${PANEL} bg-card`} aria-label="예시로 변환 시작하기">
      <h2 className="section-title">예시로 시작하기</h2>
      <p className="mt-2 text-sm leading-6 text-muted-foreground">
        로그인 후 ‘예시 불러오기’를 선택하세요.
      </p>
      <p className="text-sm leading-6 text-muted-foreground">
        불러오기는 무료 · 변환 시 크레딧 사용
      </p>
      <div className="mt-4 grid grid-cols-2 gap-2 sm:flex sm:gap-3">
        <a
          href={SIGNUP_PATH}
          className="inline-flex min-h-11 items-center justify-center rounded-full bg-primary px-3 font-semibold text-primary-foreground transition-colors duration-150 hover:bg-primary-hover active:translate-y-px"
        >
          가입하기
        </a>
        <a
          href={LOGIN_PATH}
          className="inline-flex min-h-11 items-center justify-center rounded-full border border-input bg-card px-3 font-semibold text-foreground transition-colors duration-150 hover:bg-secondary active:bg-muted active:translate-y-px"
        >
          로그인
        </a>
      </div>
      {/* 버튼 라벨(가입하기·로그인)만으로는 링크가 어디로 가는지 읽히지 않아 설명이 있는 본문 링크를 함께 둔다. */}
      <p className="mt-3 text-sm leading-6">
        <a href={HOME_PATH} className={TEXT_LINK}>
          내 문서를 쉬운 글로 바꿔 보기
        </a>
      </p>
      <p className="mt-5 border-t border-border pt-4 text-sm leading-6 text-muted-foreground">
        가입·휴대폰 인증 후 5크레딧
        <br />
        번호당 1회 · 지급일부터 한 달{' '}
        <a href={GUIDE_PATH} className={TEXT_LINK}>
          체험 안내
        </a>
      </p>
    </section>
  )
}

/** 두 글은 SSR에 모두 남긴다. 모바일만 선택한 글을 보여주며 데스크톱은 나란히 비교한다. */
export function DocumentExampleArticle({ example }: { readonly example: DocumentExample }) {
  const [view, setView] = useState<'original' | 'simplified'>('simplified')
  return (
    <article className="mx-auto max-w-5xl space-y-8 py-4 sm:space-y-10 sm:py-8">
      <header>
        <a href={EXAMPLES_PATH} className={`inline-flex min-h-11 items-center ${TEXT_LINK}`}>
          모든 예시
        </a>
        <p className="mt-3 w-fit rounded-full bg-accent px-3 py-1 text-sm font-semibold text-accent-foreground">
          {example.category}
        </p>
        <h1 className="page-title mt-2">{example.title}</h1>
        {/* 검색 결과 설명문과 같은 문장이다 — 설명을 메타에만 두지 않는다. */}
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          {exampleDescription(example)}
        </p>
        <p className="mt-3 text-sm leading-6 text-muted-foreground">{EXAMPLE_NOTICE}</p>
      </header>
      <div className="space-y-3">
        <div
          role="group"
          aria-label="비교할 글"
          className="grid grid-cols-2 gap-1 rounded-xl bg-muted p-1 lg:hidden"
        >
          {(
            [
              ['original', '원문'],
              ['simplified', '쉬운 글'],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              aria-pressed={view === value}
              aria-controls={`example-${value}`}
              onClick={() => setView(value)}
              className={`min-h-11 rounded-lg px-3 text-sm font-semibold ${view === value ? 'bg-selection text-selection-foreground' : 'text-muted-foreground hover:bg-secondary hover:text-foreground'}`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="grid items-start gap-4 lg:grid-cols-2 lg:gap-6">
          <section
            id="example-original"
            className={`${PANEL} bg-card ${view === 'original' ? '' : 'hidden lg:block'}`}
            aria-labelledby="example-original-heading"
          >
            <h2 id="example-original-heading" className="section-title border-b border-border pb-3">
              원문
            </h2>
            <p className="body-copy mt-4 whitespace-pre-line text-foreground">{example.original}</p>
          </section>
          <section
            id="example-simplified"
            className={`${PANEL} bg-accent ${view === 'simplified' ? '' : 'hidden lg:block'}`}
            aria-labelledby="example-simplified-heading"
          >
            <h2
              id="example-simplified-heading"
              className="section-title border-b border-border pb-3"
            >
              쉬운 글
            </h2>
            <p className="body-copy mt-4 whitespace-pre-line text-foreground">
              {example.simplified}
            </p>
          </section>
        </div>
        <a
          className={`inline-flex min-h-11 items-center text-sm ${TEXT_LINK}`}
          href={`/example-files/${example.id}.txt`}
          download={`${example.category}-가상원문.txt`}
        >
          원문 TXT 다운로드
        </a>
      </div>
      <ExampleRationale example={example} />
      <div className="space-y-3">
        <details className="help-disclosure rounded-xl border border-border">
          <summary>
            <h2>바뀐 표현과 편집 제안</h2>
          </summary>
          <div className="space-y-4 px-4 pt-2 pb-5 text-sm leading-6 sm:px-6">
            <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
              {example.changes.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
            <dl className="space-y-3 border-t border-border pt-3">
              <div>
                <dt className="font-semibold text-muted-foreground">다듬기 전</dt>
                <dd className="mt-1 text-foreground">{example.editing.before}</dd>
              </div>
              <div>
                <dt className="font-semibold text-primary">편집 제안</dt>
                <dd className="mt-1 text-foreground">{example.editing.after}</dd>
              </div>
            </dl>
            <p className="text-muted-foreground">{example.editing.reason}</p>
          </div>
        </details>
        <details className="help-disclosure rounded-xl border border-border">
          <summary>
            <h2>공유 전 확인할 내용</h2>
          </summary>
          <ul className="list-disc space-y-2 pt-2 pr-4 pb-5 pl-9 text-sm leading-6 text-muted-foreground sm:pr-6 sm:pl-11">
            {example.checkPoints.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </details>
      </div>
      <OtherExamples currentId={example.id} />
      <ExampleStart />
    </article>
  )
}

/**
 * 「이 예시에서 바꾼 점」. 접는 상자에 넣지 않는다 — 이 글이 예시 페이지에서
 * 원문·쉬운 글 말고 유일하게 사람이 쓴 설명이라, 접으면 읽을 사람도 검색 엔진도
 * 본문으로 보지 않는다.
 */
function ExampleRationale({ example }: { readonly example: DocumentExample }) {
  return (
    <section className={`${PANEL} bg-card`} aria-labelledby="example-rationale-heading">
      <h2 id="example-rationale-heading" className="section-title">
        이 예시에서 바꾼 점
      </h2>
      <h3 className="mt-4 text-sm font-semibold text-foreground">누구를 위한 문서인지</h3>
      <p className="mt-1 text-sm leading-6 text-muted-foreground">{example.audience}</p>
      <h3 className="mt-4 text-sm font-semibold text-foreground">바꾼 점 3가지</h3>
      <ol className="mt-1 list-decimal space-y-2 pl-5 text-sm leading-6 text-muted-foreground">
        {example.rationale.map((point) => (
          <li key={point}>{point}</li>
        ))}
      </ol>
    </section>
  )
}

/** 지금 보는 예시를 뺀 나머지로 가는 길. 목록 페이지를 거치지 않아도 옮겨 갈 수 있다. */
function OtherExamples({ currentId }: { readonly currentId: string }) {
  return (
    <section aria-labelledby="other-examples-heading">
      <h2 id="other-examples-heading" className="section-title">
        다른 예시
      </h2>
      <ul className="mt-2 space-y-1 text-sm leading-6">
        {DOCUMENT_EXAMPLES.filter((item) => item.id !== currentId).map((item) => (
          <li key={item.id}>
            <a
              href={examplePath(item)}
              className={`inline-flex min-h-11 items-center ${TEXT_LINK}`}
            >
              {`${item.category} 쉬운 글 예시: ${item.title}`}
            </a>
          </li>
        ))}
      </ul>
    </section>
  )
}

export function DocumentExamplePage() {
  const { exampleId } = useParams()
  const example = findDocumentExample(exampleId)
  return example === undefined ? (
    <NotFoundPage />
  ) : (
    <DocumentExampleArticle key={example.id} example={example} />
  )
}
