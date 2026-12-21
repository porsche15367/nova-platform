import { Alert, Platform } from 'react-native';

/** The phone's own confirmation dialog, for steps that can't be undone. Resolves true on confirm. */
export function confirm(o: {
  title: string;
  body: string;
  confirm: string;
  cancel: string;
  destructive?: boolean;
}): Promise<boolean> {
  if (Platform.OS === 'web') return Promise.resolve(globalThis.confirm?.(`${o.title}\n\n${o.body}`) ?? true);
  return new Promise((resolve) =>
    Alert.alert(
      o.title,
      o.body,
      [
        { text: o.cancel, style: 'cancel', onPress: () => resolve(false) },
        { text: o.confirm, style: o.destructive ? 'destructive' : 'default', onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    ),
  );
}
