import type { NativeFile } from '@nova/api-client';
import { CONTRACT_PAGES_REQUIRED } from '@nova/shared';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { useState } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, View } from 'react-native';
import { api, errorText } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { radius, space } from '@/lib/theme';
import { useColors } from '@/lib/use-theme';
import { Button } from '@/ui/button';
import { Icon } from '@/ui/icon';
import { Sheet, useSheet } from '@/ui/sheet';
import { Text } from '@/ui/text';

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

  async function upload(idx: number, file: NativeFile) {
    setBusy(idx);
    try {
      // Phones send the file by its uri (React Native's FormData reads it). The web preview has no such
      // FormData, so it reads the picked file (a blob: or data: uri) into a Blob first.
      const body = Platform.OS === 'web' ? await (await fetch(file.uri)).blob() : file;
      const r = await api.attachments.upload(body, file.name);
      onChange(pages.map((p, j) => (j === idx ? r : p)));
    } catch (e) {
      onError(errorText(e, i.t('common.error')));
    } finally {
      setBusy(null);
    }
  }

  async function from(kind: 'camera' | 'photos' | 'pdf') {
    const idx = slot;
    sheet.close();
    if (idx == null) return;
    if (kind === 'pdf') {
      const r = await DocumentPicker.getDocumentAsync({
        type: 'application/pdf',
        copyToCacheDirectory: true,
      });
      const a = r.canceled ? null : r.assets[0];
      if (a) await upload(idx, { uri: a.uri, name: a.name, type: a.mimeType ?? 'application/pdf' });
      return;
    }
    const perm =
      kind === 'camera'
        ? await ImagePicker.requestCameraPermissionsAsync()
        : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) return onError(i.t('mobile.permissionPhotos'));
    const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.7 };
    const r =
      kind === 'camera'
        ? await ImagePicker.launchCameraAsync(opts)
        : await ImagePicker.launchImageLibraryAsync(opts);
    const a = r.canceled ? null : r.assets[0];
    if (a)
      await upload(idx, {
        uri: a.uri,
        name: a.fileName ?? `page-${idx + 1}.jpg`,
        type: a.mimeType ?? 'image/jpeg',
      });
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
      <Sheet ref={sheet.ref} stack="push" title={slot != null ? i.t('leads.addPage', { n: slot + 1 }) : ''}>
        <Button
          kind="secondary"
          icon="upload"
          label={i.t('mobile.takePhoto')}
          onPress={() => void from('camera')}
        />
        <Button
          kind="secondary"
          icon="upload"
          label={i.t('mobile.choosePhoto')}
          onPress={() => void from('photos')}
        />
        <Button
          kind="secondary"
          icon="upload"
          label={i.t('mobile.choosePdf')}
          onPress={() => void from('pdf')}
        />
      </Sheet>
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
