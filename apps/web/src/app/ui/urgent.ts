import { ChangeDetectionStrategy, Component, effect, inject, untracked } from '@angular/core';
import { Router, type UrlTree } from '@angular/router';
import { BrnDialogDescription, BrnDialogService, BrnDialogTitle, injectBrnDialogContext, type BrnDialogRef } from '@spartan-ng/brain/dialog';
import type { NotificationItem } from '@nova/shared';
import { I18n } from '../core/i18n';
import { Live, notificationText } from '../core/live';
import { Session } from '../core/session';
import { notificationLink } from './notifications-menu';
import { LeadMoveAccess, MoveLeadDialog, movable } from './move-lead-dialog';

type Ctx = { close: (result?: unknown) => void };

/**
 * The popup for leads that need action now. It lists every waiting alert, newest first,
 * and stays until the person opens one or says they've seen them.
 */
@Component({
  selector: 'nv-urgent-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BrnDialogTitle, BrnDialogDescription],
  host: { class: 'nv-dialog block w-[min(480px,calc(100vw-2rem))] rounded-[16px] border-2 border-urgent bg-surface p-6 shadow-xl' },
  template: `
    <h2 brnDialogTitle class="m-0 flex items-center gap-2 text-lg leading-7 font-semibold text-urgent">
      <span class="nv-pulse inline-block size-2.5 rounded-full bg-urgent" aria-hidden="true"></span>
      {{ title() }}
    </h2>
    <p brnDialogDescription class="mt-1 mb-0 text-sm text-ink-muted">{{ i.t(live.urgent().some((n) => n.leadId) ? 'urgent.subtitle' : 'urgent.collectSub') }}</p>
    <ul class="m-0 mt-4 flex max-h-[50vh] list-none flex-col gap-2 overflow-y-auto p-0">
      @for (n of live.urgent(); track n.id) {
        @let text = words(n);
        <li class="flex items-start justify-between gap-3 rounded-[12px] border border-line p-3">
          <div class="min-w-0">
            <div class="font-semibold">{{ text.title }}</div>
            <div class="text-[13px] text-ink-muted">{{ text.body }}</div>
            <div class="mt-1 text-[12px] text-ink-muted">{{ time(n.createdAt) }}</div>
          </div>
          <div class="flex shrink-0 flex-col gap-2">
            @if (canMove(n)) {
              <button type="button" class="btn btn-move" (click)="move(n)">{{ i.t('common.moveLead') }}</button>
            }
            @if (linkOf(n)) {
              <button type="button" class="btn btn-secondary" (click)="open(n)">{{ i.t('common.open') }}</button>
            }
          </div>
        </li>
      }
    </ul>
    <div class="mt-5 flex items-center justify-end gap-3">
      <span class="me-auto text-[12px] text-ink-muted">{{ i.t('urgent.later') }}</span>
      <button type="button" class="btn btn-primary" data-autofocus (click)="c.close('seen')">{{ i.t('urgent.gotIt') }}</button>
    </div>
  `,
})
export class UrgentDialog {
  protected readonly i = inject(I18n);
  protected readonly live = inject(Live);
  protected readonly s = inject(Session);
  private readonly access = inject(LeadMoveAccess);
  protected readonly c = injectBrnDialogContext<Ctx>();
  private readonly router = inject(Router);
  private readonly mover = inject(MoveLeadDialog);
  protected words = (n: NotificationItem) => notificationText(this.i, n, this.s.me()?.id);

  protected time(iso: string) {
    return new Intl.DateTimeFormat(this.i.locale, { hour: 'numeric', minute: '2-digit', day: 'numeric', month: 'short' }).format(new Date(iso));
  }

  /** Go to the lead and get out of the way. This alert counts as seen; the others stay unread and come back in a few minutes. */
  protected open(n: NotificationItem) {
    const link = this.linkOf(n);
    void this.live.acknowledge([n.id]);
    this.live.later(this.live.urgent().map((x) => x.id));
    this.c.close('opened');
    if (link) void this.router.navigateByUrl(Array.isArray(link) ? this.router.createUrlTree(link) : link);
  }

  /** Managers can move it from here; the person holding the lead acts on it instead. */
  protected canMove(n: NotificationItem) {
    return (
      movable(n) &&
      this.s.has('CEO', 'GM', 'DIRECTOR', 'SALES_MANAGER', 'TEAM_LEADER') &&
      (n.data as { holderUserId?: string }).holderUserId !== this.s.me()?.id &&
      // Live alerts carry no status yet; the popup checks again once it loads the lead.
      this.access.action(n.leadStatus) !== null
    );
  }
  /** The Move popup opens on top; once moved, this alert is done and leaves the list. */
  protected async move(n: NotificationItem) {
    if ((await this.mover.open(n.leadId!)) !== 'moved') return;
    void this.live.acknowledge([n.id]);
    if (!this.live.urgent().length) this.c.close('seen');
  }

  /** A lead alert opens its lead; the accountant's reminder opens its deal. */
  protected linkOf(n: NotificationItem): string[] | UrlTree | null {
    return n.leadId ? this.s.leadLink(n.leadId) : notificationLink(this.s, n);
  }

  protected title() {
    if (this.live.urgent().every((x) => !x.leadId)) return this.i.t('urgent.collect');
    const n = this.live.urgent().length;
    if (n === 1) return this.i.t('urgent.titleOne');
    if (n === 2) return this.i.t('urgent.titleTwo');
    return this.i.t(n <= 10 ? 'urgent.titleMany' : 'urgent.titleLots', { n });
  }
}

/** Opens the urgent popup whenever alerts are waiting. "Got it" counts them all as seen; Open, Escape or an outside click puts the rest off. */
@Component({
  selector: 'nv-urgent',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: '',
})
export class UrgentAlerts {
  private readonly live = inject(Live);
  private readonly dialogs = inject(BrnDialogService);
  private ref: BrnDialogRef | null = null;

  constructor() {
    effect(() => {
      const waiting = this.live.urgent().length;
      untracked(() => {
        if (waiting && !this.ref) this.show();
        // Emptied from elsewhere (the lead moved away, or "Got it" in another tab): nothing left to show.
        if (!waiting && this.ref) this.ref.close('empty');
      });
    });
  }

  private show() {
    const ref = this.dialogs.open(UrgentDialog, undefined, {}, {
      role: 'alertdialog',
      backdropClass: 'nv-dialog-backdrop',
      autoFocus: '[data-autofocus]',
    });
    this.ref = ref;
    ref.closed$.subscribe((how) => {
      this.ref = null;
      const waiting = this.live.urgent().map((n) => n.id);
      // Only "Got it" counts as seen. Escape or a click outside just puts them off, so a brushed backdrop loses nothing.
      if (how === 'seen') void this.live.acknowledge(waiting);
      else if (how !== 'opened' && how !== 'empty') this.live.later(waiting);
    });
  }
}
