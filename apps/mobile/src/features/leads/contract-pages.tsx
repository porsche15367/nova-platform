import { CONTRACT_PAGES_REQUIRED } from '@nova/shared';
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import { errorText } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { radius, space } from '@/lib/theme';
import { useColors } from '@/lib/use-theme';
import { Icon } from '@/ui/icon';
import { useSheet } from '@/ui/sheet';
import { Text } from '@/ui/text';
import { FileSourceSheet, uploadFile, type PickedFile } from '@/features/files/file-source';

export type Page = { id: string; fileName: string } | null;

/**
 * The first 5 pages of the developer contract: one slot per page. Each takes a photo, a picture from the phone,
 * or a PDF, and uploads it at once.
 */
export function ContractPages({
  pages,
  onChange,
  onError,
}: {
  pages: Page[];
  onChange: (p: Page[]) => void;
  onError: (msg: string) => void;
}) {
  const c = useColors();
  const i = useI18n();
  const sheet = useSheet();
  const [slot, setSlot] = useState<number | null>(null);
  const [busy, setBusy] = useState<number | null>(null);

  async function upload(idx: number, file: PickedFile) {
    setBusy(idx);
    try {
      const r = await uploadFile(file);
      onChange(pages.map((p, j) => (j === idx ? r : p)));
    } catch (e) {
      onError(errorText(e, i.t('common.error')));
    } finally {
      setBusy(null);
    }
  }

  return (
    <View style={s.wrap}>
      <Text variant="label">{i.t('leads.contract')}</Text>
      <View style={s.grid}>
        {pages.map((p, idx) => (
          <Pressable
            key={idx}
            onPress={() => {
              setSlot(idx);
              sheet.open();
            }}
            disabled={busy != null}
            accessibilityRole="button"
            accessibilityLabel={
              p ? i.t('leads.pageAdded', { n: idx + 1 }) : i.t('leads.addPage', { n: idx + 1 })
            }
            style={[
              s.slot,
              p
                ? { borderColor: c.positive, backgroundColor: c.positiveSoft, borderStyle: 'solid' }
                : { borderColor: c.lineStrong, borderStyle: 'dashed' },
            ]}
          >
            {busy === idx ? (
              <ActivityIndicator color={c.action} />
            ) : (
              <Icon name={p ? 'check' : 'upload'} size={20} color={p ? c.positive : c.inkMuted} />
            )}
            <Text variant="chip" tone={p ? 'positive' : 'muted'} tabular>
              {String(idx + 1)}
            </Text>
          </Pressable>
        ))}
      </View>
      <FileSourceSheet
        ref={sheet.ref}
        title={slot != null ? i.t('leads.addPage', { n: slot + 1 }) : ''}
        fileName={`page-${(slot ?? 0) + 1}.jpg`}
        onPick={(f) => (slot != null ? void upload(slot, f) : undefined)}
        onError={onError}
      />
    </View>
  );
}

export const emptyPages = (): Page[] => Array(CONTRACT_PAGES_REQUIRED).fill(null);

const s = StyleSheet.create({
  wrap: { gap: 6 },
  grid: { flexDirection: 'row', gap: space.sm },
  slot: {
    flex: 1,
    aspectRatio: 0.8,
    minHeight: 56,
    borderWidth: 1.5,
    borderRadius: radius.control,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
});
