import { Inject, Injectable, Logger } from '@nestjs/common';
import { Emitter } from '@socket.io/redis-emitter';
import type Redis from 'ioredis';
import { REDIS } from '../common/tokens';

export const userRoom = (userId: string) => `user:${userId}`;
export const sessionRoom = (sessionId: string) => `session:${sessionId}`;

/**
 * Cuts live alert connections when a sign-in ends, on every API instance, through Redis.
 * Call it after the database commit. It never throws: the gateway's own check drops anything this misses.
 */
@Injectable()
export class LiveSockets {
  private readonly log = new Logger(LiveSockets.name);
  private readonly emitter: Emitter;

  constructor(@Inject(REDIS) redis: Redis) {
    this.emitter = new Emitter(redis);
  }

  /** One sign-in ended: signed out. */
  dropSession(sessionId: string) {
    this.drop(() => this.emitter.in(sessionRoom(sessionId)).disconnectSockets(true));
  }

  /** Every sign-in of this person ended (login turned off, password reset), except the one named. */
  dropUser(userId: string, exceptSessionId?: string) {
    this.drop(() => {
      const room = this.emitter.in(userRoom(userId));
      (exceptSessionId ? room.except(sessionRoom(exceptSessionId)) : room).disconnectSockets(true);
    });
  }

  private drop(run: () => void) {
    try {
      run();
    } catch (e) {
      this.log.warn(`Could not disconnect live alerts: ${(e as Error).message}`);
    }
  }
}
