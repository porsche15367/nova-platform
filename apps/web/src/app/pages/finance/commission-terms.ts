import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { fmtPercent, parsePercent, type TermPart, type TermsItem } from '@nova/shared';
import { api, query, QueryRegistry } from '../../core/api';
import { Confirm } from '../../ui/confirm';
import { Flash } from '../../ui/flash';
import { Icon } from '../../ui/icons';
import { Select, type SelectOption } from '../../ui/select';
import { Empty, Notice } from '../../ui/ui';
import { Books } from './books';
import { CommissionRows, partRow, readParts, shareRow, type PartRow } from './commission-rows';
import { COMMISSION_KEYS, partWhen } from './commissions';

/** What each developer agreed to pay Nova, for all their projects or for one. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, CommissionRows, Empty, Icon, Notice, Select],
  host: { class: 'contents' },
  template: `
    <div class="flex flex-wrap items-center gap-3">
      <a routerLink="/accounting/commissions" class="grid h-11 w-11 place-items-center rounded-lg text-ink hover:bg-sunken" [attr.aria-label]="i.t('common.back')"><nv-icon name="arrow-left" /></a>
      <h2 class="m-0 text-xl font-semibold">{{ i.t('fin.com.agreements') }}</h2>
      @if (b.canWrite() && !open()) {
        <button type="button" class="btn btn-primary ms-auto" (click)="start(null)">{{ i.t('fin.com.addTerms') }}</button>
      }
    </div>
    <p class="m-0 text-ink-muted">{{ i.t('fin.com.termsHint') }}</p>
    @if (open()) {
      <form class="panel flex flex-col gap-4 p-5" (submit)="$event.preventDefault(); save()">
        <h3 class="m-0 text-base font-semibold">{{ i.t(editing() ? 'fin.com.editTerms' : 'fin.com.addTerms') }}</h3>
        @if (editing(); as t) {
          <p class="m-0 font-medium"><bdi>{{ t.developer.name }}</bdi> · <bdi>{{ t.project?.name ?? i.t('fin.com.allProjects') }}</bdi></p>
        } @else {
          <div class="flex flex-wrap gap-3">
            <label class="field flex-[1_1_220px]">{{ i.t('fin.com.developer') }}<nv-select [placeholder]="i.t('admin.choose')" [options]="developers()" [value]="developer()" (valueChange)="developer.set($event); project.set('')" /></label>
            <label class="field flex-[1_1_220px]">{{ i.t('fin.com.project') }}<nv-select [disabled]="!developer()" [options]="projects()" [value]="project()" (valueChange)="project.set($event)" />
              <span class="text-[13px] font-normal text-ink-muted">{{ i.t('fin.com.ownHint') }}</span></label>
          </div>
        }
        <label class="field w-64 max-w-full">{{ i.t('fin.com.rate') }}<input class="input" dir="ltr" inputmode="decimal" [value]="rate()" (input)="rate.set(val($event))" /></label>
        <nv-commission-rows kind="share" [(rows)]="rows" />
        @if (error()) {
          <nv-notice tone="error">{{ error() }}</nv-notice>
        }
        <div class="flex gap-2">
          <button type="submit" class="btn btn-primary" [disabled]="busy()">{{ i.t('common.save') }}</button>
          <button type="button" class="btn btn-ghost" (click)="open.set(false)">{{ i.t('common.cancel') }}</button>
        </div>
      </form>
    } @else if (error()) {
      <nv-notice tone="error">{{ error() }}</nv-notice>
    }
    <section class="panel min-w-0 overflow-hidden">
      @if (list.error() && !list.data()) {
        <nv-notice tone="error" class="m-4">{{ b.error(list.error()) }}</nv-notice>
      } @else if (!list.data()) {
        <nv-empty>{{ i.t('common.loading') }}</nv-empty>
      } @else {
        <ul class="m-0 list-none p-0">
          @for (t of list.data(); track t.id) {
            <li class="flex flex-col gap-2 border-b border-line px-5 py-3 last:border-b-0">
              <div class="flex flex-wrap items-start gap-x-6 gap-y-1">
                <span class="min-w-0 flex-[1_1_240px]">
                  <span class="block font-semibold"><bdi>{{ t.developer.name }}</bdi></span>
                  <span class="block text-[13px] text-ink-muted"><bdi>{{ t.project?.name ?? i.t('fin.com.allProjects') }}</bdi></span>
                  @for (p of t.parts; track $index) {
                    <span class="block text-[13px]">{{ words(p) }}</span>
                  }
                  <span class="block text-[13px] text-ink-muted">{{ i.t('fin.com.by', { name: t.updatedByName, at: i.dt(t.updatedAt) }) }}</span>
                </span>
                <span class="tabular text-lg font-semibold"><bdi dir="ltr">{{ pct(t.rate) }}%</bdi></span>
              </div>
              @if (b.canWrite()) {
                <div class="flex flex-wrap gap-2">
                  <button type="button" class="btn btn-sm btn-secondary" [disabled]="busy()" (click)="start(t)">{{ i.t('common.edit') }}</button>
                  <button type="button" class="btn btn-sm btn-ghost" [disabled]="busy()" (click)="remove(t)">{{ i.t('fin.com.removeTerms') }}</button>
                </div>
              }
            </li>
          } @empty {
            <li><nv-empty>{{ i.t('fin.com.noTerms') }}</nv-empty></li>
          }
        </ul>
      }
    </section>
  `,
})
export class CommissionTermsPage {
  protected readonly b = inject(Books);
  protected readonly i = this.b.i;
  private readonly confirm = inject(Confirm);
  private readonly flash = inject(Flash);
  private readonly registry = inject(QueryRegistry);
  protected readonly pct = fmtPercent;
  protected readonly list = query(() => ['fin-com-terms'], () => api.finance.commissionTerms());
  protected readonly open = signal(false);
  protected readonly editing = signal<TermsItem | null>(null);
  protected readonly developer = signal('');
  /** Empty means all their projects. */
  protected readonly project = signal('');
  protected readonly rate = signal('');
  protected readonly rows = signal<PartRow[]>([]);
  protected readonly busy = signal(false);
  protected readonly error = signal('');
  protected val = (e: Event) => (e.target as HTMLInputElement).value;

  private readonly devs = query(() => (this.open() && !this.editing() ? ['developers', 'all'] : null), () => api.inventory.developers({ limit: 100 }));
  private readonly projs = query(() => (this.developer() ? ['projects', 'of', this.developer()] : null), (k) => api.inventory.projects({ developerId: String(k[2]), limit: 100 }));
  protected readonly developers = computed<SelectOption[]>(() => (this.devs.data()?.items ?? []).map((d) => ({ value: d.id, label: d.name })));
  protected readonly projects = computed<SelectOption[]>(() => [{ value: '', label: this.i.t('fin.com.allProjects') }, ...(this.projs.data()?.items ?? []).map((p) => ({ value: p.id, label: p.name }))]);

  protected words(p: TermPart) {
    const when = partWhen(this.b, p.clientPercent);
    return `${this.i.t('fin.com.ofShare', { s: fmtPercent(p.share), when: this.i.locale === 'ar' ? when : when[0].toLowerCase() + when.slice(1) })}${this.i.locale === 'ar' ? '،' : ','} ${this.i.t('fin.com.inDays', { n: p.days })}`;
  }

  protected start(t: TermsItem | null) {
    this.error.set('');
    this.editing.set(t);
    this.developer.set('');
    this.project.set('');
    this.rate.set(t ? fmtPercent(t.rate) : '');
    this.rows.set(t ? t.parts.map(shareRow) : [partRow({ value: '100' })]);
    this.open.set(true);
    window.scrollTo({ top: 0 });
  }

  private async run(work: () => Promise<TermsItem[]>, done?: string) {
    this.busy.set(true);
    this.error.set('');
    try {
      this.list.set(await work());
      this.open.set(false);
      this.registry.invalidate(...COMMISSION_KEYS);
      this.flash.show(this.i.t(done ?? 'fin.deleted'));
    } catch (e) {
      this.error.set(this.b.error(e));
    } finally {
      this.busy.set(false);
    }
  }

  protected save() {
    const t = this.editing();
    const developerId = t?.developer.id ?? this.developer();
    if (!developerId) return this.error.set(this.i.t('fin.com.need.developer'));
    // Saving over an agreement that is already here would change it without showing it.
    const same = !t && this.list.data()?.find((x) => x.developer.id === developerId && (x.project?.id ?? '') === this.project());
    if (same) return this.start(same);
    const rate = parsePercent(this.rate());
    if (!rate) return this.error.set(this.i.t('fin.com.need.rate'));
    const parts = readParts(this.b, this.rows(), 'share');
    if (typeof parts === 'string') return this.error.set(parts);
    const projectId = t ? (t.project?.id ?? null) : this.project() || null;
    void this.run(() => api.finance.setCommissionTerms({ developerId, projectId, rate, parts: parts.map((p) => ({ clientPercent: p.clientPercent, share: p.value, days: p.days })) }), 'fin.com.termsSaved');
  }
  protected async remove(t: TermsItem) {
    const name = t.project ? `${t.developer.name}, ${t.project.name}` : t.developer.name;
    const ok = await this.confirm.ask({ title: this.i.t('fin.com.removeTitle', { name }), body: this.i.t('fin.com.removeBody'), confirm: this.i.t('fin.com.removeTerms'), cancel: this.i.t('common.cancel'), danger: true });
    if (ok) await this.run(() => api.finance.removeCommissionTerms(t.id));
  }
}
