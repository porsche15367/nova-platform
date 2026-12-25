import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { reportError } from '../errors/error-tracking';
import { ReservationsService } from '../deals/reservations.service';
import { CollectionReminders } from '../collections/reminders.service';
import { ChequeReminders } from '../finance/cheque-reminders.service';
import { RegularReminders } from '../finance/regulars.service';
import { CommissionReminders } from '../finance/commission-forecast.service';
import { CommissionFiller } from '../finance/commissions.service';
import { StaffCashReminders } from '../finance/staff-cash.service';
import { MonthlyAlerts } from '../finance/summary.service';

const EVERY_MS = 60_000;

/** Every minute, sends the reminders that have come due: the accountant's, and reservations about to end. Each one is claimed in the database, so replicas don't repeat it. */
@Injectable()
export class CollectionWorker implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger('CollectionWorker');
  private timer?: ReturnType<typeof setInterval>;
  private busy = false;

  constructor(
    private readonly reminders: CollectionReminders,
    private readonly cheques: ChequeReminders,
    private readonly staff: StaffCashReminders,
    private readonly regulars: RegularReminders,
    private readonly commissions: CommissionFiller,
    private readonly earned: CommissionReminders,
    private readonly monthly: MonthlyAlerts,
    private readonly reservations: ReservationsService,
  ) {}

  onApplicationBootstrap() {
    this.timer = setInterval(() => void this.run(), EVERY_MS);
    void this.run();
  }

  async run() {
    if (this.busy) return;
    this.busy = true;
    for (const [name, list] of [['Collection', this.reminders], ['Cheque', this.cheques], ['Staff cash', this.staff], ['Regular payment', this.regulars], ['Commission', this.commissions], ['Commission due', this.earned], ['Monthly', this.monthly], ['Reservation', this.reservations]] as const) {
      try {
        await list.sweep();
      } catch (e) {
        this.log.error(`${name} reminders failed: ${(e as Error).message}`);
        reportError(e, { job: `reminders: ${name}` });
      }
    }
    this.busy = false;
  }

  onApplicationShutdown() {
    clearInterval(this.timer);
  }
}
