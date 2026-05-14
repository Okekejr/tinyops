export const colors = {
  bgPage: '#0A0A0F',
  bgSurface: '#111115',
  bgRaised: '#1A1A1F',
  bgElevated: '#232328',
  bgWhite: '#FAFAFC',

  textPrimary: '#FAFAFC',
  textDefault: '#D4D4D8',
  textSecondary: '#A1A1AA',
  textTertiary: '#71717B',
  textMuted: '#3A3A43',

  accent: '#10B981',
  accentHover: '#34D399',
  accentSubtle: '#104534',
  accentText: '#6EE7B7',

  success: '#6EE7B7',
  successBg: '#104534',
  warning: '#F59E0B',
  warningBg: '#45260E',
  danger: '#EF4444',
  dangerBg: '#451A1A',
  info: '#60A5FA',
  infoBg: '#172554',

  border: '#2D2D33',
  borderSubtle: '#1F1F24',
  rule: '#2D2D33',
};

export const fonts = {
  family:
    "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif",
  familyMono: "'Geist Mono', 'SF Mono', 'Fira Code', 'Fira Mono', monospace",
};

export const text = {
  h1: {
    fontSize: '22px',
    fontWeight: '600' as const,
    lineHeight: '1.3',
    letterSpacing: '-0.02em',
    color: colors.textPrimary,
    margin: '0 0 8px 0',
  },
  h2: {
    fontSize: '16px',
    fontWeight: '600' as const,
    lineHeight: '1.4',
    letterSpacing: '-0.01em',
    color: colors.textPrimary,
    margin: '0 0 8px 0',
  },
  h3: {
    fontSize: '13px',
    fontWeight: '500' as const,
    lineHeight: '1.5',
    letterSpacing: '0.02em',
    textTransform: 'uppercase' as const,
    color: colors.textSecondary,
    margin: '0 0 8px 0',
  },
  body: {
    fontSize: '15px',
    fontWeight: '400' as const,
    lineHeight: '1.7',
    letterSpacing: '0.01em',
    color: colors.textDefault,
    margin: '0 0 24px 0',
  },
  bodySmall: {
    fontSize: '13px',
    fontWeight: '400' as const,
    lineHeight: '1.6',
    color: colors.textSecondary,
    margin: '0 0 16px 0',
  },
  metric: {
    fontSize: '28px',
    fontWeight: '700' as const,
    lineHeight: '1.2',
    letterSpacing: '-0.03em',
    color: colors.textPrimary,
    margin: '0',
  },
  code: {
    fontSize: '13px',
    fontWeight: '400' as const,
    lineHeight: '1.5',
    fontFamily: fonts.familyMono,
    color: colors.accentText,
    margin: '0',
  },
  label: {
    fontSize: '11px',
    fontWeight: '500' as const,
    lineHeight: '1.5',
    letterSpacing: '0.08em',
    textTransform: 'uppercase' as const,
    color: colors.textTertiary,
    margin: '0',
  },
  caption: {
    fontSize: '12px',
    fontWeight: '400' as const,
    lineHeight: '1.5',
    color: colors.textTertiary,
    margin: '0',
  },
};

export const spacing = {
  xs: '4px',
  sm: '8px',
  md: '12px',
  base: '16px',
  lg: '20px',
  xl: '24px',
  '2xl': '32px',
  '3xl': '40px',
  '4xl': '48px',

  containerPadding: '32px',
  sectionGap: '32px',
  cardPadding: '24px',
  itemGap: '16px',
  inlineGap: '8px',
};

export const hr = {
  borderTop: `1px solid ${colors.borderSubtle}`,
  borderBottom: 'none',
  borderLeft: 'none',
  borderRight: 'none',
  margin: '24px 0',
  width: '100%',
};
