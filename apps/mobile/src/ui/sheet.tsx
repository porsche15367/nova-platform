import {
  BottomSheetBackdrop,
  BottomSheetFooter,
  BottomSheetHandle,
  BottomSheetModal,
  BottomSheetScrollView,
  type BottomSheetBackdropProps,
  type BottomSheetFooterProps,
  type BottomSheetHandleProps,
  type BottomSheetModal as SheetRef,
  type BottomSheetScrollViewMethods,
} from '@gorhom/bottom-sheet';
import {
  createContext,
  forwardRef,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  Dimensions,
  Keyboard,
  Platform,
  Pressable,
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type ViewInstance,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useI18n } from '@/lib/i18n';
import { radius, space, TAP } from '@/lib/theme';
import { useColors } from '@/lib/use-theme';
import { Icon } from './icon';
import { Text } from './text';

export type { SheetRef };

/** Lets a field inside a sheet scroll itself into view above the keyboard and the pinned footer. */
interface SheetScroll {
  reveal: (node: ViewInstance | null) => void;
}
const SheetScrollContext = createContext<SheetScroll | null>(null);
export const useSheetScroll = () => useContext(SheetScrollContext);

/** Space kept between a focused field and whatever covers it. */
const REVEAL_GAP = 16;

/**
 * Space under the last button of a sheet, or of a bar pinned to the bottom of a screen, given the phone's bottom
 * inset. Buttons sit at the very end: on a phone with a home indicator or gesture bar they keep just clear of the
 * bar, not of the whole inset. Android's three navigation buttons (48 tall) take taps themselves, so there our
 * buttons stay fully above them.
 */
export function endGap(inset: number) {
  if (inset >= 40) return inset + space.sm;
  return Math.max(space.sm, Math.min(inset, 20));
}

/** The pinned buttons. With the keyboard open there is no bar under them, so they sit right on the keyboard. */
export function FooterBar({
  children,
  onLayout,
}: {
  children: ReactNode;
  onLayout: (e: LayoutChangeEvent) => void;
}) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const [typing, setTyping] = useState(() => Keyboard.isVisible());
  useEffect(() => {
    const ios = Platform.OS === 'ios';
    const subs = [
      Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', () => setTyping(true)),
      Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', () => setTyping(false)),
    ];
    return () => subs.forEach((x) => x.remove());
  }, []);
  return (
    <View
      onLayout={onLayout}
      style={[
        s.footer,
        {
          borderTopColor: c.line,
          backgroundColor: c.surface,
          paddingBottom: typing ? space.sm : endGap(insets.bottom),
        },
      ]}
    >
      {children}
    </View>
  );
}

/**
 * The scrolling content. It reads the bottom inset here, inside the sheet: a screen in the tabs has a bigger one,
 * because the tab bar counts there, and that left an empty band above the buttons.
 */
const SheetBody = forwardRef<
  BottomSheetScrollViewMethods,
  { pinned: boolean; onOffset: (y: number) => void; children: ReactNode }
>(function SheetBody({ pinned, onOffset, children }, ref) {
  const insets = useSafeAreaInsets();
  return (
    <BottomSheetScrollView
      ref={ref}
      onScroll={(e) => onOffset(e.nativeEvent.contentOffset.y)}
      contentContainerStyle={[s.body, { paddingBottom: endGap(insets.bottom) + (pinned ? FOOTER : 0) }]}
      keyboardShouldPersistTaps="handled"
    >
      {children}
    </BottomSheetScrollView>
  );
});

interface Props {
  title: string;
  children: ReactNode;
  /** A bar pinned to the bottom, such as Save and Cancel. Stays above the keyboard. */
  footer?: ReactNode;
  onDismiss?: () => void;
  /** Fixed heights like ['60%', '92%']; leave out to size to the content. */
  snapPoints?: Array<string | number>;
  /**
   * How it opens over another sheet. 'push' keeps the sheet underneath open and untouched, which a sheet opened
   * from inside another one needs: the default 'switch' minimizes the one underneath, and with it this sheet's parent.
   */
  stack?: 'push' | 'switch' | 'replace';
}

/**
 * Every bottom sheet in the app: Gorhom's BottomSheetModal with a dimmed backdrop, the grab handle, a title row
 * with its close button inside the sheet, swipe down to close, and the keyboard pushing the content up.
 */
export const Sheet = forwardRef<SheetRef, Props>(function Sheet(
  { title, children, footer, onDismiss, snapPoints, stack = 'switch' },
  ref,
) {
  const c = useColors();
  const { t } = useI18n();
  const insets = useSafeAreaInsets();
  const backdrop = useCallback(
    (p: BottomSheetBackdropProps) => (
      <BottomSheetBackdrop {...p} appearsOnIndex={0} disappearsOnIndex={-1} pressBehavior="close" />
    ),
    [],
  );
  const renderFooter = useCallback(
    (p: BottomSheetFooterProps) => (
      <BottomSheetFooter {...p}>
        <FooterBar onLayout={(e) => (footerHeight.current = e.nativeEvent.layout.height)}>{footer}</FooterBar>
      </BottomSheetFooter>
    ),
    [footer],
  );
  const scrollRef = useRef<BottomSheetScrollViewMethods>(null);
  const offset = useRef(0);
  const footerHeight = useRef(0);
  const scroll = useMemo<SheetScroll>(
    () => ({
      reveal: (node) => {
        if (!node) return;
        const measure = () =>
          // Wait for the sheet to finish lifting above the keyboard before measuring.
          setTimeout(() => {
            node.measureInWindow((_x, y, _w, h) => {
              const keyboardTop = Keyboard.metrics()?.screenY ?? Dimensions.get('window').height;
              const limit = keyboardTop - footerHeight.current - REVEAL_GAP;
              const overlap = y + h - limit;
              if (overlap > 0) scrollRef.current?.scrollTo({ y: offset.current + overlap, animated: true });
            });
          }, 350);
        if (Keyboard.isVisible()) return measure();
        const sub = Keyboard.addListener('keyboardDidShow', () => {
          sub.remove();
          measure();
        });
        setTimeout(() => sub.remove(), 1500);
      },
    }),
    [],
  );
  // The title row is part of the handle, so a sheet sized to its content counts it. As a plain child it was left
  // out of the height, and the last line of the content ended up hidden behind the buttons.
  const renderHandle = useCallback(
    (p: BottomSheetHandleProps) => (
      <View>
        <BottomSheetHandle {...p} />
        <View style={[s.head, { borderBottomColor: c.line }]}>
          <Text variant="heading" style={s.title} accessibilityRole="header" numberOfLines={2}>
            {title}
          </Text>
          <Pressable
            onPress={() => (ref && typeof ref !== 'function' ? ref.current?.dismiss() : undefined)}
            hitSlop={10}
            style={s.close}
            accessibilityRole="button"
            accessibilityLabel={t('common.close')}
          >
            <Icon name="x" size={22} color={c.inkMuted} />
          </Pressable>
        </View>
      </View>
    ),
    [title, c, t, ref],
  );
  return (
    <BottomSheetModal
      ref={ref}
      snapPoints={snapPoints}
      enableDynamicSizing={!snapPoints}
      topInset={insets.top + 8}
      backdropComponent={backdrop}
      onDismiss={onDismiss}
      stackBehavior={stack}
      handleComponent={renderHandle}
      footerComponent={footer ? renderFooter : undefined}
      keyboardBehavior="interactive"
      keyboardBlurBehavior="restore"
      // Android draws edge to edge, so the window no longer shrinks for the keyboard. With adjustPan the sheet
      // lifts itself above the keyboard, as it does on iOS.
      android_keyboardInputMode="adjustPan"
      backgroundStyle={{ backgroundColor: c.surface, borderRadius: radius.panel + 6 }}
      handleIndicatorStyle={{ backgroundColor: c.lineStrong, width: 40 }}
      // Not one grouped element, or screen readers can't reach the title, fields and buttons inside.
      accessible={false}
    >
      <SheetBody ref={scrollRef} pinned={!!footer} onOffset={(y) => (offset.current = y)}>
        <SheetScrollContext.Provider value={scroll}>{children}</SheetScrollContext.Provider>
      </SheetBody>
    </BottomSheetModal>
  );
});

/** A ref to open and close one sheet. */
export function useSheet() {
  const ref = useRef<SheetRef>(null);
  return { ref, open: () => ref.current?.present(), close: () => ref.current?.dismiss() };
}

/** The pinned footer without the gap under it (its padding and a button), and the space between it and the content. */
const FOOTER = space.sm + TAP + 4 + space.lg;

const s = StyleSheet.create({
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: space.lg,
    paddingBottom: space.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  title: { flex: 1 },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', marginEnd: -10 },
  body: { padding: space.lg, gap: space.lg },
  footer: {
    flexDirection: 'row',
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
});
