# Nova Properties (mobile)

The sales app for iPhone and Android, built with Expo (SDK 58) and React Native. It covers the sales module only:
My leads (fresh, cold calls, closed), the lead screen with Call, WhatsApp and Record outcome, the Agenda, alerts,
read-only Inventory, My deals, My performance and the profile, plus one finance page: **To collect**. The accountant
opens the app on it, records client payments with a receipt, sets reminders, and gets the due-date alerts, which open
the deal. The CEO and the GM read it from More. Checking payment plans, the rest of Finance, people admin and rules
stay on the web.

Everyone the company employs also has **My work** under More (`src/app/work`): check in and out, attendance and asking to
correct a day, time off, salary and payslips, advances, letters, equipment, open jobs, interviews they hold, their details
and resigning. Until they check in, and after work until they check out, the first tab says so. Managers and HR answer
requests for time off. The rest of HR stays on the web. Checking in reads the phone's location once, only when the button
is pressed (`src/features/hr/where.ts`); the server decides whether it is inside an office, and a location made up by
another app is refused on Android. Location came with version 1.1.0, so phones with an older build need the new one.

Both platforms get the same screens and the same look. Navigation is native: a native stack with native headers and
search bars, and the system tab bar (UITabBar on iOS, Material bottom navigation on Android). Bottom sheets are
[Gorhom Bottom Sheet](https://github.com/gorhom/react-native-bottom-sheet).

## How it's built

| Concern | Choice |
| --- | --- |
| Routing | Expo Router (`src/app`): `sign-in`, `(tabs)` with Leads, Inventory, Notifications and More, and `lead/[id]` over the tabs |
| Server data | TanStack Query, through `@nova/api-client` and the types in `@nova/shared` |
| App-only state | Zustand (`src/lib/prefs.ts`: language, theme, the My leads view), saved on the device |
| Sign-in | `POST /api/auth/login` with `X-Client: mobile` returns a bearer token, kept in the Keychain or Keystore (`expo-secure-store`). Any 401 signs out |
| Live alerts | Socket.IO at `/api/socket.io` with the token in the handshake. Urgent alerts buzz and show a banner above the tab bar |
| Words | The same dictionary as the web (`packages/shared/src/dict.ts`), English and Arabic |
| Right to left | `I18nManager.forceRTL`, applied by restarting the JavaScript when the language changes, so native headers, tabs and sheets flip too |
| Look | The web's tokens in `src/lib/theme.ts`, light and dark; Readex Pro embedded by the `expo-font` plugin; the web's stroke icons in `src/ui/icon-paths.ts` |
| Lists | FlashList with item types; the type and status chips on My leads stay pinned while the list scrolls |

Push notifications, the Insights tab (dashboards for team leaders, managers, the GM and the CEO) and moving leads
come in the next part.

## Run it

```bash
pnpm install
pnpm --filter @nova/shared --filter @nova/api-client build
cd apps/mobile
npx expo start            # then press i or a for a development build
```

The app talks to `EXPO_PUBLIC_API_URL` (staging by default, set per build profile in `eas.json`). For a local API,
start it with `EXPO_PUBLIC_API_URL=http://<your computer's LAN IP>:4000/api npx expo start`.

The libraries with native code (Gorhom, Reanimated, the date picker, secure storage) need a development build,
not Expo Go: `npx eas-cli@latest build --profile development --platform ios` (or `android`).

## Release

EAS Build and EAS Submit, no local Mac needed. Staff only: an unlisted App Store app on iOS and a private Google Play
app on Android. Bundle id and package: `com.novaproperties.sales`.

```bash
npx eas-cli@latest build --profile production --platform all
npx eas-cli@latest submit --profile production --platform ios
```

### Update the test apps without a build

Add the label `mobile-update` to a pull request: its JavaScript goes to the installed Android and TestFlight test apps
(channel `staging`), which pick it up the next time they are closed and opened, sometimes on the second time. Use a new
build instead when a native library, the icon, the name or a permission changed.

## Checks

`pnpm --filter @nova/mobile typecheck` and `pnpm --filter @nova/mobile test` (Jest with jest-expo and Testing Library).
They also run with the rest of the repo in CI.
