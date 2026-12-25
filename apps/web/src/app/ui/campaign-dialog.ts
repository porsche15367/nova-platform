import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { CdkTrapFocus } from '@angular/cdk/a11y';
import { FormsModule } from '@angular/forms';
import { LEAD_SOURCES, westernDigits, type CampaignInput, type CampaignItem, type LeadSource } from '@nova/shared';
import { api, ApiError, errorMessage, query, QueryRegistry } from '../core/api';
import { fmtNumber, I18n } from '../core/i18n';
import { Icon } from './icons';
import { localDay } from './plan-bits';
import { Select, type SelectOption } from './select';
import { Notice } from './ui';

/** The code the server refused with, when it gave one. */
export const refusal = (e: unknown): string | undefined => (e instanceof ApiError ? (e.body as { code?: string } | null)?.code : undefined);

/** A campaign refusal in the reader's language when the server gave a code we know. */
export function campaignError(i: I18n, e: unknown): string {
  const code = refusal(e);
  return (code && i.raw<string>(`campaigns.err.${code}`)) || errorMessage(e);
}

/** Add or edit a campaign, over whatever page it was opened from, so a half-filled lead form isn't lost. */
@Component({
  selector: 'nv-campaign-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CdkTrapFocus, FormsModule, Icon, Notice, Select],
  template: `
    <div class="nv-dialog-backdrop fixed inset-0 z-50" aria-hidden="true" (click)="closed.emit()"></div>
    <div class="pointer-events-none fixed inset-0 z-50 grid grid-cols-1 place-items-center p-4">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="campaign-title"
        cdkTrapFocus
        [cdkTrapFocusAutoCapture]="true"
        (keydown.escape)="$event.stopPropagation(); closed.emit()"
        class="nv-dialog pointer-events-auto max-h-[92dvh] w-[560px] max-w-full overflow-y-auto rounded-[16px] bg-surface p-6 shadow-xl max-sm:p-4"
      >
        <div class="mb-4 flex items-center gap-3">
          <h2 id="campaign-title" class="m-0 flex-1 text-lg leading-7 font-semibold">{{ i.t(item() ? 'campaigns.edit' : 'campaigns.add') }}</h2>
          <button type="button" class="-me-2 grid h-11 w-11 cursor-pointer place-items-center rounded-lg border-0 bg-transparent text-ink hover:bg-sunken" [attr.aria-label]="i.t('common.close')" (click)="closed.emit()"><nv-icon name="x" /></button>
        </div>
        <form class="flex flex-col gap-4" (submit)="$event.preventDefault(); $event.stopPropagation(); save()">
          <label class="field">{{ i.t('campaigns.name') }}<input class="input" name="name" maxlength="120" cdkFocusInitial [placeholder]="i.t('campaigns.namePlaceholder')" [(ngModel)]="name" /></label>
          <div class="grid grid-cols-2 gap-4 max-sm:grid-cols-1">
            <label class="field">{{ i.t('campaigns.channel') }}<nv-select name="channel" [options]="channels" [(ngModel)]="channel" /></label>
            <div class="field">
              <span>{{ i.t('campaigns.project') }} <span class="font-normal text-ink-muted">({{ i.t('campaigns.optional') }})</span></span>
              <nv-select name="project" [ariaLabel]="i.t('campaigns.project')" [options]="projectOptions()" [(ngModel)]="projectId" />
            </div>
            <label class="field">{{ i.t('campaigns.starts') }}<input class="input" name="starts" type="date" [(ngModel)]="starts" /></label>
            <label class="field"><span>{{ i.t('campaigns.ends') }} <span class="font-normal text-ink-muted">({{ i.t('campaigns.optional') }})</span></span><input class="input" name="ends" type="date" [min]="starts()" [(ngModel)]="ends" /></label>
          </div>
          <label class="field"><span>{{ i.t('campaigns.budget') }} <span class="font-normal text-ink-muted">({{ i.t('campaigns.optional') }})</span></span><input class="input tabular" name="budget" inputmode="numeric" dir="ltr" [(ngModel)]="budget" (blur)="tidyBudget()" /></label>
          <label class="field"><span>{{ i.t('campaigns.notes') }} <span class="font-normal text-ink-muted">({{ i.t('campaigns.optional') }})</span></span><textarea class="input" name="notes" maxlength="1000" [(ngModel)]="notes"></textarea></label>
          @if (item()?.leads && channel() !== item()!.channel) {
            <nv-notice tone="warn">{{ i.t('campaigns.channelNote') }}</nv-notice>
          }
          @if (error()) {
            <nv-notice tone="error">{{ error() }}</nv-notice>
          }
          <div class="flex justify-end gap-2">
            <button type="button" class="btn btn-secondary" (click)="closed.emit()">{{ i.t('common.cancel') }}</button>
            <button type="submit" class="btn btn-primary" [disabled]="busy()">{{ i.t('common.save') }}</button>
          </div>
        </form>
      </section>
    </div>
  `,
})
export class CampaignDialog {
  protected readonly i = inject(I18n);
  private readonly registry = inject(QueryRegistry);
  readonly item = input<CampaignItem | null>(null);
  readonly saved = output<CampaignItem>();
  readonly closed = output<void>();
  protected readonly channels: SelectOption[] = LEAD_SOURCES.map((s) => ({ value: s, label: this.i.t('sources.' + s) }));
  private readonly projects = query(() => ['inv-projects', 'campaign'], async () => (await api.inventory.projects({ limit: 100 })).items);
  protected readonly projectOptions = computed<SelectOption[]>(() => {
    const own = this.item()?.project;
    const list = (this.projects.data() ?? []).map((p) => ({ value: p.id, label: p.name }));
    return [
      { value: '', label: this.i.t('campaigns.noProject') },
      ...(own && !list.some((p) => p.value === own.id) ? [{ value: own.id, label: own.name }] : []),
      ...list,
    ];
  });
  protected readonly name = signal('');
  protected readonly channel = signal<LeadSource>('FACEBOOK');
  protected readonly projectId = signal('');
  protected readonly starts = signal(localDay());
  protected readonly ends = signal('');
  protected readonly budget = signal('');
  protected readonly notes = signal('');
  protected readonly busy = signal(false);
  protected readonly error = signal('');

  ngOnInit() {
    const c = this.item();
    if (!c) return;
    this.name.set(c.name);
    this.channel.set(c.channel);
    this.projectId.set(c.project?.id ?? '');
    this.starts.set(c.startsOn);
    this.ends.set(c.endsOn ?? '');
    this.budget.set(c.budget ? fmtNumber(c.budget) : '');
    this.notes.set(c.notes ?? '');
  }

  private amount() {
    return Number(westernDigits(this.budget()).replace(/\D/g, '')) || null;
  }
  protected tidyBudget() {
    const n = this.amount();
    this.budget.set(n ? fmtNumber(n) : '');
  }

  protected async save() {
    const stop = (key: string) => this.error.set(this.i.t(`campaigns.err.${key}`));
    if (this.name().trim().length < 2) return stop('name');
    if (!this.starts()) return stop('starts');
    if (this.ends() && this.ends() < this.starts()) return stop('dates');
    const body: CampaignInput = {
      name: this.name().trim(),
      channel: this.channel(),
      projectId: this.projectId() || null,
      startsOn: this.starts(),
      endsOn: this.ends() || null,
      budget: this.amount(),
      notes: this.notes().trim() || null,
    };
    this.busy.set(true);
    this.error.set('');
    try {
      const item = this.item();
      const c = await (item ? api.campaigns.update(item.id, body) : api.campaigns.create(body));
      this.registry.invalidate('campaigns');
      this.saved.emit(c);
    } catch (e) {
      this.error.set(campaignError(this.i, e));
    } finally {
      this.busy.set(false);
    }
  }
}
