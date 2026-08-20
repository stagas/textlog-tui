import type { ThemeName } from './types'

export type Palette = { bg?: string; ink: string; muted: string; soft: string; quoteBg: string; quoteText: string;
  accent: string; accentDark: string; panel?: string; danger: string; success: string }
const dark: Palette = { bg: '#171a17', ink: '#e5e8e1', muted: '#747c72', soft: '#343a33', quoteBg: '#222622',
  quoteText: '#969d93', accent: '#9abd8e', accentDark: '#b2d1a8', danger: '#efb3aa', success: '#b9d5b2' }
const light: Palette = { bg: '#f4f3ee', ink: '#20231f', muted: '#8a9085', soft: '#d9dbd4', quoteBg: '#e9e9e3',
  quoteText: '#666c63', accent: '#749668', accentDark: '#55734a', danger: '#7a3f39', success: '#466342' }
export function palette(theme: ThemeName): Palette {
  if (process.env.NO_COLOR !== undefined) {
    return { ...light, ink: undefined as any, muted: undefined as any, soft: undefined as any,
      quoteBg: undefined as any, quoteText: undefined as any, accent: undefined as any, accentDark: undefined as any,
      danger: undefined as any, success: undefined as any }
  }
  if (theme === 'light') return light
  if (theme === 'dark') return dark
  return process.env.COLORFGBG?.split(';').at(-1) && Number(process.env.COLORFGBG?.split(';').at(-1)) > 8 ? light : dark
}
