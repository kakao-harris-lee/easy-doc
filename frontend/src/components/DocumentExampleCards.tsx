import { ArrowRight } from 'lucide-react'

import { Reveal } from './Reveal'
import { DOCUMENT_EXAMPLES, examplePath } from '../content/documentExamples'

const LIST_CLASS = 'grid gap-3 md:grid-cols-3 lg:gap-5'

export function DocumentExampleCards({
  heading = 'h3',
  reveal = false,
}: {
  readonly heading?: 'h2' | 'h3'
  /** 랜딩에서만 켠다 — 카드가 차례로 떠오른다. 예시 목록 화면은 지금 그대로다. */
  readonly reveal?: boolean
}) {
  const Heading = heading
  const cards = (
    <>
      {DOCUMENT_EXAMPLES.map((example) => (
        <li key={example.id}>
          <a
            href={examplePath(example)}
            aria-labelledby={`example-card-${example.id}`}
            className="group flex h-full min-h-16 items-start justify-between gap-3 rounded-2xl border border-border bg-card p-4 transition-colors duration-150 sm:p-5 hover:border-primary hover:bg-selection active:border-primary-active active:bg-selection"
          >
            <div className="min-w-0">
              <p className="text-sm font-semibold text-muted-foreground group-hover:text-selection-foreground group-active:text-selection-foreground">
                {example.category}
              </p>
              <Heading
                id={`example-card-${example.id}`}
                className="mt-1 text-lg leading-snug font-bold text-foreground"
              >
                {example.title}
              </Heading>
              <p className="supporting-copy mt-2 hidden text-muted-foreground group-hover:text-selection-foreground group-active:text-selection-foreground sm:block">
                {example.summary}
              </p>
            </div>
            <ArrowRight
              aria-hidden="true"
              className="mt-1 size-[18px] shrink-0 text-muted-foreground group-hover:text-selection-foreground group-active:text-selection-foreground"
            />
          </a>
        </li>
      ))}
    </>
  )

  if (reveal) {
    return (
      <Reveal as="ul" stagger className={LIST_CLASS}>
        {cards}
      </Reveal>
    )
  }
  return <ul className={LIST_CLASS}>{cards}</ul>
}
