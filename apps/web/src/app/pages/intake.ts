import { ChangeDetectionStrategy, Component, computed, inject, output, signal } from '@angular/core';
import { FormsModule, NgForm } from '@angular/forms';
import { LEAD_KINDS, LEAD_SOURCES, PROPERTY_TYPES, type CampaignItem, type CampaignOption, type CreateLeadInput, type DuplicateCheck, type LeadKind, type LeadSource, type PropertyType } from '@nova/shared';
import { api, debounced, errorMessage, query } from '../core/api';
import { RouterLink } from '@angular/router';
import { readLeadFile, templateCsv } from '../core/csv';
import { I18n } from '../core/i18n';
import { Session } from '../core/session';
import { CampaignDialog, campaignError, refusal } from '../ui/campaign-dialog';
import { CampaignPicker } from '../ui/campaign-picker';
import { NO_REFERRER, ReferrerField, referrerError, referrerInput, referrerProblem, type ReferrerDraft } from '../ui/referrer-field';
import { Select, type SelectOption } from '../ui/select';
import { LeadText, ResponseClock } from '../ui/lead-bits';
import { Empty, Notice, OutcomeBadge, PageHeader, PanelTitle, Stat, type Msg } from '../ui/ui';

/** The intake table shows the oldest waiting leads; the rest are one click away in All leads. */
const WAITING_TOP = 10;

function blankLead() {
  return {
    clientName: '',
    source: 'OTHER' as LeadSource,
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
  imports: [CampaignDialog, CampaignPicker, FormsModule, Notice, OutcomeBadge, ReferrerField, Select],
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
        <div class="field col-span-2">
          <div class="flex items-center justify-between gap-2">
            <span>{{ i.t('campaigns.campaign') }}@if (f.kind === 'COLD') { <span class="font-normal text-ink-muted"> ({{ i.t('campaigns.optional') }})</span> }</span>
            <button type="button" class="link min-h-9 text-[13px]" (click)="adding.set(true)">+ {{ i.t('campaigns.add') }}</button>
          </div>
          <nv-campaign-picker [optional]="f.kind === 'COLD'" [(value)]="campaign" />
        </div>
        <label class="field">{{ i.t('intake.kind') }}
          <nv-select name="kind" [options]="kindOptions" [(ngModel)]="f.kind" />
        </label>
        <div class="field">
          <span>{{ i.t('intake.leadSource') }}</span>
          @if (campaign() || f.kind === 'FRESH') {
            <!-- The campaign decides the source, so the two never disagree. -->
            <span class="input flex items-center bg-sunken text-ink-muted" [title]="i.t('campaigns.pickHint')">{{ campaign() ? i.t('sources.' + campaign()!.channel) : '—' }}</span>
          } @else {
            <nv-select [ariaLabel]="i.t('intake.leadSource')" [options]="sourceOptions" [value]="f.source" (valueChange)="f.source = $any($event)" />
          }
        </div>
        @if (isReferral()) {
          <nv-referrer-field class="col-span-2 rounded-lg bg-sunken p-4" [legend]="i.t('refer.who') + ' (' + i.t('refer.optional') + ')'" [(value)]="referrer" />
        }
        <label class="field">{{ i.t('intake.lookingFor') }}
          <nv-select name="propertyType" [options]="typeOptions" [(ngModel)]="f.propertyType" />
        </label>
        <div class="grid grid-cols-2 gap-2">
          <label class="field">{{ i.t('intake.rooms') }}<input class="input" name="rooms" type="number" min="0" max="50" [(ngModel)]="f.rooms" /></label>
          <label class="field">{{ i.t('intake.baths') }}<input class="input" name="bathrooms" type="number" min="0" max="50" [(ngModel)]="f.bathrooms" /></label>
        </div>
        <!-- Suggestions come from the inventory; anything else can still be typed. -->
        <label class="field">{{ i.t('intake.projectIf') }}<input class="input" name="project" list="nv-inv-projects" [(ngModel)]="f.project" (ngModelChange)="projectQ.set($event); fillDeveloper($event)" /></label>
        <label class="field">{{ i.t('intake.developerIf') }}<input class="input" name="developer" list="nv-inv-developers" [(ngModel)]="f.developer" (ngModelChange)="developerQ.set($event)" /></label>
        <datalist id="nv-inv-projects">
          @for (p of invProjects.data() ?? []; track p.id) {
            <option [value]="p.name">{{ p.developerName }}</option>
          }
        </datalist>
        <datalist id="nv-inv-developers">
          @for (d of invDevelopers(); track d) {
            <option [value]="d"></option>
          }
        </datalist>
        <label class="field">{{ i.t('intake.budgetFrom') }}<input class="input" name="budgetMin" inputmode="numeric" dir="ltr" [(ngModel)]="f.budgetMin" /></label>
        <label class="field">{{ i.t('intake.budgetTo') }}<input class="input" name="budgetMax" inputmode="numeric" dir="ltr" [(ngModel)]="f.budgetMax" /></label>
      </div>
      <label class="field">{{ i.t('intake.noteSales') }}<textarea class="input" name="note" maxlength="2000" [(ngModel)]="f.note"></textarea></label>
      @if (msg(); as m) {
        <nv-notice [tone]="m.tone">{{ m.text }}</nv-notice>
      }
      <div><button type="submit" class="btn btn-primary" [disabled]="busy()">{{ i.t('intake.submit') }}</button></div>
    </form>
    @if (adding()) {
      <nv-campaign-dialog (saved)="campaignAdded($event)" (closed)="adding.set(false)" />
    }
  `,
})
export class AddLead {
  protected readonly i = inject(I18n);
  readonly added = output<void>();
  protected readonly sourceOptions: SelectOption[] = LEAD_SOURCES.map((s) => ({ value: s, label: this.i.t('sources.' + s) }));
  protected readonly kindOptions: SelectOption[] = LEAD_KINDS.map((k) => ({
    value: k,
    label: k === 'FRESH' ? this.i.t('leads.fresh') : this.i.t('leads.cold'),
  }));
  protected readonly typeOptions: SelectOption[] = [
    { value: '', label: '—' },
    ...PROPERTY_TYPES.map((p) => ({ value: p, label: this.i.t('types.' + p) })),
  ];
  /** Stays picked after a lead is added: Operations usually works through one campaign's leads in a row. */
  protected readonly campaign = signal<CampaignOption | null>(null);
  /** Asked only when the client was referred. */
  protected readonly referrer = signal<ReferrerDraft>(NO_REFERRER);
  protected isReferral = () => (this.campaign()?.channel ?? (this.f.kind === 'COLD' ? this.f.source : null)) === 'REFERRAL';
  protected readonly adding = signal(false);
  protected campaignAdded(c: CampaignItem) {
    this.campaign.set({ id: c.id, name: c.name, channel: c.channel, status: c.status });
    this.adding.set(false);
  }
  protected phone = '';
  protected f = blankLead();
  // Suggestions search the server as you type: the 20 closest names, never the whole inventory.
  protected readonly projectQ = signal('');
  protected readonly developerQ = signal('');
  private readonly projectQd = debounced(this.projectQ);
  private readonly developerQd = debounced(this.developerQ);
  protected readonly invProjects = query(
    () => ['inv-projects', 'pick', this.projectQd()],
    async () => (await api.inventory.projects({ q: this.projectQd() || undefined, limit: 20 })).items,
  );
  private readonly invDevs = query(
    () => ['inv-devs', 'pick', this.developerQd()],
    async () => (await api.inventory.developers({ q: this.developerQd() || undefined, limit: 20 })).items,
  );
  protected readonly invDevelopers = computed(() => (this.invDevs.data() ?? []).map((d) => d.name));

  /** Picking a known project fills in its developer, if that is still empty. */
  protected fillDeveloper(project: string) {
    const hit = (this.invProjects.data() ?? []).find((p) => p.name === project);
    if (hit && !this.f.developer) this.f.developer = hit.developerName;
  }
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
    const campaign = this.campaign();
    if (!campaign && this.f.kind === 'FRESH') {
      this.msg.set({ tone: 'error', text: this.i.t('campaigns.err.CAMPAIGN_REQUIRED') });
      return;
    }
    const problem = this.isReferral() ? referrerProblem(this.i, this.referrer()) : null;
    if (problem) {
      this.msg.set({ tone: 'error', text: problem });
      return;
    }
    const num = (v: string | number | null) => (v === null || v === '' ? null : Number(String(v).replace(/[^\d]/g, '')));
    const f = this.f;
    this.busy.set(true);
    try {
      await api.leads.create({
        phone: this.phone,
        clientName: this.check()?.client?.name ?? f.clientName,
        kind: f.kind,
        campaignId: campaign?.id ?? null,
        source: campaign ? undefined : f.source,
        propertyType: f.propertyType || null,
        rooms: num(f.rooms),
        bathrooms: num(f.bathrooms),
        project: f.project || null,
        developer: f.developer || null,
        budgetMin: num(f.budgetMin),
        budgetMax: num(f.budgetMax),
        note: f.note || null,
        referrer: this.isReferral() ? referrerInput(this.referrer()) : null,
        sendToSalesmanId: this.sendTo(),
      });
      this.msg.set({ tone: 'success', text: this.sendTo() ? this.i.t('intake.sent') : this.i.t('intake.added') });
      this.f = blankLead();
      this.referrer.set(NO_REFERRER);
      this.phone = '';
      form.resetForm({ ...this.f, phone: '' });
      this.check.set(null);
      this.sendTo.set(null);
      this.added.emit();
    } catch (e) {
      this.msg.set({ tone: 'error', text: refusal(e)?.startsWith('REFERRER') ? referrerError(this.i, e) : campaignError(this.i, e) });
    } finally {
      this.busy.set(false);
    }
  }
}

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, RouterLink, AddLead, Empty, Notice, PageHeader, PanelTitle, ResponseClock, Select, Stat],
  host: { class: 'contents' },
  template: `
    <nv-page-header [title]="i.t('intake.title')" [subtitle]="i.t('intake.subtitle')">
      @if (canAdd()) {
      <div class="flex flex-col items-end gap-1">
        <div class="flex items-center gap-3">
          <a class="link text-[13px]" [href]="templateHref()" download="nova-leads-template.csv">{{ i.t('intake.template') }}</a>
          <label class="btn btn-secondary" [title]="i.t('intake.importHint')">
            {{ i.t('intake.importCsv') }}
            <input type="file" accept=".csv,text/csv,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" class="sr-only" (change)="importCsv($event)" />
          </label>
        </div>
        @if (csvMsg()) {
          <span class="text-[13px] text-ink-muted" role="status">{{ csvMsg() }}</span>
        }
        @for (e of importErrors(); track $index) {
          <span class="text-[13px] text-urgent">{{ e }}</span>
        }
      </div>
      }
    </nv-page-header>
    <section class="grid grid-cols-3 gap-4 max-lg:grid-cols-1">
      <nv-stat [label]="i.t('intake.waiting')" [value]="waitingCount.data()?.total ?? '—'" [tone]="nearLimit() ? 'clock' : undefined" [hint]="nearLimit() ? nearLimit() + ' ≤ 5 ' + i.t('common.min') : null" />
    </section>
    <div class="flex flex-wrap items-start gap-6">
      @if (canAdd()) {
        <nv-add-lead (added)="waiting.reload()" />
      }
      <section class="panel min-w-0 flex-[1.3_1_520px] overflow-hidden">
        <nv-panel-title>
          {{ i.t('intake.waiting') }}
          @if ((waitingCount.data()?.total ?? 0) > WAITING_TOP) {
            <a aside routerLink="/all-leads" [queryParams]="{ stage: 'OPERATIONS' }" class="text-[13px] font-medium text-action">{{ i.t('paging.seeAll') }} ({{ waitingCount.data()!.total }})</a>
          }
        </nv-panel-title>
        @if (routeMsg(); as m) {
          <div class="px-5 pt-3"><nv-notice [tone]="m.tone">{{ m.text }}</nv-notice></div>
        }
        @if (!waiting.data()) {
          <nv-empty>{{ i.t('common.loading') }}</nv-empty>
        } @else if (!waiting.data()!.length) {
          <nv-empty>{{ i.t('common.noData') }}</nv-empty>
        } @else {
          <div class="overflow-x-auto">
            <table class="table-std [&_td]:px-2 [&_th]:px-2 [&_:is(td,th):first-child]:ps-5">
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
                      <form class="flex gap-2" (submit)="$event.preventDefault(); pick.selected && route(l.id, pick.selected)">
                        <nv-select #pick class="w-36" [ariaLabel]="i.t('intake.sendTo')" [placeholder]="i.t('intake.sendTo')" [options]="smOptions()" />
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
  protected readonly WAITING_TOP = WAITING_TOP;
  protected readonly i = inject(I18n);
  protected readonly txt = inject(LeadText);
  /** Adding and importing leads is Operations' job; managers only watch the queue. */
  private readonly session = inject(Session);
  protected readonly canAdd = computed(() => this.session.has('OPERATIONS'));
  /** The oldest 10 waiting leads; "See all" opens the rest in All leads. The header counts all of them. */
  protected readonly waiting = query(() => ['leads', 'waiting'], async () => (await api.leads.list({ view: 'waiting', limit: WAITING_TOP })).items, {
    refreshMs: 30_000,
  });
  protected readonly waitingCount = query(() => ['leads', 'waiting-count'], () => api.leads.waitingCount(), { refreshMs: 30_000 });
  private readonly tree = query(() => ['tree'], () => api.org.tree());
  protected readonly sms = computed(() => (this.tree.data()?.people ?? []).filter((p) => p.role === 'SALES_MANAGER' && p.isActive));
  protected readonly smOptions = computed<SelectOption[]>(() => this.sms().map((p) => ({ value: p.userId, label: p.name })));
  protected readonly routeMsg = signal<Msg>(null);
  protected readonly csvMsg = signal<string | null>(null);
  protected readonly nearLimit = computed(() => this.waitingCount.data()?.nearLimit ?? 0);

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

  /** The example row names a campaign that exists, so the template imports as it is. */
  private readonly newest = query(() => (this.canAdd() ? ['campaigns', 'newest'] : null), () => api.campaigns.options({ status: 'ACTIVE' }));
  protected readonly templateHref = computed(() => 'data:text/csv;charset=utf-8,' + encodeURIComponent(templateCsv(this.newest.data()?.[0]?.name)));

  private rowError(r: { error?: string; code?: string }, row: CreateLeadInput) {
    const known = r.code && (this.i.raw<string>(`campaigns.err.row.${r.code}`) ?? this.i.raw<string>(`refer.err.${r.code}`));
    return known ? known.replace('{name}', row.campaign ?? '') : (r.error ?? '');
  }

  protected readonly importErrors = signal<string[]>([]);

  async importCsv(ev: Event) {
    const input = ev.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    try {
      const rows = await readLeadFile(file);
      if (!rows.length) {
        this.csvMsg.set(this.i.t('intake.importEmpty'));
        input.value = '';
        return;
      }
      // Rows the browser couldn't read are reported without sending; the rest go to the server, which checks each one.
      const good = rows.filter((r): r is { row: number; data: CreateLeadInput } => !('problem' in r.data));
      const res = good.length ? await api.leads.bulk(good.map((r) => r.data)) : [];
      const errors = [
        ...rows.flatMap((r) => ('problem' in r.data ? [{ n: r.row, error: this.i.t('intake.bad.' + r.data.problem, { value: r.data.value }) }] : [])),
        ...res.flatMap((r, k) => (r.error ? [{ n: good[k].row, error: this.rowError(r, good[k].data) }] : [])),
      ].sort((x, y) => x.n - y.n);
      this.csvMsg.set(this.i.t('intake.imported', { ok: res.filter((r) => r.id).length, bad: errors.length }));
      // Row numbers as the person sees them in Excel: the header is row 1.
      this.importErrors.set(errors.slice(0, 8).map((e) => this.i.t('intake.importRow', e)));
      await this.waiting.reload();
    } catch (e) {
      this.csvMsg.set(errorMessage(e));
    }
    input.value = '';
  }
}
