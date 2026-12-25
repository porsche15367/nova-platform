import type { NativeFile } from '@nova/api-client';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { forwardRef } from 'react';
import { Platform } from 'react-native';
import { api, errorText } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import { Button } from '@/ui/button';
import { Sheet, type SheetRef } from '@/ui/sheet';

export type PickedFile = NativeFile;

/** Uploads a picked file. It stays unattached until something is saved with its id. */
export async function uploadFile(file: PickedFile) {
  // Phones send the file by its uri (React Native's FormData reads it). The web preview has no such
  // FormData, so it reads the picked file (a blob: or data: uri) into a Blob first.
  const body = Platform.OS === 'web' ? await (await fetch(file.uri)).blob() : file;
  return api.attachments.upload(body, file.name);
}

interface Props {
  title: string;
  /** The name for a photo that comes without one. */
  fileName: string;
  onPick: (file: PickedFile) => void;
  onError: (msg: string) => void;
}

/** Where a page or a receipt comes from: the camera, the phone's photos, or a PDF. Opens over another sheet. */
export const FileSourceSheet = forwardRef<SheetRef, Props>(function FileSourceSheet(
  { title, fileName, onPick, onError },
  ref,
) {
  const i = useI18n();

  async function pick(kind: 'camera' | 'photos' | 'pdf'): Promise<PickedFile | null> {
    if (kind === 'pdf') {
      const r = await DocumentPicker.getDocumentAsync({
        type: 'application/pdf',
        copyToCacheDirectory: true,
      });
      const a = r.canceled ? null : r.assets[0];
      return a ? { uri: a.uri, name: a.name, type: a.mimeType ?? 'application/pdf' } : null;
    }
    const perm =
      kind === 'camera'
        ? await ImagePicker.requestCameraPermissionsAsync()
        : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      onError(i.t('mobile.permissionPhotos'));
      return null;
    }
    const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.7 };
    const r =
      kind === 'camera'
        ? await ImagePicker.launchCameraAsync(opts)
        : await ImagePicker.launchImageLibraryAsync(opts);
    const a = r.canceled ? null : r.assets[0];
    return a ? { uri: a.uri, name: a.fileName ?? fileName, type: a.mimeType ?? 'image/jpeg' } : null;
  }

  async function from(kind: 'camera' | 'photos' | 'pdf') {
    if (ref && typeof ref !== 'function') ref.current?.dismiss();
    try {
      const file = await pick(kind);
      if (file) onPick(file);
    } catch (e) {
      onError(errorText(e, i.t('common.error')));
    }
  }

  return (
    <Sheet ref={ref} stack="push" title={title}>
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
  );
});
