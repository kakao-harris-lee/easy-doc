import { ArrowRight, ShieldAlert } from 'lucide-react'
import { Link } from 'react-router-dom'

import { Badge } from '../components/ui/Badge'
import { DocumentExampleCards } from '../components/DocumentExampleCards'
import { Reveal } from '../components/Reveal'
import { EXAMPLE_NOTICE, EXAMPLES_PATH } from '../content/documentExamples'
import { DRAFT_NOTICE, SERVICE_DEFINITION } from '../content/identity'
import { COMMON_PLAN_FEATURES, TARGET_PLANS } from '../content/plans/targetPlans'
import { GUIDE_PATH, SIGNUP_PATH } from '../routes/paths'

const PRIMARY_LINK = 'landing-btn landing-btn-primary'
const SECONDARY_LINK = 'landing-btn landing-btn-outline'

interface FitGroup {
  title: string
  /**
   * 칩의 모양. 맞는 문서는 잉크 채움, 넣지 않는 문서는 외곽선이다 — 색만으로 구분하지
   * 않도록 제목이 함께 있다. Badge의 neutral 유틸리티 위에 덮는 랜딩 전용 클래스다
   * (유틸리티 레이어가 컴포넌트 레이어보다 늦게 적용되므로 덮어쓰기는 유틸리티
   * 클래스여야 한다).
   */
  chipClassName: string
  items: readonly string[]
}

/**
 * 어떤 문서를 넣는 도구인지 보여 주는 입력 예시. 문서 예시 구역 아래에 둔다.
 *
 * 문단을 늘리지 않고 칩으로만 적는다 — 사용자는 랜딩을 훑어 읽는다. 구현된 범위만
 * 적는다(DESIGN.md §2): 원문을 쉬운 글 초안으로 바꾸는 것이 전부라, 원문이 없는 글
 * 쓰기나 개인정보가 든 서류는 넣지 않는 쪽에 둔다.
 */
const FIT_GROUPS: readonly FitGroup[] = [
  {
    title: '이런 문서에 맞습니다',
    chipClassName: 'border-transparent bg-[var(--landing-ink)] text-[var(--landing-on-ink)]',
    items: ['학교 가정통신문', '서비스 이용 안내', '제품 설명', '행사 공지'],
  },
  {
    title: '이런 문서는 넣지 마세요',
    chipClassName:
      'border-[var(--landing-line)] bg-[var(--landing-surface)] text-[var(--landing-ink-2)]',
    items: ['개인정보가 담긴 글', '외부에 공개하지 않는 내부 문서'],
  },
]

interface WorkflowStep {
  title: string
  description: string
}

/** 잉크 밴드의 세 단계. 같은 마크업을 세 번 적지 않도록 데이터로 둔다. */
const WORKFLOW_STEPS: readonly WorkflowStep[] = [
  {
    title: '글을 붙여넣거나 문서 올리기',
    description: '텍스트, DOCX, HWPX, PDF를 넣고 읽기 수준을 고릅니다.',
  },
  {
    title: '원문과 비교하며 고치기',
    description: '결과를 직접 고치고, 아쉬운 문단만 다시 변환합니다.',
  },
  {
    title: '확인한 글 내려받기',
    description: 'DOCX·HWPX는 올린 형식으로, 그 밖에는 TXT로 내려받습니다.',
  },
]

/**
 * 로그인 전 첫 화면.
 *
 * 첫 화면에서 바꾸기 전후 문장을 바로 보여 준다 — 설명보다 결과가 빠르다. 그 아래로
 * 문서 예시와 맞는 문서, 작업 흐름, 요금, 가입 순서다. 자세한 사용법과 형식별 제약은
 * 가이드로 보낸다. 라임은 제목 한 구절과 바꾼 낱말에만 쓰는 형광펜이다.
 *
 * 첫 화면 밖의 구역은 스크롤하며 떠오른다(`components/Reveal.tsx`). 히어로 왼쪽 열은
 * 감싸지 않는다 — 데스크톱에서 처음부터 보이는 글을 숨겼다 되살리면 깜빡인다. 요금표는
 * stagger로 두지 않는다. 빈 카드 테두리가 먼저 보이기 때문이다.
 */
export function LandingPage() {
  return (
    <article className="landing-root flex flex-col gap-16 pb-12 pt-3 sm:gap-24 md:pt-8 lg:gap-32">
      <header className="landing-hero grid items-center gap-8 lg:grid-cols-2 lg:gap-16">
        <div>
          <h1
            aria-label="어려운 글을 누구나 읽기 쉬운 글로"
            className="page-title landing-hero-title max-w-xl"
          >
            어려운 글을 <span className="landing-highlight">누구나 읽기 쉬운 글</span>로
          </h1>
          <p className="body-copy mt-5 max-w-xl text-muted-foreground">{SERVICE_DEFINITION}</p>
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <Link to={SIGNUP_PATH} className={PRIMARY_LINK}>
              무료로 체험하기
              <ArrowRight className="size-[18px]" aria-hidden="true" />
            </Link>
            <a href={EXAMPLES_PATH} className={SECONDARY_LINK}>
              문서 예시 보기
            </a>
          </div>
          <p className="mt-6 max-w-xl text-sm font-semibold landing-text-ink-2">
            카드 등록 없이 체험 5크레딧 · 기본 수준 기준 약 5,000자
          </p>
          <p className="supporting-copy mt-1 max-w-xl text-muted-foreground">
            가입·휴대폰 인증 후 번호당 1회 지급하며, 지급일부터 한 달 동안 사용할 수 있습니다.
            재변환에도 크레딧이 사용됩니다.
          </p>
        </div>

        <Reveal stagger className="mx-auto w-full max-w-xl lg:max-w-none">
          <section
            aria-labelledby="landing-example-heading"
            className="landing-card overflow-hidden"
          >
            <div className="flex items-baseline justify-between gap-4 border-b landing-divide px-5 py-4 md:px-6">
              <h2 id="landing-example-heading" className="text-base font-bold text-foreground">
                뜻은 그대로, 문장은 쉽게
              </h2>
              <span className="shrink-0 text-sm text-muted-foreground">예시</span>
            </div>
            <figure className="border-b landing-divide bg-secondary px-5 py-5 md:px-6">
              <figcaption className="text-sm font-semibold text-muted-foreground">
                바꾸기 전
              </figcaption>
              <p className="mt-2 text-base leading-7 landing-text-ink-2">
                행사 <span className="landing-hard">참여를 희망하는 경우</span> 신청{' '}
                <span className="landing-hard">기한 내에</span> 온라인 신청서를{' '}
                <span className="landing-hard">제출하여야 합니다</span>.
              </p>
            </figure>
            <figure className="px-5 py-6 md:px-6">
              <figcaption className="text-sm font-bold text-foreground">쉬운 글 초안</figcaption>
              <p className="landing-example-text mt-2">
                행사에 <mark className="landing-highlight">참여하려면</mark> 신청{' '}
                <mark className="landing-highlight">기간 안에</mark> 온라인 신청서를{' '}
                <mark className="landing-highlight">보내세요</mark>.
              </p>
            </figure>
          </section>
          {/* 고지는 회색 보조 문장이 아니라 검수 화면과 같은 경고 블록이다 — 확인은 자연스러운
              행동이 아니라 눈에 띄는 컴포넌트가 있어야 일어난다(GOV.UK AI 패턴). */}
          <p
            role="note"
            className="notice-warning mt-3 flex items-start gap-2 px-4 py-3 text-[15px] font-semibold leading-6"
          >
            <ShieldAlert className="mt-0.5 size-[18px] shrink-0" aria-hidden="true" />
            {DRAFT_NOTICE}
          </p>
        </Reveal>
      </header>

      <section aria-labelledby="landing-document-examples-heading">
        <Reveal className="mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
          <div className="max-w-2xl">
            <h2 id="landing-document-examples-heading" className="section-title">
              문서 예시 살펴보기
            </h2>
            <p className="supporting-copy mt-2 text-muted-foreground">
              원문과 쉬운 글을 나란히 비교해 보세요.
            </p>
          </div>
          <a
            href={EXAMPLES_PATH}
            className="inline-flex min-h-11 shrink-0 items-center gap-2 font-semibold text-primary underline underline-offset-4"
          >
            예시 모두 보기
            <ArrowRight className="size-[18px]" aria-hidden="true" />
          </a>
        </Reveal>
        <DocumentExampleCards reveal />
        {/* 고지·칩·목표 문장은 한 덩어리로 차례차례 뜬다. p의 mt-3 은 래퍼로 옮겨
            겉보기 간격을 그대로 둔다. */}
        <Reveal stagger className="mt-3">
          <p className="supporting-copy text-muted-foreground">{EXAMPLE_NOTICE}</p>
          <div className="mt-8 grid gap-6 border-t landing-divide pt-6 md:grid-cols-2 md:gap-8">
            {FIT_GROUPS.map((group) => (
              <div key={group.title}>
                <h3 className="text-base font-bold text-foreground">{group.title}</h3>
                <ul className="mt-3 flex flex-wrap gap-2">
                  {group.items.map((item) => (
                    <li key={item}>
                      <Badge tone="neutral" withIcon={false} className={group.chipClassName}>
                        {item}
                      </Badge>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
          <p className="supporting-copy mt-4 text-muted-foreground">
            원문에 있는 내용만 쉬운 글로 바꾸는 것이 목표입니다.
          </p>
        </Reveal>
      </section>

      <Reveal
        as="section"
        aria-labelledby="landing-workflow-heading"
        className="landing-band p-6 md:p-8"
      >
        <h2 id="landing-workflow-heading" className="section-title landing-band-heading">
          넣고, 고치고, 내려받기
        </h2>
        <Reveal as="ol" stagger className="mt-6 grid gap-4 md:grid-cols-3 md:gap-6">
          {WORKFLOW_STEPS.map((step, index) => (
            <li
              key={step.title}
              className="flex items-start gap-4 border-t landing-band-divide pt-4 md:flex-col md:gap-3"
            >
              <span aria-hidden="true" className="landing-band-step">
                {index + 1}
              </span>
              <div>
                <h3 className="landing-band-heading font-semibold">{step.title}</h3>
                <p className="supporting-copy landing-band-muted mt-2">{step.description}</p>
              </div>
            </li>
          ))}
        </Reveal>
        <p className="supporting-copy landing-band-muted mt-6 border-t landing-band-divide pt-4">
          DOCX·HWPX도 줄바꿈·표·쪽 배치가 달라질 수 있고, PDF는 원본 서식을 유지하지 않습니다.
        </p>
      </Reveal>

      <section aria-labelledby="landing-plans-heading">
        <Reveal>
          <h2 id="landing-plans-heading" className="section-title">
            월 정기결제 플랜
          </h2>
          <p className="supporting-copy mt-2 text-muted-foreground">
            세 플랜은 제공량과 가격만 다릅니다.
          </p>
        </Reveal>

        <Reveal
          as="ul"
          aria-label="월 정기결제 플랜 가격"
          className="landing-card landing-plan-list mt-6 overflow-hidden"
        >
          {TARGET_PLANS.map((plan) => (
            <li
              key={plan.id}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-3 px-5 py-5 md:grid-cols-[minmax(0,14rem)_minmax(0,1fr)_minmax(9rem,auto)] md:items-center md:gap-x-8 md:px-6"
            >
              <div className="col-start-1 row-start-1">
                <h3 className="text-lg font-bold text-foreground">{plan.name}</h3>
                <p className="text-sm text-muted-foreground">{plan.audience}</p>
              </div>
              <div className="col-span-2 row-start-2 md:col-span-1 md:col-start-2 md:row-start-1">
                <p className="font-semibold tabular-nums text-foreground">
                  월 {plan.monthlyCredits.toLocaleString('ko-KR')}크레딧
                </p>
                <p className="text-sm text-muted-foreground">
                  {plan.sourceCharacters}, {plan.pageEquivalent}
                </p>
              </div>
              <p className="col-start-2 row-start-1 whitespace-nowrap text-right text-xl leading-tight font-bold tabular-nums text-foreground md:col-start-3 md:text-2xl">
                {plan.monthlyPriceLabel}
                <span className="ml-1 text-sm font-semibold text-muted-foreground">/월</span>
              </p>
            </li>
          ))}
        </Reveal>

        <Reveal stagger className="mt-6 grid gap-6 md:grid-cols-2 md:gap-8">
          <div>
            <h3 className="text-base font-bold text-foreground">세 플랜 공통 기능</h3>
            <ul className="supporting-copy mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
              {COMMON_PLAN_FEATURES.map((feature) => (
                <li key={feature.label}>{feature.label}</li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="text-base font-bold text-foreground">이용 조건</h3>
            <ul className="supporting-copy mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
              <li>결제 승인일부터 한 달 동안 이용합니다.</li>
              <li>등록한 카드로 매월 자동 결제합니다.</li>
              <li>플랜·사용량 화면에서 구독 갱신 중단을 선택할 수 있습니다.</li>
            </ul>
          </div>
        </Reveal>
      </section>

      <Reveal
        as="section"
        aria-labelledby="landing-start-heading"
        className="landing-card flex flex-col gap-5 px-5 py-6 sm:px-8 sm:py-8 lg:flex-row lg:items-center lg:justify-between"
      >
        <h2 id="landing-start-heading" className="section-title">
          내 문서를 쉬운 글로 바꿔 보세요
        </h2>
        <div className="flex flex-col gap-3 sm:flex-row">
          <Link to={SIGNUP_PATH} className={PRIMARY_LINK}>
            무료로 시작하기
            <ArrowRight className="size-[18px]" aria-hidden="true" />
          </Link>
          <a href={GUIDE_PATH} className={SECONDARY_LINK}>
            이용 가이드 보기
          </a>
        </div>
      </Reveal>
    </article>
  )
}
