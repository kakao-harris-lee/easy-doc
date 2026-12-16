import { DOCUMENT_EXAMPLES, examplePath } from '../content/documentExamples'

export function DocumentExampleCards({ heading = 'h3' }: { readonly heading?: 'h2' | 'h3' }) {
  const Heading = heading
  return (
    <ul className="grid gap-3 md:grid-cols-3 lg:gap-5">
      {DOCUMENT_EXAMPLES.map((example) => (
        <li key={example.id}>
          <a
            href={examplePath(example)}
            aria-labelledby={`example-card-${example.id}`}
            className="group flex h-full min-h-16 items-start justify-between gap-3 rounded-2xl border border-border bg-card p-4 transition-colors duration-150 sm:p-5 hover:border-primary hover:bg-selection active:border-primary-active active:bg-selection"
          >
            <div className="min-w-0">
              <p className="w-fit rounded-full bg-accent px-2.5 py-1 text-xs font-semibold text-accent-foreground">
                {example.category}
              </p>
              <Heading
                id={`example-card-${example.id}`}
                className="mt-3 text-lg leading-snug font-bold text-foreground"
              >
                {example.title}
              </Heading>
              <p className="supporting-copy mt-2 hidden text-muted-foreground group-hover:text-selection-foreground group-active:text-selection-foreground sm:block">
                {example.summary}
              </p>
            </div>
            <span
              aria-hidden="true"
              className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full border border-input text-primary"
            >
              →
            </span>
          </a>
        </li>
      ))}
    </ul>
  )
}
