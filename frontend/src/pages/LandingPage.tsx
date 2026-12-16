import { ArrowRight, FileCheck2, ShieldAlert } from 'lucide-react'
import { Link } from 'react-router-dom'

import { Badge } from '../components/ui/Badge'
import { DocumentExampleCards } from '../components/DocumentExampleCards'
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
 * 어떤 문서를 넣는 도구인지 보여 주는 입력 예시.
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

/**
 * 로그인 전 첫 화면.
 *
 * 기능 목록보다 정체성이 먼저다 — 독자(누구를 위한 글인가) · 입력(어떤 문서를 넣는가) ·
 * 초안(무엇이 나오는가)을 먼저 밝히고 체험 조건과 문서 작업 흐름을 안내한다.
 * 자세한 사용법과 형식별 제약은 가이드로 보낸다.
 */
export function LandingPage() {
  return (
    <article className="landing-root flex flex-col gap-12 pb-12 pt-3 sm:gap-16 md:pt-8 lg:gap-20">
      <header className="grid items-center gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(24rem,1fr)] lg:gap-12">
        <div>
          <p className="inline-flex items-center gap-2 rounded-full bg-[var(--landing-lime)] px-3 py-1.5 text-sm font-semibold text-[var(--landing-lime-ink)]">
            <FileCheck2 className="size-4" aria-hidden="true" />
            쉬운 글 변환 AI
          </p>
          <h1
            aria-label="어려운 글을 누구나 읽기 쉬운 글로"
            className="page-title landing-hero-title mt-5 max-w-xl"
          >
            어려운 글을 <span className="landing-highlight">누구나 읽기 쉬운 글</span>로
          </h1>
          <p className="body-copy mt-5 max-w-xl text-muted-foreground">{SERVICE_DEFINITION}</p>
          <div className="mt-7 flex flex-col gap-3 sm:flex-row">
            <Link to={SIGNUP_PATH} className={PRIMARY_LINK}>
              무료로 체험하기
              <ArrowRight className="size-[18px]" aria-hidden="true" />
            </Link>
            <a href={EXAMPLES_PATH} className={SECONDARY_LINK}>
              문서 예시 보기
            </a>
          </div>
          <div className="mt-5 max-w-xl border-t landing-divide pt-3">
            <p className="text-sm font-semibold landing-text-ink-2">
              카드 등록 없이 체험 5크레딧 · 기본 수준 기준 약 5,000자
            </p>
            <p className="mt-1 text-[13px] leading-[1.65] text-muted-foreground">
              가입·휴대폰 인증 후 번호당 1회 지급하며, 지급일부터 한 달 동안 사용할 수 있습니다.
              재변환에도 크레딧이 사용됩니다.
            </p>
          </div>
          {/* 고지는 회색 보조 문장이 아니라 검수 화면과 같은 경고 블록이다 — 확인은 자연스러운
              행동이 아니라 눈에 띄는 컴포넌트가 있어야 일어난다(GOV.UK AI 패턴). */}
          <p
            role="note"
            className="notice-warning mt-5 flex max-w-xl items-start gap-2 px-4 py-3 text-[15px] font-semibold leading-6"
          >
            <ShieldAlert className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
            {DRAFT_NOTICE}
          </p>
        </div>

        <div
          className="relative mx-auto w-full max-w-[240px] sm:max-w-[340px] lg:max-w-[580px]"
          role="img"
          aria-label="복잡한 문서가 짧고 읽기 쉬운 문장으로 바뀌는 모습"
        >
          <div aria-hidden="true" className="landing-glow landing-glow-start blur-xl" />
          <div aria-hidden="true" className="landing-glow landing-glow-end blur-xl" />
          <img
            src="/landing-document-flow.svg"
            alt="복잡한 문서가 짧고 읽기 쉬운 문장으로 바뀌는 모습"
            width={800}
            height={640}
            className="landing-flow-image landing-flow-image-light relative w-full"
            aria-hidden="true"
          />
          <img
            src="/landing-document-flow-dark.svg"
            alt="복잡한 문서가 짧고 읽기 쉬운 문장으로 바뀌는 모습"
            width={800}
            height={640}
            className="landing-flow-image landing-flow-image-dark relative w-full"
            aria-hidden="true"
          />
        </div>
      </header>

      <section aria-labelledby="landing-document-examples-heading">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
          <div className="max-w-2xl">
            <h2 id="landing-document-examples-heading" className="section-title">
              문서 예시 살펴보기
            </h2>
            <p className="supporting-copy mt-2 text-muted-foreground">
              가정통신문부터 고객 안내문까지, 원문과 비교하며 직접 고치고 문서로 내려받으세요.
            </p>
          </div>
          <a
            href={EXAMPLES_PATH}
            className="inline-flex min-h-11 shrink-0 items-center gap-2 font-semibold text-primary underline underline-offset-4"
          >
            예시 모두 보기
            <ArrowRight className="size-4" aria-hidden="true" />
          </a>
        </div>
        <DocumentExampleCards />
        <p className="supporting-copy mt-3 text-muted-foreground">{EXAMPLE_NOTICE}</p>
        <div className="mt-6 sm:mt-8">
          <section
            aria-labelledby="landing-example-heading"
            className="landing-card overflow-hidden"
          >
            <div className="border-b landing-divide px-5 py-4 md:px-6">
              <h3 id="landing-example-heading" className="text-lg font-bold text-foreground">
                뜻은 그대로, 문장은 쉽게
              </h3>
              <p className="mt-2 text-sm text-muted-foreground">
                어려운 표현을 쉽게 풀어 쓴 예시입니다. 결과는 직접 확인하고 고칠 수 있습니다.
              </p>
            </div>
            <div className="grid md:grid-cols-2">
              <figure className="border-b landing-divide p-5 md:border-r md:border-b-0 md:p-6">
                <figcaption className="flex items-center gap-2 text-sm font-semibold text-muted-foreground">
                  <span className="size-2 rounded-full bg-warning" aria-hidden="true" />
                  바꾸기 전
                </figcaption>
                <p className="mt-2 text-[16px] leading-7 text-foreground">
                  행사 참여를 희망하는 경우 신청 기한 내에 온라인 신청서를 제출하여야 합니다.
                </p>
              </figure>
              <figure className="landing-example-result p-5 md:p-6">
                <figcaption className="flex items-center gap-2 text-sm font-semibold landing-text-lime-ink">
                  <span
                    className="landing-example-icon flex size-5 items-center justify-center rounded-full"
                    aria-hidden="true"
                  >
                    <FileCheck2 className="size-3" />
                  </span>
                  쉬운 글 초안
                </figcaption>
                <p className="mt-2 text-[16px] font-medium leading-7 text-foreground">
                  행사에 참여하려면 신청 기간 안에 온라인 신청서를 보내세요.
                </p>
              </figure>
            </div>
          </section>
        </div>
      </section>

      <section aria-labelledby="landing-workflow-heading" className="landing-band p-6 md:p-8">
        <h2 id="landing-workflow-heading" className="section-title landing-band-heading">
          쉬운 글 만들기부터 문서로 저장하기까지
        </h2>
        <ol className="mt-6 grid gap-4 md:grid-cols-3">
          <li className="flex items-start gap-4 border-t border-white/20 pt-4 md:flex-col md:gap-3">
            <span
              aria-hidden="true"
              className="shrink-0 text-2xl leading-none font-bold tabular-nums text-[var(--landing-lime)]"
            >
              01
            </span>
            <div>
              <h3 className="landing-band-heading font-semibold">글을 붙여넣거나 문서 올리기</h3>
              <p className="supporting-copy landing-band-muted mt-2">
                텍스트, DOCX, HWPX, PDF를 넣고 읽기 수준을 고릅니다.
              </p>
            </div>
          </li>
          <li className="flex items-start gap-4 border-t border-white/20 pt-4 md:flex-col md:gap-3">
            <span
              aria-hidden="true"
              className="shrink-0 text-2xl leading-none font-bold tabular-nums text-[var(--landing-lime)]"
            >
              02
            </span>
            <div>
              <h3 className="landing-band-heading font-semibold">원문과 비교하며 고치기</h3>
              <p className="supporting-copy landing-band-muted mt-2">
                결과를 직접 편집하고, 아쉬운 문단만 다시 변환합니다. 어려운 낱말의 쉬운 표현도
                찾아볼 수 있습니다.
              </p>
            </div>
          </li>
          <li className="flex items-start gap-4 border-t border-white/20 pt-4 md:flex-col md:gap-3">
            <span
              aria-hidden="true"
              className="shrink-0 text-2xl leading-none font-bold tabular-nums text-[var(--landing-lime)]"
            >
              03
            </span>
            <div>
              <h3 className="landing-band-heading font-semibold">확인한 글 내려받기</h3>
              <p className="supporting-copy landing-band-muted mt-2">
                DOCX·HWPX는 올린 형식으로, 붙여넣은 글·TXT·PDF는 TXT로 내려받습니다.
              </p>
            </div>
          </li>
        </ol>
        <p className="supporting-copy landing-band-muted mt-5 border-t border-[rgba(247,245,239,0.14)] pt-4">
          DOCX·HWPX도 줄바꿈·표·쪽 배치가 달라질 수 있습니다. 구형 HWP·DOC는 HWPX·DOCX로 저장해
          주세요. PDF는 원본 서식을 유지하지 않습니다.
        </p>
      </section>

      <section
        aria-labelledby="landing-fit-heading"
        className="border-t landing-divide pt-6 sm:pt-8"
      >
        <p className="landing-eyebrow">이 서비스가 하는 일</p>
        <h2 id="landing-fit-heading" className="section-title mt-2">
          일상부터 학습과 업무까지
        </h2>
        <div className="mt-5 grid gap-5 md:grid-cols-2 md:gap-8">
          {FIT_GROUPS.map((group) => (
            <div key={group.title}>
              <h3 className="text-[15px] font-semibold text-foreground">{group.title}</h3>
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
        <p className="mt-5 text-sm text-muted-foreground">
          원문에 있는 내용만 쉬운 글로 바꾸는 것이 목표입니다.
        </p>
      </section>

      <section
        aria-labelledby="landing-plans-heading"
        className="border-t landing-divide pt-6 sm:pt-8"
      >
        <p className="landing-eyebrow">월 정기결제 상품 안내</p>
        <h2 id="landing-plans-heading" className="section-title mt-2">
          월 정기결제 플랜
        </h2>
        <p className="mt-2 text-sm text-muted-foreground">
          제공량과 가격만 다릅니다. 필요한 분량에 맞춰 고르세요.
        </p>

        <ul aria-label="월 정기결제 플랜 가격" className="mt-8 grid gap-4 md:grid-cols-3 lg:gap-6">
          {TARGET_PLANS.map((plan) => (
            <li key={plan.id} className="landing-plan-card flex flex-col bg-card p-5 lg:p-6">
              <h3 className="text-lg font-bold text-foreground">{plan.name}</h3>
              <p className="mt-1 grow text-sm leading-6 text-muted-foreground">{plan.audience}</p>
              <p className="mt-5 text-[clamp(1.5rem,2.6vw,2rem)] leading-tight font-extrabold tabular-nums text-foreground">
                {plan.monthlyPriceLabel}
                <span className="ml-1 text-sm font-semibold text-muted-foreground">/월</span>
              </p>
              <p className="mt-5 border-t landing-divide pt-4 text-sm font-semibold landing-text-lime-ink">
                월 {plan.monthlyCredits.toLocaleString('ko-KR')}크레딧
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                {plan.sourceCharacters}, {plan.pageEquivalent}
              </p>
            </li>
          ))}
        </ul>

        <div className="mt-8 grid gap-6 border-t landing-divide pt-6 md:grid-cols-2 md:gap-10">
          <div>
            <h3 className="text-[15px] font-semibold text-foreground">제공 기능 (세 플랜 공통)</h3>
            <ul className="mt-3 space-y-2 text-sm text-muted-foreground">
              {COMMON_PLAN_FEATURES.map((feature) => (
                <li key={feature.label} className="flex items-start gap-2">
                  <span
                    className="mt-2 size-1.5 shrink-0 rounded-full bg-[var(--landing-lime-dark)]"
                    aria-hidden="true"
                  />
                  <span>{feature.label}</span>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="text-[15px] font-semibold text-foreground">이용 조건</h3>
            <ul className="mt-3 space-y-2 text-sm leading-6 text-muted-foreground">
              <li>결제 승인일부터 한 달 동안 이용합니다.</li>
              <li>등록한 카드로 매월 자동 결제합니다.</li>
              <li>플랜·사용량 화면에서 구독 갱신 중단을 선택할 수 있습니다.</li>
            </ul>
          </div>
        </div>
      </section>
      <section
        aria-labelledby="landing-start-heading"
        className="landing-card bg-accent px-5 py-8 text-center sm:px-8 sm:py-12"
      >
        <h2 id="landing-start-heading" className="section-title">
          내 문서를 쉬운 글로 바꿔 보세요
        </h2>
        <div className="mt-5 flex flex-col justify-center gap-3 sm:flex-row">
          <Link to={SIGNUP_PATH} className={PRIMARY_LINK}>
            무료로 시작하기
            <ArrowRight className="size-[18px]" aria-hidden="true" />
          </Link>
          <a href={GUIDE_PATH} className={SECONDARY_LINK}>
            이용 가이드 보기
          </a>
        </div>
      </section>
    </article>
  )
}
