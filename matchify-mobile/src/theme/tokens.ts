/*
 * The website's "matchday" colours (matchify-web/src/index.css): chalk, field olive and kit orange. Same names, same
 * values, in both themes; change them there and here together. Text colours are 4.5:1 or better on ink, surface and
 * surfaceRaised (WCAG AA).
 */
export const light = {
  ink: '#efeee7',
  surface: '#ffffff',
  surfaceRaised: '#f6f5f0',
  surfaceHover: '#ebeae1',
  border: '#dfddd2',
  borderStrong: '#c9c6b6',
  text: '#0b0d07',
  textMuted: '#474b3d',
  textFaint: '#686c5e',
  brand: '#b4471e',
  brandDim: '#933a18',
  brandSoft: '#f7e4da',
  onBrand: '#ffffff',
  pitch: '#50593d',
  pitchDeep: '#1d2114',
  warning: '#8a6a1f',
  warningSoft: '#f6eccf',
  danger: '#a51d09',
  dangerSoft: '#f8e0da',
  info: '#2d5c9a',
  infoSoft: '#e1e9f5',
};

export type Colors = typeof light;

export const dark: Colors = {
  ink: '#0b0d07',
  surface: '#14170f',
  surfaceRaised: '#1c2015',
  surfaceHover: '#262b1d',
  border: '#2e3324',
  borderStrong: '#454c36',
  text: '#f2f1ea',
  textMuted: '#b6b8a8',
  textFaint: '#909383',
  brand: '#e2713f',
  brandDim: '#c75f31',
  brandSoft: '#3a1e10',
  onBrand: '#140b05',
  pitch: '#8e9a6c',
  pitchDeep: '#0f120a',
  warning: '#d9b66a',
  warningSoft: '#2e2610',
  danger: '#f0715c',
  dangerSoft: '#3a1510',
  info: '#7ea8e8',
  infoSoft: '#142238',
};

/** Corner radii, as on the website. */
export const radius = { lg: 11, xl: 15, '2xl': 22, '3xl': 28, full: 999 } as const;

export const font = {
  body: 'Archivo_400Regular',
  medium: 'Archivo_500Medium',
  semibold: 'Archivo_600SemiBold',
  bold: 'Archivo_700Bold',
  heading: 'Oswald_600SemiBold',
  display: 'Oswald_700Bold',
} as const;
