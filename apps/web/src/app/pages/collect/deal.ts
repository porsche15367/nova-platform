import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { map } from 'rxjs';
import { fmtDay, fmtEgp, fmtPercent, parseEgp, parsePercent, type CollectionDetail, type CollectionEvent } from '@nova/shared';
import { api, ApiError, errorMessage, query, QueryRegistry } from '../../core/api';
import { I18n } from '../../core/i18n';
import { Session } from '../../core/session';
import { Confirm } from '../../ui/confirm';
import { Flash } from '../../ui/flash';
import { Icon } from '../../ui/icons';
import { localDay } from '../../ui/plan-bits';
import { Empty, Notice } from '../../ui/ui';

/** One deal's collection: has the client paid the developer, or when should Nova ask again. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, Empty, Icon, Notice],
  host: { class: 'contents' },
  template: `
    @if (q.error() && !deal()) {
      <nv-notice tone="error">{{ say(q.error()) }}</nv-notice>
    } @else if (deal(); as d) {
      <div class="flex flex-wrap items-center gap-3">
        <a routerLink="/to-collect" class="grid h-11 w-11 place-items-center rounded-lg text-ink hover:bg-sunken" [attr.aria-label]="i.t('common.back')"><nv-icon name="arrow-left" /></a>
        <div class="min-w-0">
          <h1 class="m-0 text-2xl font-semibold"><bdi>{{ d.clientName }}</bdi></h1>
          <div class="text-ink-muted"><bdi>{{ d.unit }}</bdi>@if (d.project) { · <bdi>{{ d.project }}</bdi> }@if (d.developer) { · <bdi>{{ d.developer }}</bdi> } · <bdi>{{ d.salesmanName }}</bdi></div>
        </div>
        <a class="link ms-auto" [routerLink]="['/accounting/commissions/deals', d.dealId]">{{ i.t('fin.com.total') }}</a>
      </div>
      @if (error()) {
        <nv-notice tone="error">{{ error() }}</nv-notice>
      }
      <section class="panel overflow-hidden">
        <div class="flex flex-col gap-3 px-5 py-4">
          @if (!d.open) {
            <p class="m-0 font-medium">{{ i.t(enough() ? 'collect.done' : 'collect.closed') }}</p>
          } @else if (d.next) {
            @let n = d.next;
            <div>
              <h2 class="m-0 text-lg font-semibold">{{ i.t('collect.question') }}</h2>
              <div>{{ i.t('collect.nextDue', { amount: egp(n.amount), day: day(n.dueDate, i.locale) }) }}@if (n.daysLate) { · <span class="font-medium text-urgent">{{ n.daysLate === 1 ? i.t('collect.late.one') : i.t('collect.late.many', { n: n.daysLate }) }}</span> }</div>
              @if (d.remind; as r) {
                <div class="text-[13px] text-ink-muted">{{ i.t('collect.remindOn', { at: i.dt(r.at), reason: r.reason }) }}</div>
              }
            </div>
          } @else {
            <p class="m-0">{{ i.t('collect.noPlan') }}</p>
          }
          @if (d.open && d.planStatus === 'READY') {
            <nv-notice tone="warn">{{ i.t('collect.uncheckedPlan') }} @if (canWrite()) { <a class="link" [routerLink]="['/payment-plans', d.dealId]">{{ i.t('collect.checkIt') }}</a> }</nv-notice>
          }
          @if (canWrite() && form() === '' && d.planStatus !== 'MISSING') {
            <div class="flex flex-wrap gap-2">
              <button type="button" class="btn btn-primary" (click)="start('paid', d)">{{ i.t(d.open ? 'collect.yes' : 'collect.recordTitle') }}</button>
              @if (d.open && d.next) {
                <button type="button" class="btn btn-secondary" (click)="start('later', d)">{{ i.t('collect.notYet') }}</button>
              }
            </div>
          }
        </div>
        @if (form() === 'paid') {
          <form class="flex flex-col gap-3 border-t border-line px-5 py-4" (submit)="$event.preventDefault(); pay(d)">
            <h3 class="m-0 font-semibold">{{ i.t('collect.recordTitle') }}</h3>
            <div class="flex flex-wrap gap-3">
              <label class="field w-44">{{ i.t('collect.amount') }}<input class="input" dir="ltr" inputmode="decimal" [value]="amount()" (input)="amount.set(val($event))" /></label>
              <label class="field w-44">{{ i.t('collect.paidOn') }}<input class="input" type="date" [max]="today" [value]="paidOn()" (input)="paidOn.set(val($event))" /></label>
              <label class="field flex-[1_1_200px]">{{ i.t('collect.note') }}<input class="input" maxlength="300" [value]="note()" (input)="note.set(val($event))" /></label>
            </div>
            <div class="field">
              <span>{{ i.t('collect.proof') }}</span>
              <label class="inline-flex min-h-11 max-w-full cursor-pointer items-center gap-2 self-start rounded-lg border px-3 text-[13px] font-semibold focus-within:outline-2 focus-within:outline-action" [class]="proof() ? 'border-positive bg-positive-soft text-positive' : 'border-dashed border-line-strong text-ink-muted hover:bg-sunken'">
                <nv-icon [name]="proof() ? 'check' : 'upload'" /><span class="truncate"><bdi>{{ proof()?.fileName ?? i.t('collect.choose') }}</bdi></span>
                <input type="file" accept="application/pdf,image/*" class="sr-only" [attr.aria-label]="i.t('collect.proof')" (change)="upload($event)" />
              </label>
            </div>
            <div class="flex gap-2">
              <button type="submit" class="btn btn-primary" [disabled]="busy()">{{ i.t('collect.record') }}</button>
              <button type="button" class="btn btn-ghost" (click)="form.set('')">{{ i.t('common.cancel') }}</button>
            </div>
          </form>
        }
        @if (form() === 'later') {
          <form class="flex flex-col gap-3 border-t border-line px-5 py-4" (submit)="$event.preventDefault(); remind(d)">
            <h3 class="m-0 font-semibold">{{ i.t('collect.remindTitle') }}</h3>
            <div class="flex flex-wrap gap-3">
              <label class="field w-44">{{ i.t('collect.date') }}<input class="input" type="date" [min]="today" [value]="date()" (input)="date.set(val($event))" /></label>
              <label class="field w-36">{{ i.t('collect.time') }}<input class="input" type="time" [value]="time()" (input)="time.set(val($event))" /></label>
              <label class="field flex-[1_1_220px]">{{ i.t('collect.why') }}<input class="input" maxlength="300" [value]="why()" (input)="why.set(val($event))" /></label>
            </div>
            <p class="m-0 text-[13px] text-ink-muted">{{ i.t('collect.dueStays') }}</p>
            <div class="flex gap-2">
              <button type="submit" class="btn btn-primary" [disabled]="busy()">{{ i.t('collect.set') }}</button>
              <button type="button" class="btn btn-ghost" (click)="form.set('')">{{ i.t('common.cancel') }}</button>
            </div>
          </form>
        }
        <div class="flex flex-wrap items-end gap-x-10 gap-y-3 border-t border-line px-5 py-4">
          <div><div class="text-[13px] text-ink-muted">{{ i.t('collect.price') }}</div><span class="tabular"><bdi dir="ltr">{{ egp(d.price) }}</bdi></span></div>
          <div>
            <div class="text-[13px] text-ink-muted">{{ i.t('collect.paidOf', { p: share(d) }) }}</div>
            <span class="tabular"><bdi dir="ltr">{{ egp(d.paid) }}</bdi></span>
          </div>
          <div>
            @if (form() === 'follow') {
              <form class="flex flex-wrap items-end gap-2" (submit)="$event.preventDefault(); follow(d)">
                <label class="field w-56">{{ i.t('collect.follow') }} (%)<input class="input" dir="ltr" inputmode="decimal" [value]="percent()" (input)="percent.set(val($event))" /></label>
                <button type="submit" class="btn btn-primary" [disabled]="busy()">{{ i.t('common.save') }}</button>
                <button type="button" class="btn btn-ghost" (click)="form.set('')">{{ i.t('common.cancel') }}</button>
                <span class="w-full text-[13px] text-ink-muted">{{ i.t('collect.followHint') }}</span>
              </form>
            } @else {
              {{ i.t('collect.followed', { p: pct(d.followPercent) }) }}
              @if (canWrite()) {
                <button type="button" class="link ms-2" (click)="start('follow', d)">{{ i.t('collect.change') }}</button>
              }
            }
          </div>
        </div>
      </section>
      <section class="panel overflow-hidden">
        <h2 class="m-0 px-5 py-3 text-base font-semibold">{{ i.t('collect.payments') }}</h2>
        <ul class="m-0 list-none p-0">
          @for (p of d.payments; track p.id) {
            <li class="flex flex-wrap items-start gap-x-6 gap-y-1 border-t border-line px-5 py-3">
              <span class="min-w-0 flex-[1_1_240px]">
                <span class="tabular font-semibold" [class.line-through]="p.removed"><bdi dir="ltr">{{ egp(p.amount) }}</bdi></span> · {{ day(p.paidOn, i.locale) }}
                <span class="block text-[13px] text-ink-muted">{{ i.t('collect.by', { name: p.byName, at: i.dt(p.createdAt) }) }}</span>
                @if (p.note) {
                  <span class="block text-[13px]"><bdi>{{ p.note }}</bdi></span>
                }
                @if (p.removed; as r) {
                  <span class="block text-[13px] text-urgent">{{ i.t('collect.removed', { name: r.byName, reason: r.reason }) }}</span>
                }
              </span>
              <span class="flex gap-4">
                <button type="button" class="link py-2" (click)="openProof(p.proofId)">{{ i.t('collect.openProof') }}</button>
                @if (canWrite() && !p.removed) {
                  <button type="button" class="link py-2 text-urgent!" [disabled]="busy()" (click)="remove(p.id)">{{ i.t('collect.remove') }}</button>
                }
              </span>
            </li>
          } @empty {
            <li class="border-t border-line px-5 py-3 text-ink-muted">{{ i.t('collect.noPayments') }}</li>
          }
        </ul>
      </section>
      <section class="panel overflow-hidden">
        <h2 class="m-0 flex items-center justify-between gap-3 px-5 py-3 text-base font-semibold">{{ i.t('collect.installments') }} <a class="link text-[13px]" [routerLink]="['/payment-plans', d.dealId]">{{ i.t('common.open') }}</a></h2>
        @if (d.installments.length) {
          <div class="max-h-96 overflow-auto">
            <table class="table-std border-t border-line">
              <thead><tr><th>{{ i.t('plans.due') }}</th><th class="text-end!">{{ i.t('plans.amount') }}</th><th>{{ i.t('common.status') }}</th></tr></thead>
              <tbody>
                @for (x of d.installments; track x.position) {
                  @let st = state(x);
                  <tr>
                    <td>{{ day(x.dueDate, i.locale) }}<span class="block text-xs text-ink-muted"><bdi dir="ltr">{{ pct(x.percent) }}%</bdi></span></td>
                    <td class="tabular text-end"><bdi dir="ltr">{{ egp(x.amount) }}</bdi></td>
                    <td><span class="chip" [class]="tone[st]">{{ i.t('collect.status.' + st) }}</span></td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        } @else {
          <p class="m-0 border-t border-line px-5 py-3 text-ink-muted">{{ i.t('collect.noPlan') }}</p>
        }
      </section>
      @if (d.history.length) {
        <section class="panel px-5 py-4">
          <h2 class="m-0 text-base font-semibold">{{ i.t('collect.history') }}</h2>
          <ul class="m-0 mt-2 flex list-none flex-col gap-2 p-0">
            @for (e of d.history; track e.id) {
              <li>{{ words(e) }}<span class="block text-[13px] text-ink-muted">{{ i.t('collect.by', { name: e.byName, at: i.dt(e.at) }) }}</span></li>
            }
          </ul>
        </section>
      }
    } @else {
      <nv-empty>{{ i.t('common.loading') }}</nv-empty>
    }
  `,
})
export class CollectDealPage {
  protected readonly i = inject(I18n);
  private readonly s = inject(Session);
  private readonly confirm = inject(Confirm);
  private readonly flash = inject(Flash);
  private readonly registry = inject(QueryRegistry);
  protected readonly canWrite = computed(() => this.s.has('FINANCE'));
  protected readonly egp = fmtEgp;
  protected readonly pct = fmtPercent;
  protected readonly day = fmtDay;
  protected readonly today = localDay();
  protected val = (e: Event) => (e.target as HTMLInputElement).value;
  protected readonly tone = { paid: 'bg-positive-soft! text-positive!', part: 'bg-clock-soft! text-clock-ink!', late: 'bg-urgent-soft! text-urgent!', ahead: '' };

  private readonly id = toSignal(inject(ActivatedRoute).paramMap.pipe(map((p) => p.get('id')!)), { requireSync: true });
  protected readonly q = query(() => ['collect-deal', this.id()], (k) => api.collections.get(String(k[1])));
  protected readonly deal = computed(() => (this.q.data()?.dealId === this.id() ? this.q.data()! : null));
  protected readonly enough = computed(() => {
    const d = this.deal();
    return !!d && this.shareOf(d) >= d.followPercent;
  });

  protected readonly form = signal<'' | 'paid' | 'later' | 'follow'>('');
  protected readonly amount = signal('');
  protected readonly paidOn = signal('');
  protected readonly note = signal('');
  protected readonly proof = signal<{ id: string; fileName: string } | null>(null);
  protected readonly date = signal('');
  protected readonly time = signal('');
  protected readonly why = signal('');
  protected readonly percent = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal('');

  constructor() {
    effect(() => {
      this.id();
      untracked(() => {
        this.form.set('');
        this.error.set('');
      });
    });
  }

  private shareOf = (d: CollectionDetail) => Math.floor((d.paid / d.price) * 10_000);
  protected share = (d: CollectionDetail) => fmtPercent(this.shareOf(d));
  protected state(x: { amount: number; paid: number; dueDate: string }): 'paid' | 'part' | 'late' | 'ahead' {
    if (x.paid >= x.amount) return 'paid';
    if (x.dueDate < this.today) return 'late';
    return x.paid ? 'part' : 'ahead';
  }

  protected words(e: CollectionEvent) {
    const d = e.data;
    return this.i.t(`collect.ev.${e.type}`, {
      amount: fmtEgp(d.amount ?? 0),
      date: d.date ? fmtDay(d.date, this.i.locale) : '',
      dueDate: d.dueDate ? fmtDay(d.dueDate, this.i.locale) : '',
      at: d.at ? this.i.dt(d.at) : '',
      reason: d.reason ?? '',
      percent: fmtPercent(d.percent ?? 0),
    });
  }

  /** A refusal in the reader's language when the server gave a code we know. */
  protected say(e: unknown): string {
    const code = e instanceof ApiError ? (e.body as { code?: string } | null)?.code : undefined;
    return (code && this.i.raw<string>(`collect.err.${code}`)) || errorMessage(e);
  }
  private stop(key: string) {
    this.error.set(this.i.t(`collect.err.${key}`));
  }

  protected start(form: 'paid' | 'later' | 'follow', d: CollectionDetail) {
    this.error.set('');
    this.amount.set(d.next ? fmtEgp(d.next.amount) : '');
    this.paidOn.set(this.today);
    this.note.set('');
    this.proof.set(null);
    this.date.set('');
    this.time.set('10:00');
    this.why.set('');
    this.percent.set(fmtPercent(d.followPercent));
    this.form.set(form);
  }

  protected async upload(ev: Event) {
    const file = (ev.target as HTMLInputElement).files?.[0];
    if (!file) return;
    this.error.set('');
    try {
      this.proof.set(await api.attachments.upload(file, file.name));
    } catch (e) {
      this.error.set(errorMessage(e));
    }
  }
  protected async openProof(id: string) {
    try {
      window.open((await api.attachments.url(id)).url, '_blank', 'noopener');
    } catch (e) {
      this.error.set(errorMessage(e));
    }
  }

  private async run(work: () => Promise<CollectionDetail>, done: string) {
    this.busy.set(true);
    this.error.set('');
    try {
      this.q.set(await work());
      this.form.set('');
      this.registry.invalidate('collect', 'collect-summary', 'fin-com', 'fin-com-summary', 'fin-com-deal', 'fin-com-expected');
      this.flash.show(this.i.t(done));
    } catch (e) {
      this.error.set(this.say(e));
    } finally {
      this.busy.set(false);
    }
  }

  protected pay(d: CollectionDetail) {
    const amount = parseEgp(this.amount());
    const proof = this.proof();
    if (!amount) return this.stop('amount');
    if (!this.paidOn()) return this.stop('when');
    if (!proof) return this.stop('needProof');
    void this.run(() => api.collections.addPayment(d.dealId, { paidOn: this.paidOn(), amount, proofId: proof.id, note: this.note().trim() || null }), 'collect.recorded');
  }
  protected remind(d: CollectionDetail) {
    if (!this.date() || !this.time()) return this.stop('when');
    if (this.why().trim().length < 3) return this.stop('reason');
    const at = new Date(`${this.date()}T${this.time()}`);
    if (at.getTime() <= Date.now()) return this.stop('REMIND_PAST');
    void this.run(() => api.collections.remind(d.dealId, { at: at.toISOString(), reason: this.why().trim() }), 'collect.reminded');
  }
  protected follow(d: CollectionDetail) {
    const percent = parsePercent(this.percent());
    if (!percent) return this.stop('percent');
    void this.run(() => api.collections.follow(d.dealId, percent), 'collect.saved');
  }
  protected async remove(id: string) {
    const reason = await this.confirm.askReason({ title: this.i.t('collect.removeTitle'), confirm: this.i.t('collect.remove'), reasonLabel: this.i.t('collect.removeWhy'), danger: true });
    if (reason) await this.run(() => api.collections.removePayment(id, reason), 'collect.saved');
  }
}
