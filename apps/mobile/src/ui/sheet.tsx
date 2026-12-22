import {
  BottomSheetBackdrop,
  BottomSheetFooter,
  BottomSheetModal,
  BottomSheetScrollView,
  type BottomSheetBackdropProps,
  type BottomSheetFooterProps,
  type BottomSheetModal as SheetRef,
} from '@gorhom/bottom-sheet';
import { forwardRef, useCallback, useRef, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useI18n } from '@/lib/i18n';
import { radius, space } from '@/lib/theme';
import { useColors } from '@/lib/use-theme';
import { Icon } from './icon';
import { Text } from './text';

export type { SheetRef };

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
        <View
          style={[
            s.footer,
            { borderTopColor: c.line, backgroundColor: c.surface, paddingBottom: insets.bottom + space.sm },
          ]}
        >
          {footer}
        </View>
      </BottomSheetFooter>
    ),
    [footer, c, insets.bottom],
  );
  const close = () => (ref && typeof ref !== 'function' ? ref.current?.dismiss() : undefined);
  return (
    <BottomSheetModal
      ref={ref}
      snapPoints={snapPoints}
      enableDynamicSizing={!snapPoints}
      topInset={insets.top + 8}
      backdropComponent={backdrop}
      onDismiss={onDismiss}
      stackBehavior={stack}
      footerComponent={footer ? renderFooter : undefined}
      keyboardBehavior="interactive"
      keyboardBlurBehavior="restore"
      // Android draws edge to edge, so the window no longer shrinks for the keyboard. With adjustPan the sheet
      // lifts itself above the keyboard, as it does on iOS.
      android_keyboardInputMode="adjustPan"
      backgroundStyle={{ backgroundColor: c.surface, borderRadius: radius.panel + 6 }}
      handleIndicatorStyle={{ backgroundColor: c.lineStrong, width: 40 }}
      accessibilityLabel={title}
    >
      <View style={[s.head, { borderBottomColor: c.line }]}>
        <Text variant="heading" style={s.title} accessibilityRole="header" numberOfLines={2}>
          {title}
        </Text>
        <Pressable
          onPress={close}
          hitSlop={10}
          style={s.close}
          accessibilityRole="button"
          accessibilityLabel={t('common.close')}
        >
          <Icon name="x" size={22} color={c.inkMuted} />
        </Pressable>
      </View>
      <BottomSheetScrollView
        contentContainerStyle={[
          s.body,
          { paddingBottom: footer ? FOOTER + insets.bottom : insets.bottom + space.lg },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        {children}
      </BottomSheetScrollView>
    </BottomSheetModal>
  );
});

/** A ref to open and close one sheet. */
export function useSheet() {
  const ref = useRef<SheetRef>(null);
  return { ref, open: () => ref.current?.present(), close: () => ref.current?.dismiss() };
}

/** Room left under the content for the pinned footer. */
const FOOTER = 80;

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
