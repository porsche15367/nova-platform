import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { parsePoint, RADIUS_MAX_M, RADIUS_MIN_M, type AttendanceSetup, type Holiday, type WorkPlace } from '@nova/shared';
import { api, query, QueryRegistry } from '../../core/api';
import { dayOf, hrMessage, mapLink, today, whereAmI } from '../../core/hr';
import { I18n } from '../../core/i18n';
import { Confirm } from '../../ui/confirm';
import { Flash } from '../../ui/flash';
import { Icon } from '../../ui/icons';
import { Empty, Notice, PanelTitle } from '../../ui/ui';

/** Where and when people work: the offices, the working week and the official holidays. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, RouterLink, Empty, Icon, Notice, PanelTitle],
  host: { class: 'contents' },
  template: `
    <div class="flex items-center gap-3">
      <a routerLink="/attendance" class="grid h-11 w-11 place-items-center rounded-lg text-ink hover:bg-sunken" [attr.aria-label]="i.t('hr.att.back')"><nv-icon name="arrow-left" /></a>
      <h1 class="m-0 text-2xl leading-8 font-semibold">{{ i.t('hr.att.set') }}</h1>
    </div>
    @if (error()) {
      <nv-notice tone="error">{{ error() }}</nv-notice>
    }
    @if (q.data(); as x) {
      <div class="grid grid-cols-2 items-start gap-6 max-lg:grid-cols-1">
        <section class="panel">
          <nv-panel-title>{{ i.t('hr.att.offices') }}</nv-panel-title>
          <p class="m-0 px-5 pt-4 text-[13px] text-ink-muted">{{ i.t('hr.att.officesHint') }}</p>
          <ul class="m-0 list-none px-5 py-2">
            @for (p of x.places; track p.id) {
              <li class="flex flex-wrap items-center gap-x-4 gap-y-1 py-2">
                <span class="min-w-0 flex-1"><span class="font-semibold"><bdi>{{ p.name }}</bdi></span> <span class="ms-1.5 text-[13px] text-ink-muted"><bdi dir="ltr">{{ p.radius }} m</bdi></span></span>
                <a class="link text-[13px]" target="_blank" rel="noopener noreferrer" [href]="map(p)">{{ i.t('hr.att.map') }}</a>
                <button type="button" class="link text-[13px] text-urgent!" [disabled]="busy()" (click)="removeOffice(p)">{{ i.t('hr.att.removeOffice') }}</button>
              </li>
            } @empty {
              <li class="py-2">{{ i.t('hr.att.noOffices') }}</li>
            }
          </ul>
          <form class="flex flex-col gap-3 border-t border-line px-5 py-4" (ngSubmit)="addOffice()">
            <div class="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
              <label class="field">{{ i.t('hr.att.officeName') }}<input class="input" name="name" required minlength="2" maxlength="80" dir="auto" [(ngModel)]="name" /></label>
              <label class="field">{{ i.t('hr.att.radius') }}<input class="input" name="radius" type="number" inputmode="numeric" [min]="min" [max]="max" required [(ngModel)]="radius" /></label>
            </div>
            <label class="field">{{ i.t('hr.att.point') }}<input class="input" name="point" dir="ltr" required placeholder="30.0444, 31.2357" [(ngModel)]="point" /></label>
            <button type="button" class="btn btn-secondary btn-sm self-start" [disabled]="busy()" (click)="here()">{{ i.t(locating() ? 'hr.att.finding' : 'hr.att.here') }}</button>
            <p class="m-0 text-[13px] text-ink-muted">{{ i.t('hr.att.pointHint') }} {{ i.t('hr.att.radiusHint') }}</p>
            <button type="submit" class="btn btn-primary self-start" [disabled]="busy() || name().trim().length < 2 || !point().trim()">{{ i.t('hr.att.addOffice') }}</button>
          </form>
        </section>
        <div class="flex min-w-0 flex-col gap-6">
          <section class="panel">
            <nv-panel-title>{{ i.t('hr.att.rules') }}</nv-panel-title>
            <form class="flex flex-col gap-4 px-5 py-4" (ngSubmit)="saveRules()">
              <fieldset class="m-0 border-0 p-0">
                <legend class="mb-1.5 p-0 text-[13px] font-medium">{{ i.t('hr.att.workDays') }}</legend>
                <div class="flex flex-wrap gap-2">
                  @for (d of week; track d.n) {
                    <button type="button" class="btn btn-sm" [class]="days().has(d.n) ? 'btn-primary' : 'btn-secondary'" [attr.aria-pressed]="days().has(d.n)" (click)="toggle(d.n)">{{ d.name }}</button>
                  }
                </div>
              </fieldset>
              <div class="grid grid-cols-2 gap-3">
                <label class="field">{{ i.t('hr.att.starts') }}<input class="input" type="time" name="starts" required [(ngModel)]="starts" /></label>
                <label class="field">{{ i.t('hr.att.ends') }}<input class="input" type="time" name="ends" required [(ngModel)]="ends" /></label>
                <label class="field">{{ i.t('hr.att.grace') }}<input class="input" type="number" name="grace" inputmode="numeric" min="0" max="120" required [(ngModel)]="grace" /></label>
                @if (!started()) {
                  <label class="field">{{ i.t('hr.att.since') }}<input class="input" type="date" name="since" required [min]="now" [(ngModel)]="since" /></label>
                }
              </div>
              <p class="m-0 text-[13px] text-ink-muted">@if (started()) {{{ i.t('hr.att.sinceNote', { day: date(x.rules!.since) }) }} {{ i.t('hr.att.rulesHint') }}} @else if (!x.places.length) {{{ i.t('hr.att.needOffice') }}}</p>
              <button type="submit" class="btn btn-primary self-start" [disabled]="busy() || !x.places.length || !days().size">{{ i.t('hr.att.saveRules') }}</button>
            </form>
          </section>
          <section class="panel">
            <nv-panel-title>{{ i.t('hr.att.holidays') }}</nv-panel-title>
            <p class="m-0 px-5 pt-4 text-[13px] text-ink-muted">{{ i.t('hr.att.holidaysHint') }}</p>
            <ul class="m-0 list-none px-5 py-2">
              @for (h of x.holidays; track h.day) {
                <li class="flex items-center gap-4 py-2">
                  <span class="min-w-0 flex-1"><span class="font-semibold"><bdi>{{ h.name }}</bdi></span> <span class="ms-1.5 text-[13px] text-ink-muted">{{ date(h.day) }}</span></span>
                  @if (h.day > now) {
                    <button type="button" class="link text-[13px] text-urgent!" [disabled]="busy()" (click)="removeHoliday(h)">{{ i.t('hr.att.removeOffice') }}</button>
                  }
                </li>
              } @empty {
                <li class="py-2">{{ i.t('hr.att.noHolidays') }}</li>
              }
            </ul>
            <form class="flex flex-wrap items-end gap-3 border-t border-line px-5 py-4" (ngSubmit)="addHoliday()">
              <label class="field flex-[1_1_150px]">{{ i.t('hr.att.day') }}<input class="input" type="date" name="hday" required [(ngModel)]="hday" /></label>
              <label class="field flex-[2_1_180px]">{{ i.t('hr.att.holidayName') }}<input class="input" name="hname" required minlength="2" maxlength="80" dir="auto" [(ngModel)]="hname" /></label>
              <button type="submit" class="btn btn-secondary" [disabled]="busy() || !hday() || hname().trim().length < 2">{{ i.t('hr.att.addHoliday') }}</button>
            </form>
          </section>
        </div>
      </div>
    } @else if (q.error()) {
      <nv-notice tone="error">{{ message(q.error()) }}</nv-notice>
    } @else {
      <nv-empty>{{ i.t('common.loading') }}</nv-empty>
    }
  `,
})
export class AttendanceSetupPage {
  protected readonly i = inject(I18n);
  private readonly confirm = inject(Confirm);
  private readonly flash = inject(Flash);
  private readonly registry = inject(QueryRegistry);
  protected readonly now = today();
  protected readonly min = RADIUS_MIN_M;
  protected readonly max = RADIUS_MAX_M;
  protected readonly map = mapLink;
  protected readonly date = (d: string) => dayOf(this.i, d);
  protected readonly message = (e: unknown) => hrMessage(this.i, e);
  /** The week as it runs in Egypt, from Saturday. */
  protected readonly week = [6, 0, 1, 2, 3, 4, 5].map((n) => ({ n, name: new Intl.DateTimeFormat(this.i.locale === 'ar' ? 'ar-EG' : 'en-GB', { weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2023, 0, 1 + n))) }));

  protected readonly name = signal('');
  protected readonly point = signal('');
  protected readonly radius = signal(100);
  protected readonly days = signal<ReadonlySet<number>>(new Set([0, 1, 2, 3, 4]));
  protected readonly starts = signal('09:00');
  protected readonly ends = signal('17:00');
  protected readonly grace = signal(15);
  protected readonly since = signal(this.now);
  protected readonly hday = signal('');
  protected readonly hname = signal('');
  protected readonly busy = signal(false);
  protected readonly locating = signal(false);
  protected readonly error = signal('');
  /** Filled once, so a refresh behind the page never wipes what is being typed. */
  private filled = false;
  protected readonly q = query(() => ['attendance-setup'], async () => {
    const x = await api.hr.attendanceSetup();
    if (!this.filled && x.rules) {
      this.days.set(new Set(x.rules.workDays));
      this.starts.set(x.rules.startsAt);
      this.ends.set(x.rules.endsAt);
      this.grace.set(x.rules.grace);
      this.since.set(x.rules.since);
    }
    this.filled = true;
    return x;
  });
  /** Once counting has begun, its first day stays. */
  protected readonly started = computed(() => (this.q.data()?.rules?.since ?? '9999') <= this.now);

  protected toggle(n: number) {
    const next = new Set(this.days());
    if (!next.delete(n)) next.add(n);
    this.days.set(next);
  }

  private async run(fn: () => Promise<AttendanceSetup>): Promise<boolean> {
    this.busy.set(true);
    this.error.set('');
    try {
      this.q.set(await fn());
      this.flash.show(this.i.t('hr.att.saved'));
      this.registry.invalidate('my-today', 'attendance');
      return true;
    } catch (e) {
      this.error.set(this.message(e));
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  protected async here() {
    this.busy.set(true);
    this.locating.set(true);
    this.error.set('');
    try {
      const p = await whereAmI();
      this.point.set(`${p.lat.toFixed(6)}, ${p.lng.toFixed(6)}`);
    } catch (e) {
      this.error.set(this.message(e));
    } finally {
      this.busy.set(false);
      this.locating.set(false);
    }
  }
  protected async addOffice() {
    const p = parsePoint(this.point());
    if (!p) return this.error.set(this.i.t('hr.err.point'));
    if (await this.run(() => api.hr.addWorkPlace({ name: this.name().trim(), ...p, radius: Number(this.radius()) }))) {
      this.name.set('');
      this.point.set('');
    }
  }
  protected async removeOffice(p: WorkPlace) {
    const ok = await this.confirm.ask({ title: this.i.t('hr.att.removeOfficeTitle', { name: p.name }), body: this.i.t('hr.att.removeOfficeBody'), confirm: this.i.t('hr.att.removeOffice'), danger: true });
    if (ok) await this.run(() => api.hr.removeWorkPlace(p.id));
  }
  protected saveRules() {
    return this.run(() => api.hr.setAttendanceRules({ workDays: [...this.days()], startsAt: this.starts(), endsAt: this.ends(), grace: Number(this.grace()), since: this.since() }));
  }
  protected async addHoliday() {
    if (await this.run(() => api.hr.addHoliday({ day: this.hday(), name: this.hname().trim() }))) {
      this.hday.set('');
      this.hname.set('');
    }
  }
  protected removeHoliday(h: Holiday) {
    return this.run(() => api.hr.removeHoliday(h.day));
  }
}
