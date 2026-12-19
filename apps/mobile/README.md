# Nova mobile (sales only)

Placeholder. The mobile app comes after the web system and covers the sales part only:
my leads (fresh and cold calls), recording actions, callbacks, my deals, my performance, and alerts.
HR and Finance stay on the web.

Plan:

- Expo with React Native, joining the pnpm workspace when work starts.
- Uses `@nova/api-client` and `@nova/shared`, so types and requests match the web app exactly.
- Signs in with `POST /api/auth/login` and the header `X-Client: mobile`, which returns a bearer token
  instead of a cookie. The token goes in the device's secure storage.
- Live alerts over the same Socket.IO endpoint (`/api/socket.io`, token in `auth.token`), plus push
  notifications: the API's `NotificationsService.send` is the single place to add Expo push delivery.
