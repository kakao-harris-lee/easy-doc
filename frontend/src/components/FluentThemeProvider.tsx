import {
  FluentProvider,
  createDarkTheme,
  createLightTheme,
  type BrandVariants,
  type Theme,
} from '@fluentui/react-components'
import type { ReactNode } from 'react'

import { ThemeProvider, useTheme } from '../theme'

/*
 * 필라인 참조의 잉크 램프. 실제 색은 아래에서 CSS 변수(--primary 등)로 덮어쓰므로
 * 이 램프는 덮지 않은 Fluent 내부 토큰의 중립 기준값 역할만 한다.
 */
const easyDocInk: BrandVariants = {
  10: '#12110F',
  20: '#1C1B18',
  30: '#262521',
  40: '#302F2A',
  50: '#3B3A34',
  60: '#464540',
  70: '#111111',
  80: '#2A2A28',
  90: '#54534D',
  100: '#6B6A65',
  110: '#8A887F',
  120: '#A8A398',
  130: '#C4C1B8',
  140: '#DCD9D0',
  150: '#ECEAE3',
  160: '#F5F3EF',
}

const lightTheme: Theme = {
  ...createLightTheme(easyDocInk),
  colorBrandBackground: 'var(--primary)',
  colorBrandBackgroundHover: 'var(--primary-hover)',
  colorBrandBackgroundPressed: 'var(--primary-hover)',
  colorBrandBackgroundSelected: 'var(--primary-hover)',
  colorBrandForeground1: 'var(--primary)',
  colorBrandForeground2: 'var(--primary-hover)',
  colorNeutralForegroundOnBrand: 'var(--primary-foreground)',
  colorNeutralBackground1: 'var(--card)',
  colorNeutralBackground2: 'var(--background)',
  colorNeutralBackground3: 'var(--muted)',
  colorNeutralBackground4: 'var(--secondary)',
  colorNeutralForeground1: 'var(--foreground)',
  colorNeutralForeground2: 'var(--muted-foreground)',
  colorNeutralForeground3: 'var(--muted-foreground)',
  colorNeutralForeground4: 'var(--muted-foreground)',
  colorNeutralStroke1: 'var(--border)',
  colorNeutralStroke2: 'var(--secondary)',
  colorNeutralStrokeAccessible: 'var(--input)',
  colorNeutralForegroundDisabled: 'var(--muted-foreground)',
  colorNeutralStrokeDisabled: 'var(--border)',
  borderRadiusMedium: '10px',
  borderRadiusLarge: '16px',
}

const darkTheme: Theme = {
  ...createDarkTheme(easyDocInk),
  colorBrandBackground: 'var(--primary)',
  colorBrandBackgroundHover: 'var(--primary-hover)',
  colorBrandBackgroundPressed: 'var(--primary-hover)',
  colorBrandBackgroundSelected: 'var(--primary-hover)',
  colorBrandForeground1: 'var(--primary)',
  colorBrandForeground2: 'var(--primary-hover)',
  colorNeutralForegroundOnBrand: 'var(--primary-foreground)',
  colorNeutralBackground1: 'var(--card)',
  colorNeutralBackground2: 'var(--background)',
  colorNeutralBackground3: 'var(--muted)',
  colorNeutralBackground4: 'var(--secondary)',
  colorNeutralForeground1: 'var(--foreground)',
  colorNeutralForeground2: 'var(--muted-foreground)',
  colorNeutralForeground3: 'var(--muted-foreground)',
  colorNeutralForeground4: 'var(--muted-foreground)',
  colorNeutralStroke1: 'var(--border)',
  colorNeutralStroke2: 'var(--secondary)',
  colorNeutralStrokeAccessible: 'var(--input)',
  colorNeutralForegroundDisabled: 'var(--muted-foreground)',
  colorNeutralStrokeDisabled: 'var(--border)',
  borderRadiusMedium: '10px',
  borderRadiusLarge: '16px',
}

function ThemedFluentProvider({ children }: { children: ReactNode }) {
  const { resolvedTheme } = useTheme()
  return (
    <FluentProvider
      theme={resolvedTheme === 'dark' ? darkTheme : lightTheme}
      className="min-h-dvh bg-background font-sans text-foreground"
      style={{ backgroundColor: 'var(--background)', color: 'var(--foreground)' }}
    >
      {children}
    </FluentProvider>
  )
}

export function FluentThemeProvider({ children }: { children: ReactNode }) {
  return (
    <ThemeProvider>
      <ThemedFluentProvider>{children}</ThemedFluentProvider>
    </ThemeProvider>
  )
}
