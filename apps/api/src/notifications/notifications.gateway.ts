import { Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { OnGatewayConnection, OnGatewayDisconnect, WebSocketGateway } from '@nestjs/websockets';
import type { Socket } from 'socket.io';
import { AuthService } from '../auth/auth.service';
import { SESSION_COOKIE } from '../auth/auth.guard';
import { sessionRoom, userRoom } from '../redis/live-sockets';

function cookieValue(header: string | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

const CHECK_EVERY_MS = 60_000;

/**
 * Live in-app alerts. Each signed-in user joins a room named after them, and one named after their sign-in, so
 * LiveSockets can cut the connection the moment that sign-in ends. Every minute the open connections are also
 * checked against the database, which catches sign-ins that simply expired.
 */
// No trailing slash: the web app's /api proxy strips it.
@WebSocketGateway({ path: '/api/socket.io', addTrailingSlash: false, cors: false })
export class NotificationsGateway implements OnGatewayConnection, OnGatewayDisconnect, OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger('Notifications');
  /** Connections on this instance and the sign-in each one belongs to. */
  private readonly open = new Map<Socket, string>();
  private timer?: ReturnType<typeof setInterval>;

  constructor(private readonly auth: AuthService) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => void this.dropEnded(), CHECK_EVERY_MS);
  }

  onApplicationShutdown() {
    clearInterval(this.timer);
  }

  async handleConnection(client: Socket) {
    const token =
      (client.handshake.auth?.token as string | undefined) ??
      cookieValue(client.handshake.headers.cookie, SESSION_COOKIE);
    const actor = token ? await this.auth.resolve(token).catch(() => null) : null;
    if (!actor) {
      client.disconnect(true);
      return;
    }
    await client.join([userRoom(actor.userId), sessionRoom(actor.sessionId)]);
    // The sign-in may have ended between the check above and joining the rooms: look once more.
    const live = await this.auth.liveSessionIds([actor.sessionId]).catch(() => new Set<string>());
    if (!live.has(actor.sessionId)) {
      client.disconnect(true);
      return;
    }
    if (client.connected) this.open.set(client, actor.sessionId);
    this.log.debug(`connected ${actor.userId}`);
  }

  handleDisconnect(client: Socket) {
    this.open.delete(client);
  }

  /** Cuts connections whose sign-in has ended. If the database can't be asked, they stay until the next check. */
  async dropEnded() {
    if (!this.open.size) return;
    try {
      const checked = [...this.open];
      const live = await this.auth.liveSessionIds([...new Set(checked.map(([, id]) => id))]);
      for (const [client, id] of checked) if (!live.has(id)) client.disconnect(true);
    } catch (e) {
      this.log.warn(`Live connection check failed: ${(e as Error).message}`);
    }
  }
}
