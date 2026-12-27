import { act, render, screen } from '@testing-library/react-native';
import { Keyboard, StyleSheet, Text, View } from 'react-native';
import { endGap, FooterBar } from '@/ui/sheet';

// The sheet itself needs native code the test runner hasn't got; these are the parts that place its buttons.
jest.mock('@gorhom/bottom-sheet', () => require('@gorhom/bottom-sheet/mock'));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 34, left: 0, right: 0 }),
}));

describe('the space under the buttons of a sheet', () => {
  it('is only a small margin on a phone with nothing at the bottom', () => {
    expect(endGap(0)).toBe(8);
  });

  it('just clears a home indicator or gesture bar, not the whole inset', () => {
    expect(endGap(34)).toBe(20);
    expect(endGap(24)).toBe(20);
    expect(endGap(16)).toBe(16);
  });

  it("stays above Android's three navigation buttons", () => {
    expect(endGap(48)).toBe(56);
  });

  it('closes up while the keyboard is open', async () => {
    const heard: Record<string, () => void> = {};
    jest.spyOn(Keyboard, 'addListener').mockImplementation(((name: string, fn: () => void) => {
      heard[name] = fn;
      return { remove: jest.fn() };
    }) as never);
    await render(
      <View testID="sheet">
        <FooterBar onLayout={jest.fn()}>
          <Text>Save</Text>
        </FooterBar>
      </View>,
    );
    const gap = () => {
      const bar = screen.getByTestId('sheet').children[0] as unknown as { props: { style: never } };
      return StyleSheet.flatten<{ paddingBottom?: number }>(bar.props.style)?.paddingBottom;
    };
    expect(gap()).toBe(20);
    await act(async () => heard.keyboardWillShow!());
    expect(gap()).toBe(8);
    await act(async () => heard.keyboardWillHide!());
    expect(gap()).toBe(20);
  });
});
