import { Logger } from '@nestjs/common';
import { OnGatewayConnection, WebSocketGateway } from '@nestjs/websockets';
import type { Socket } from 'socket.io';
import { AuthService } from '../auth/auth.service';
import { SESSION_COOKIE } from '../auth/auth.guard';

function cookieValue(header: string | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

/** Live in-app alerts. Each signed-in user joins a room named after them. */
// No trailing slash: the web app's /api proxy strips it.
@WebSocketGateway({ path: '/api/socket.io', addTrailingSlash: false, cors: false })
export class NotificationsGateway implements OnGatewayConnection {
  private readonly log = new Logger('Notifications');
  constructor(private readonly auth: AuthService) {}

  async handleConnection(client: Socket) {
    const token =
      (client.handshake.auth?.token as string | undefined) ??
      cookieValue(client.handshake.headers.cookie, SESSION_COOKIE);
    const actor = token ? await this.auth.resolve(token).catch(() => null) : null;
    if (!actor) {
      client.disconnect(true);
      return;
    }
    await client.join(`user:${actor.userId}`);
    this.log.debug(`connected ${actor.userId}`);
  }
}
