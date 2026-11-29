import type { AccentTone, HighlightTone } from '@/schema/view-dsl';

export type ResolvedThemeScheme = 'light' | 'dark';

export interface ThemeColors {
  bgCanvas: string;
  bgSurface: string;
  bgSubtle: string;
  bgMuted: string;
  bgPressedCard: string;

  inkPrimary: string;
  inkSecondary: string;
  inkMuted: string;
  inkInverse: string;

  borderHairline: string;
  borderStrong: string;

  brand: string;
  brandHover: string;
  brandSoft: string;
  brandBorder: string;

  danger: string;
  dangerSoft: string;
  dangerSurface: string;
  dangerBorder: string;

  warning: string;
  warningSoft: string;
  warningSurface: string;
  warningBorder: string;

  success: string;
  successSoft: string;
  successBorder: string;

  info: string;
  infoSoft: string;
  infoBorder: string;

  fabBg: string;
  fabInk: string;
  fabBorder: string;
  fabDivider: string;
  fabPressed: string;

  backdrop: string;
  pillOverlayBg: string;
}

export type TonePaletteMap = Record<
  AccentTone,
  { solid: string; soft: string; ink: string }
>;

export type HighlightPaletteMap = Record<
  HighlightTone,
  { bg: string; pillBg: string; pillInk: string }
>;

export const LightPalette: ThemeColors = {
  bgCanvas: '#F7F7F4',
  bgSurface: '#FFFFFF',
  bgSubtle: '#F0F0EC',
  bgMuted: '#E6E7E2',
  bgPressedCard: '#FAFAF8',

  inkPrimary: '#181A19',
  inkSecondary: '#575E5B',
  inkMuted: '#8B918E',
  inkInverse: '#FFFFFF',

  borderHairline: '#E8E9E4',
  borderStrong: '#D2D6D1',

  brand: '#0F766E',
  brandHover: '#115E59',
  brandSoft: '#E8F4F1',
  brandBorder: '#CBE6E0',

  danger: '#BE123C',
  dangerSoft: '#FFE4E6',
  dangerSurface: '#FFF5F6',
  dangerBorder: '#FECDD3',

  warning: '#B45309',
  warningSoft: '#FEF3C7',
  warningSurface: '#FFFBEB',
  warningBorder: '#FDE68A',

  success: '#047857',
  successSoft: '#D1FAE5',
  successBorder: '#A7F3D0',

  info: '#1D4ED8',
  infoSoft: '#DBEAFE',
  infoBorder: '#BFDBFE',

  fabBg: '#181A19',
  fabInk: '#FFFFFF',
  fabBorder: 'rgba(255, 255, 255, 0.08)',
  fabDivider: 'rgba(255, 255, 255, 0.16)',
  fabPressed: 'rgba(255, 255, 255, 0.12)',

  backdrop: 'rgba(18, 24, 23, 0.46)',
  pillOverlayBg: 'rgba(255, 255, 255, 0.74)',
};

export const DarkPalette: ThemeColors = {
  bgCanvas: '#121413',
  bgSurface: '#1B1E1D',
  bgSubtle: '#242827',
  bgMuted: '#2E3331',
  bgPressedCard: '#202423',

  inkPrimary: '#F1F3F1',
  inkSecondary: '#A7AEA9',
  inkMuted: '#767E79',
  inkInverse: '#FFFFFF',

  borderHairline: '#282D2B',
  borderStrong: '#3A413E',

  brand: '#0D9488',
  brandHover: '#5EEAD4',
  brandSoft: '#132E2B',
  brandBorder: '#1F4D47',

  danger: '#E11D48',
  dangerSoft: '#34161F',
  dangerSurface: '#28141A',
  dangerBorder: '#58202F',

  warning: '#D97706',
  warningSoft: '#332512',
  warningSurface: '#261D11',
  warningBorder: '#543D18',

  success: '#059669',
  successSoft: '#122E24',
  successBorder: '#1E4E3D',

  info: '#2563EB',
  infoSoft: '#162640',
  infoBorder: '#243E69',

  fabBg: '#0D9488',
  fabInk: '#FFFFFF',
  fabBorder: 'rgba(255, 255, 255, 0.16)',
  fabDivider: 'rgba(255, 255, 255, 0.22)',
  fabPressed: 'rgba(255, 255, 255, 0.14)',

  backdrop: 'rgba(0, 0, 0, 0.68)',
  pillOverlayBg: 'rgba(18, 20, 19, 0.56)',
};

export const LightToneMap: TonePaletteMap = {
  teal: { solid: '#0F766E', soft: '#E6F4F1', ink: '#0F5C56' },
  amber: { solid: '#C26A1B', soft: '#FDF2E4', ink: '#9A4E12' },
  rose: { solid: '#BE123C', soft: '#FCE8EC', ink: '#9F1239' },
  blue: { solid: '#1D4ED8', soft: '#E8F0FE', ink: '#1E40AF' },
  emerald: { solid: '#047857', soft: '#E3F7EF', ink: '#065F46' },
  slate: { solid: '#334155', soft: '#ECEFF3', ink: '#1E293B' },
};

export const DarkToneMap: TonePaletteMap = {
  teal: { solid: '#0D9488', soft: '#142E2B', ink: '#5EEAD4' },
  amber: { solid: '#D97706', soft: '#312313', ink: '#FCD34D' },
  rose: { solid: '#E11D48', soft: '#331720', ink: '#FDA4AF' },
  blue: { solid: '#2563EB', soft: '#17253F', ink: '#93C5FD' },
  emerald: { solid: '#059669', soft: '#132E24', ink: '#6EE7B7' },
  slate: { solid: '#475569', soft: '#222933', ink: '#CBD5E1' },
};

export const LightHighlightTonePalette: HighlightPaletteMap = {
  danger: { bg: '#FFF8F9', pillBg: '#FFE4E6', pillInk: '#BE123C' },
  warning: { bg: '#FFFDF7', pillBg: '#FEF3C7', pillInk: '#B45309' },
  success: { bg: '#F7FDF9', pillBg: '#D1FAE5', pillInk: '#047857' },
  info: { bg: '#F8FAFF', pillBg: '#DBEAFE', pillInk: '#1D4ED8' },
};

export const DarkHighlightTonePalette: HighlightPaletteMap = {
  danger: { bg: '#241419', pillBg: '#3B1923', pillInk: '#FDA4AF' },
  warning: { bg: '#241D12', pillBg: '#3A2B14', pillInk: '#FCD34D' },
  success: { bg: '#13231C', pillBg: '#18382B', pillInk: '#6EE7B7' },
  info: { bg: '#141E2E', pillBg: '#1B2E4B', pillInk: '#93C5FD' },
};

export const LightChartSeriesColors: readonly string[] = [
  '#0F766E',
  '#C26A1B',
  '#2563EB',
  '#059669',
  '#BE123C',
  '#475569',
];

export const DarkChartSeriesColors: readonly string[] = [
  '#2DD4BF',
  '#F59E0B',
  '#60A5FA',
  '#34D399',
  '#FB7185',
  '#94A3B8',
];

export interface ThemeTokens {
  scheme: ResolvedThemeScheme;
  isDark: boolean;
  colors: ThemeColors;
  tones: TonePaletteMap;
  highlights: HighlightPaletteMap;
  charts: readonly string[];
}

export const LIGHT_THEME_TOKENS: ThemeTokens = {
  scheme: 'light',
  isDark: false,
  colors: LightPalette,
  tones: LightToneMap,
  highlights: LightHighlightTonePalette,
  charts: LightChartSeriesColors,
};

export const DARK_THEME_TOKENS: ThemeTokens = {
  scheme: 'dark',
  isDark: true,
  colors: DarkPalette,
  tones: DarkToneMap,
  highlights: DarkHighlightTonePalette,
  charts: DarkChartSeriesColors,
};

// 向后兼容默认浅色常量导出
export const Palette = LightPalette;
export const ToneMap = LightToneMap;
export const HighlightTonePalette = LightHighlightTonePalette;
export const ChartSeriesColors = LightChartSeriesColors;
