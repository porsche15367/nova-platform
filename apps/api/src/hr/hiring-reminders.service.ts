import { Inject, Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { INTERVIEW_ANSWER_MINUTES, INTERVIEW_REMIND_MINUTES, type NotificationItem } from '@nova/shared';
import { DB } from '../common/tokens';
import type { Db } from '../database/db';
import { NotificationsService } from '../notifications/notifications.service';

/** Reminds whoever holds an interview an hour before it, and asks what they thought when they said nothing after it. */
@Injectable()
export class HiringReminders {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly notify: NotificationsService,
  ) {}

  async sweep(now = new Date()) {
    const t = sql`${now.toISOString()}::timestamptz`;
    await this.claim(t, sql`reminded_at`, sql`i.at > ${t} and i.at <= ${t} + interval '1 minute' * ${INTERVIEW_REMIND_MINUTES}`, 'INTERVIEW_SOON', (n) => `Interview with ${n} soon`);
    await this.claim(t, sql`chased_at`, sql`i.at <= ${t} - interval '1 minute' * ${INTERVIEW_ANSWER_MINUTES}`, 'INTERVIEW_ANSWER', (n) => `How was ${n}?`);
  }

  /** One statement finds and claims them, so two workers never tell the same thing twice. */
  private async claim(t: SQL, mark: SQL, due: SQL, type: NotificationItem['type'], title: (name: string) => string) {
    const { rows } = await this.db.execute(sql`
      update interviews i set ${mark} = ${t} from candidates c join job_openings o on o.id = c.opening_id
       where c.id = i.candidate_id and i.cancelled_at is null and i.verdict is null and i.${mark} is null and ${due}
      returning i.id, i.company_id, i.interviewer_id, i.at, i.place, c.name, o.title`);
    for (const r of rows as Array<Record<'id' | 'company_id' | 'interviewer_id' | 'at' | 'place' | 'name' | 'title', string>>)
      await this.notify.send([r.interviewer_id], { companyId: r.company_id, type, title: title(r.name), body: r.title, data: { interview: r.id, name: r.name, job: r.title, meetingAt: new Date(r.at).toISOString(), room: r.place } });
  }
}
