import { memo } from 'react';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { useRtl } from '@/lib/i18n';
import { ICONS, type IconName } from './icon-paths';

export type { IconName };

/** Icons with a reading direction, mirrored in Arabic. Phones, ticks, clocks and the like stay as they are. */
const DIRECTIONAL = new Set<IconName>(['arrow-left', 'logout']);

interface Props {
  name: IconName;
  size?: number;
  color: string;
  /** Turn the icon, e.g. -90 makes the down chevron point to the end side. */
  rotate?: 0 | 90 | -90 | 180;
}

/** One of the app's own stroke icons. Decorative: the button or row around it carries the label. */
export const Icon = memo(function Icon({ name, size = 20, color, rotate = 0 }: Props) {
  const rtl = useRtl();
  const flip = rtl && (DIRECTIONAL.has(name) || rotate === 90 || rotate === -90);
  const turn = flip && rotate ? -rotate : rotate;
  const transform = [
    ...(turn ? [{ rotate: `${turn}deg` }] : []),
    ...(flip && DIRECTIONAL.has(name) ? [{ scaleX: -1 }] : []),
  ];
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={transform.length ? { transform } : undefined}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {ICONS[name].map((s, i) =>
        s[0] === 'path' ? (
          <Path key={i} d={s[1]} />
        ) : s[0] === 'circle' ? (
          <Circle key={i} cx={s[1]} cy={s[2]} r={s[3]} />
        ) : (
          <Rect key={i} x={s[1]} y={s[2]} width={s[3]} height={s[4]} rx={s[5]} />
        ),
      )}
    </Svg>
  );
});

/** Nova's mark: the response clock in a ring. */
export function Logo({ size = 28, ring, face }: { size?: number; ring: string; face: string }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 26 26" accessibilityElementsHidden>
      <Circle cx={13} cy={13} r={11} fill="none" stroke={ring} strokeWidth={3} />
      <Path d="M13 13 V2 A11 11 0 0 1 24 13 Z" fill={face} />
    </Svg>
  );
}
