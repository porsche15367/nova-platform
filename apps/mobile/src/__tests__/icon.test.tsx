import { render, screen } from '@testing-library/react-native';
import { I18nManager, StyleSheet } from 'react-native';
import { Icon } from '@/ui/icon';

const setRtl = (rtl: boolean) =>
  Object.defineProperty(I18nManager, 'isRTL', { value: rtl, configurable: true });

async function transformOf(icon: React.ReactElement) {
  await render(icon);
  const svg = screen.toJSON() as unknown as { props: { style?: unknown } };
  return (StyleSheet.flatten(svg.props.style as never) as { transform?: unknown } | undefined)?.transform;
}

describe('Icon direction', () => {
  afterEach(() => setRtl(false));

  it('points row arrows to the right in English and to the left in Arabic', async () => {
    expect(await transformOf(<Icon name="chevron" rotate={-90} color="#000" />)).toEqual([
      { rotate: '-90deg' },
    ]);
    setRtl(true);
    expect(await transformOf(<Icon name="chevron" rotate={-90} color="#000" />)).toEqual([
      { rotate: '90deg' },
    ]);
  });

  it('mirrors sign out in Arabic, and leaves icons without a direction alone', async () => {
    setRtl(true);
    expect(await transformOf(<Icon name="logout" color="#000" />)).toEqual([{ scaleX: -1 }]);
    expect(await transformOf(<Icon name="phone" color="#000" />)).toBeUndefined();
  });
});
