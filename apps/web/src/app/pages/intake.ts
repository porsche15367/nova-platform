import { ChangeDetectionStrategy, Component, computed, inject, output, signal } from '@angular/core';
import { FormsModule, NgForm } from '@angular/forms';
import { LEAD_KINDS, LEAD_SOURCES, PROPERTY_TYPES, type DuplicateCheck, type LeadKind, type LeadSource, type PropertyType } from '@nova/shared';
import { api, errorMessage, query } from '../core/api';
import { parseCsv } from '../core/csv';
import { I18n } from '../core/i18n';
import { LeadText, ResponseClock } from '../ui/lead-bits';
import { Empty, Notice, OutcomeBadge, PageHeader, PanelTitle, Stat, type Msg } from '../ui/ui';

function blankLead() {
  return {
    clientName: '',
    source: 'FACEBOOK' as LeadSource,
    kind: 'FRESH' as LeadKind,
    propertyType: '' as PropertyType | '',
    rooms: null as number | null,
    bathrooms: null as number | null,
    project: '',
    developer: '',
    budgetMin: '',
    budgetMax: '',
    note: '',
  };
}

/** Phone first: an existing client gets the new request, and can go straight to the salesman who knows them. */
@Component({
  selector: 'nv-add-lead',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, Notice, OutcomeBadge],
  host: { class: 'panel flex min-w-0 flex-[1_1_380px] flex-col gap-4 p-6' },
  template: `
    <h2 class="m-0 text-lg font-semibold">{{ i.t('intake.add') }}</h2>
    <form #form="ngForm" (ngSubmit)="submit(form)" class="flex flex-col gap-4">
      <label class="field">{{ i.t('intake.phoneFirst') }}<input class="input" name="phone" dir="ltr" inputmode="tel" required [(ngModel)]="phone" (blur)="runCheck()" /></label>
      @if (check()?.client; as client) {
        <div class="flex flex-col gap-2 rounded-lg bg-clock-soft p-4 text-[13px] text-clock-ink">
          <div class="font-semibold">{{ i.t('intake.existing', { name: client.name }) }}</div>
          <ul class="m-0 flex list-none flex-col gap-1 p-0">
            @for (r of check()!.requests; track r.id) {
              <li class="flex flex-wrap items-center gap-2">
                <nv-outcome [status]="r.status" />
                {{ r.propertyType ? i.t('types.' + r.propertyType) : i.t('common.request') }}{{ r.project ? ', ' + r.project : '' }}{{ r.salesman ? ' · ' + r.salesman.name + (r.team ? ', ' + r.team.name : '') : '' }}
              </li>
            }
          </ul>
          <fieldset class="m-0 flex flex-col gap-1 border-0 p-0">
            @for (h of handlers(); track h.id) {
              <label class="flex items-center gap-2"><input type="radio" name="route" [checked]="sendTo() === h.id" (change)="sendTo.set(h.id)" />{{ i.t('intake.sendSame', { name: h.name }) }}</label>
            }
            <label class="flex items-center gap-2"><input type="radio" name="route" [checked]="sendTo() === null" (change)="sendTo.set(null)" />{{ i.t('intake.routeFresh') }}</label>
          </fieldset>
        </div>
      } @else if (check()) {
        <nv-notice>{{ i.t('intake.newClient') }}</nv-notice>
      }
      @if (!check()?.client) {
        <label class="field">{{ i.t('intake.clientName') }}<input class="input" name="clientName" required minlength="2" [(ngModel)]="f.clientName" /></label>
      }
      <div class="grid grid-cols-2 gap-4">
        <label class="field">{{ i.t('intake.leadSource') }}
          <select class="input" name="source" required [(ngModel)]="f.source">
            @for (s of sources; track s) {
              <option [value]="s">{{ i.t('sources.' + s) }}</option>
            }
          </select>
        </label>
        <label class="field">{{ i.t('intake.kind') }}
          <select class="input" name="kind" [(ngModel)]="f.kind">
            @for (k of kinds; track k) {
              <option [value]="k">{{ k === 'FRESH' ? i.t('leads.fresh') : i.t('leads.cold') }}</option>
            }
          </select>
        </label>
        <label class="field">{{ i.t('intake.lookingFor') }}
          <select class="input" name="propertyType" [(ngModel)]="f.propertyType">
            <option value="">—</option>
            @for (p of types; track p) {
              <option [value]="p">{{ i.t('types.' + p) }}</option>
            }
          </select>
        </label>
        <div class="grid grid-cols-2 gap-2">
          <label class="field">{{ i.t('intake.rooms') }}<input class="input" name="rooms" type="number" min="0" max="50" [(ngModel)]="f.rooms" /></label>
          <label class="field">{{ i.t('intake.baths') }}<input class="input" name="bathrooms" type="number" min="0" max="50" [(ngModel)]="f.bathrooms" /></label>
        </div>
        <label class="field">{{ i.t('intake.projectIf') }}<input class="input" name="project" [(ngModel)]="f.project" /></label>
        <label class="field">{{ i.t('intake.developerIf') }}<input class="input" name="developer" [(ngModel)]="f.developer" /></label>
        <label class="field">{{ i.t('intake.budgetFrom') }}<input class="input" name="budgetMin" inputmode="numeric" dir="ltr" [(ngModel)]="f.budgetMin" /></label>
        <label class="field">{{ i.t('intake.budgetTo') }}<input class="input" name="budgetMax" inputmode="numeric" dir="ltr" [(ngModel)]="f.budgetMax" /></label>
      </div>
      <label class="field">{{ i.t('intake.noteSales') }}<textarea class="input" name="note" maxlength="2000" [(ngModel)]="f.note"></textarea></label>
      @if (msg(); as m) {
        <nv-notice [tone]="m.tone">{{ m.text }}</nv-notice>
      }
      <div><button type="submit" class="btn btn-primary" [disabled]="busy()">{{ i.t('intake.submit') }}</button></div>
    </form>
  `,
})
export class AddLead {
  protected readonly i = inject(I18n);
  readonly added = output<void>();
  protected readonly sources = LEAD_SOURCES;
  protected readonly kinds = LEAD_KINDS;
  protected readonly types = PROPERTY_TYPES;
  protected phone = '';
  protected f = blankLead();
  protected readonly check = signal<DuplicateCheck | null>(null);
  protected readonly sendTo = signal<string | null>(null);
  protected readonly msg = signal<Msg>(null);
  protected readonly busy = signal(false);
  protected readonly handlers = computed(() => [
    ...new Map((this.check()?.requests ?? []).filter((r) => r.salesman).map((r) => [r.salesman!.id, r.salesman!])).values(),
  ]);

  async runCheck() {
    if (this.phone.replace(/\D/g, '').length < 8) return;
    this.check.set(await api.leads.checkPhone(this.phone));
    this.sendTo.set(null);
  }

  async submit(form: NgForm) {
    if (form.invalid) return;
    const num = (v: string | number | null) => (v === null || v === '' ? null : Number(String(v).replace(/[^\d]/g, '')));
    const f = this.f;
    this.busy.set(true);
    try {
      await api.leads.create({
        phone: this.phone,
        clientName: this.check()?.client?.name ?? f.clientName,
        kind: f.kind,
        source: f.source,
        propertyType: f.propertyType || null,
        rooms: num(f.rooms),
        bathrooms: num(f.bathrooms),
        project: f.project || null,
        developer: f.developer || null,
        budgetMin: num(f.budgetMin),
        budgetMax: num(f.budgetMax),
        note: f.note || null,
        sendToSalesmanId: this.sendTo(),
      });
      this.msg.set({ tone: 'success', text: this.sendTo() ? this.i.t('intake.sent') : this.i.t('intake.added') });
      this.f = blankLead();
      this.phone = '';
      form.resetForm({ ...this.f, phone: '' });
      this.check.set(null);
      this.sendTo.set(null);
      this.added.emit();
    } catch (e) {
      this.msg.set({ tone: 'error', text: errorMessage(e) });
    } finally {
      this.busy.set(false);
    }
  }
}

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, AddLead, Empty, Notice, PageHeader, PanelTitle, ResponseClock, Stat],
  host: { class: 'contents' },
  template: `
    <nv-page-header [title]="i.t('intake.title')" [subtitle]="i.t('intake.subtitle')">
      <div class="flex flex-col items-end gap-1">
        <label class="inline-flex h-10 cursor-pointer items-center rounded-lg border border-line-strong bg-surface px-4 font-semibold hover:bg-sunken" [title]="i.t('intake.importHint')">
          {{ i.t('intake.importCsv') }}
          <input type="file" accept=".csv,text/csv" class="sr-only" (change)="importCsv($event)" />
        </label>
        @if (csvMsg()) {
          <span class="text-[13px] text-ink-muted" role="status">{{ csvMsg() }}</span>
        }
      </div>
    </nv-page-header>
    <section class="grid grid-cols-3 gap-4 max-lg:grid-cols-1">
      <nv-stat [label]="i.t('intake.waiting')" [value]="waiting.data()?.length ?? '—'" [tone]="nearLimit() ? 'clock' : undefined" [hint]="nearLimit() ? nearLimit() + ' ≤ 5 ' + i.t('common.min') : null" />
    </section>
    <div class="flex flex-wrap items-start gap-6">
      <nv-add-lead (added)="waiting.reload()" />
      <section class="panel min-w-0 flex-[1.3_1_520px] overflow-hidden">
        <nv-panel-title>{{ i.t('intake.waiting') }}</nv-panel-title>
        @if (routeMsg(); as m) {
          <div class="px-5 pt-3"><nv-notice [tone]="m.tone">{{ m.text }}</nv-notice></div>
        }
        @if (!waiting.data()) {
          <nv-empty>{{ i.t('common.loading') }}</nv-empty>
        } @else if (!waiting.data()!.length) {
          <nv-empty>{{ i.t('common.noData') }}</nv-empty>
        } @else {
          <div class="overflow-x-auto">
            <table class="table-std">
              <thead>
                <tr>
                  <th>{{ i.t('common.client') }}</th>
                  <th>{{ i.t('common.source') }}</th>
                  <th>{{ i.t('common.clock') }}</th>
                  <th>{{ i.t('intake.sendTo') }}</th>
                </tr>
              </thead>
              <tbody>
                @for (l of waiting.data(); track l.id) {
                  <tr>
                    <td>
                      <span class="font-semibold">{{ l.client.name }}</span>
                      <span class="block text-[13px] text-ink-muted">{{ txt.want(l) }}</span>
                    </td>
                    <td>{{ txt.source(l) }}<span class="block text-xs text-ink-muted">{{ i.ago(l.createdAt) }}</span></td>
                    <td>
                      @if (l.clockDeadline) {
                        <nv-clock [deadline]="l.clockDeadline" [assignedAt]="l.assignedAt" />
                      } @else {
                        <span class="text-xs text-ink-muted">{{ i.t('clock.noClock') }}</span>
                      }
                    </td>
                    <td>
                      <form class="flex gap-2" (submit)="$event.preventDefault(); route(l.id, pick.value)">
                        <select #pick class="input" [attr.aria-label]="i.t('intake.sendTo')" required>
                          <option value="" disabled selected>{{ i.t('intake.sendTo') }}</option>
                          @for (p of sms(); track p.userId) {
                            <option [value]="p.userId">{{ p.name }}</option>
                          }
                        </select>
                        <button type="submit" class="btn btn-primary">{{ i.t('common.send') }}</button>
                      </form>
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        }
        <div class="border-t border-line px-5 py-3 text-[13px] text-ink-muted">{{ i.t('intake.opsClock') }}</div>
      </section>
    </div>
  `,
})
export class IntakePage {
  protected readonly i = inject(I18n);
  protected readonly txt = inject(LeadText);
  protected readonly waiting = query(() => ['leads', 'waiting'], () => api.leads.list({ view: 'waiting' }), { refreshMs: 30_000 });
  private readonly tree = query(() => ['tree'], () => api.org.tree());
  protected readonly sms = computed(() => (this.tree.data()?.people ?? []).filter((p) => p.role === 'SALES_MANAGER' && p.isActive));
  protected readonly routeMsg = signal<Msg>(null);
  protected readonly csvMsg = signal<string | null>(null);
  protected readonly nearLimit = computed(
    () => (this.waiting.data() ?? []).filter((l) => l.clockDeadline && new Date(l.clockDeadline).getTime() - Date.now() < 5 * 60_000).length,
  );

  async route(leadId: string, to: string) {
    if (!to) return;
    try {
      await api.leads.assign(leadId, to);
      this.routeMsg.set({ tone: 'success', text: this.i.t('intake.sent') });
      await this.waiting.reload();
    } catch (e) {
      this.routeMsg.set({ tone: 'error', text: errorMessage(e) });
    }
  }

  async importCsv(ev: Event) {
    const input = ev.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    try {
      const rows = parseCsv(await file.text());
      const res = await api.leads.bulk(rows);
      this.csvMsg.set(this.i.t('intake.imported', { ok: res.filter((r) => r.id).length, bad: res.filter((r) => r.error).length }));
      await this.waiting.reload();
    } catch (e) {
      this.csvMsg.set(errorMessage(e));
    }
    input.value = '';
  }
}
