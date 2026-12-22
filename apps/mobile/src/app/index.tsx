import { Redirect } from 'expo-router';

/**
 * The app's root, inside the signed-in guard: it opens My leads. Signed out, the guard sends it to sign-in,
 * and signing in lands here first, so it always ends on My leads.
 */
export default function Index() {
  return <Redirect href="/leads" />;
}
