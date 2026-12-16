import { forwardRef, type ButtonHTMLAttributes } from 'react'

import { cn } from '../../lib/utils'

type Variant = 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger'
type Size = 'sm' | 'md' | 'lg'

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant
  size?: Size
  loading?: boolean
  fullWidth?: boolean
}

const variants: Record<Variant, string> = {
  primary:
    'bg-primary text-primary-foreground enabled:hover:bg-primary-hover enabled:active:bg-primary-active',
  secondary:
    'border border-input bg-card text-foreground enabled:hover:bg-secondary enabled:active:bg-muted',
  outline:
    'border border-input bg-card text-foreground enabled:hover:bg-secondary enabled:active:bg-muted',
  ghost: 'bg-transparent text-foreground enabled:hover:bg-secondary enabled:active:bg-muted',
  danger:
    'bg-danger text-danger-foreground enabled:hover:brightness-95 enabled:active:brightness-90',
}

const sizes: Record<Size, string> = {
  sm: 'min-h-11 px-3 text-sm',
  md: 'min-h-11 px-4 text-sm',
  lg: 'min-h-12 px-5 text-base',
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      className,
      variant = 'primary',
      size = 'md',
      loading = false,
      fullWidth = false,
      disabled,
      children,
      ...props
    },
    ref,
  ) => (
    <button
      ref={ref}
      className={cn(
        // 포커스 링을 여기서 다시 정하지 않는다. `index.css` 의 `:focus-visible` 이
        // 3px·offset 2px·ring 색을 이미 그리고, DESIGN.md §11 이 요구하는 두께도 그
        // 한 곳에 있다. 예전에 있던 `focus-visible:outline-2` 삼종은 같은 말을 하면서
        // 두께만 2px 로 덮어써, 규정된 3px 이 앱 어디에도 그려지지 않게 만들었다.
        // 필라인 참조 언어(DESIGN.md §8.3): 버튼은 완전한 pill, 호버 전이는 150ms(§12),
        // active 피드백은 모든 변형에 1px 눌림을 공통으로 준다.
        'inline-flex min-w-0 items-center justify-center gap-2 whitespace-normal rounded-full py-2 text-center font-semibold transition-[background-color,color,border-color,translate] duration-150 enabled:active:translate-y-px disabled:cursor-not-allowed disabled:opacity-50',
        variants[variant],
        sizes[size],
        fullWidth && 'w-full',
        className,
      )}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...props}
    >
      {loading && (
        <span
          aria-hidden="true"
          className="size-4 animate-spin rounded-full border-2 border-current border-r-transparent motion-reduce:animate-none"
        />
      )}
      {children}
    </button>
  ),
)
Button.displayName = 'Button'
