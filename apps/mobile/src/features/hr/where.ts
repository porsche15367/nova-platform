import type { CheckInput } from '@nova/shared';
import * as Location from 'expo-location';
import { storage } from '@/lib/storage';

/** Why the phone gave no location that counts. */
export class NoLocation extends Error {
  constructor(readonly why: 'denied' | 'off' | 'fake') {
    super(why);
  }
}

const WAIT_MS = 20_000;
/** A phone that can't say how exact it is counts as too vague, and the server says so. */
const UNKNOWN_M = 100_000;
const DEVICE_KEY = 'nova.device';

/** A random mark for this phone, so HR notices one phone checking in for two people. */
async function device(): Promise<string | undefined> {
  try {
    const known = await storage.get(DEVICE_KEY);
    if (known) return known;
    const made = `app-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
    await storage.set(DEVICE_KEY, made);
    return made;
  } catch {
    return undefined;
  }
}

/** Reads where this phone is, once, after asking for permission. */
export async function whereAmI(): Promise<CheckInput> {
  const permission = await Location.requestForegroundPermissionsAsync();
  if (!permission.granted) throw new NoLocation('denied');
  if (!(await Location.hasServicesEnabledAsync())) throw new NoLocation('off');
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const at = await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Highest }),
      new Promise<never>((_, no) => (timer = setTimeout(() => no(new NoLocation('off')), WAIT_MS))),
    ]);
    // Android says when an app is making the location up.
    if (at.mocked) throw new NoLocation('fake');
    return {
      lat: at.coords.latitude,
      lng: at.coords.longitude,
      accuracy: Math.round(at.coords.accuracy ?? UNKNOWN_M),
      device: await device(),
    };
  } catch (e) {
    throw e instanceof NoLocation ? e : new NoLocation('off');
  } finally {
    clearTimeout(timer);
  }
}
