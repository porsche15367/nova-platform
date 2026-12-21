import { Platform, type TextStyle } from 'react-native';

/**
 * Nova's design tokens, the same values as apps/web/src/styles.css: one colour per meaning, lines not shadows.
 * Nothing else in the app writes a colour by hand.
 */
export const palette = {
  light: {
    ground: '#f2f4f3',
    surface: '#ffffff',
    sunken: '#e8ecea',
    line: '#d5dcda',
    lineStrong: '#7a8784',
    ink: '#172321',
    inkMuted: '#4d5b58',
    action: '#0b5d5e',
    actionHover: '#094a4b',
    actionInk: '#ffffff',
    actionSoft: '#ddedec',
    clock: '#f2b233',
    clockSoft: '#fcf1d6',
    clockInk: '#8a5a00',
    urgent: '#c2410c',
    urgentSoft: '#fde9de',
    urgentInk: '#ffffff',
    positive: '#2e6b47',
    positiveSoft: '#e2f0e6',
    reach: '#7a4e2a',
    reachSoft: '#f3eadf',
    eoi: '#4b3f9e',
    eoiSoft: '#e9e6f7',
    backdrop: 'rgba(15, 23, 22, 0.45)',
  },
  dark: {
    ground: '#0f1716',
    surface: '#16211f',
    sunken: '#0b1211',
    line: '#2a3735',
    lineStrong: '#6b7a77',
    ink: '#e6edeb',
    inkMuted: '#a5b3b0',
    action: '#5fc2bf',
    actionHover: '#7fd3d0',
    actionInk: '#0f1716',
    actionSoft: '#173634',
    clock: '#f2b233',
    clockSoft: '#3a2f14',
    clockInk: '#f2b233',
    urgent: '#f08c5a',
    urgentSoft: '#3b2219',
    urgentInk: '#0f1716',
    positive: '#6cc08f',
    positiveSoft: '#183324',
    reach: '#d9a77c',
    reachSoft: '#33261b',
    eoi: '#b3a8f0',
    eoiSoft: '#26223f',
    backdrop: 'rgba(0, 0, 0, 0.6)',
  },
} as const;

export type Colors = { [K in keyof (typeof palette)['light']]: string };
export type Scheme = keyof typeof palette;

export const radius = { panel: 14, control: 8, chip: 4 } as const;
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 } as const;
/** The smallest tap target. */
export const TAP = 44;

export type Weight = 400 | 500 | 600 | 700;
const IOS_FACE: Record<Weight, string> = {
  400: 'ReadexPro-Regular',
  500: 'ReadexPro-Medium',
  600: 'ReadexPro-SemiBold',
  700: 'ReadexPro-Bold',
};

/**
 * Readex Pro, embedded at build time by the expo-font plugin (app.json). iOS (and web) name each face;
 * Android has one family with a face per weight.
 */
export function font(weight: Weight = 400): TextStyle {
  return Platform.OS === 'android'
    ? { fontFamily: 'ReadexPro', fontWeight: String(weight) as TextStyle['fontWeight'] }
    : { fontFamily: IOS_FACE[weight] };
}

/** The same, in the narrower shape native headers and tab labels take. */
export function headerFont(weight: Weight = 600): { fontFamily: string; fontWeight?: `${Weight}` } {
  return Platform.OS === 'android'
    ? { fontFamily: 'ReadexPro', fontWeight: `${weight}` }
    : { fontFamily: IOS_FACE[weight] };
}

export const type = {
  title: { fontSize: 22, lineHeight: 30, ...font(600) },
  heading: { fontSize: 17, lineHeight: 24, ...font(600) },
  body: { fontSize: 15, lineHeight: 22, ...font(400) },
  bodyStrong: { fontSize: 15, lineHeight: 22, ...font(600) },
  small: { fontSize: 13, lineHeight: 18, ...font(400) },
  smallStrong: { fontSize: 13, lineHeight: 18, ...font(600) },
  chip: { fontSize: 12, lineHeight: 18, ...font(600) },
  label: { fontSize: 13, lineHeight: 18, ...font(500) },
} satisfies Record<string, TextStyle>;

/** Counts, money and times line up. */
export const tabular: TextStyle = { fontVariant: ['tabular-nums'] };
