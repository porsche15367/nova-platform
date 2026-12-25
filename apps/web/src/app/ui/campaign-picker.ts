import { ChangeDetectionStrategy, Component, computed, inject, input, model, signal } from '@angular/core';
import type { CampaignOption } from '@nova/shared';
import { api, debounced, query } from '../core/api';
import { I18n } from '../core/i18n';
import { Select, type SelectOption } from './select';

/** The server sends at most this many names; typing narrows the rest. */
const MAX = 50;
/** Up to this many, the list itself is short enough to read, so there is no search box. */
const SHORT = 8;

/** One active campaign, newest first. A search box appears once there are more than a few. */
@Component({
  selector: 'nv-campaign-picker',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Select],
  host: { class: 'flex flex-col gap-1.5' },
  template: `
    @if (many()) {
      <input #box class="input" type="search" [placeholder]="i.t('campaigns.search')" [attr.aria-label]="i.t('campaigns.search')" [value]="q()" (input)="q.set(box.value)" (keydown.enter)="$event.preventDefault()" />
    }
    <nv-select [options]="options()" [value]="value()?.id ?? ''" (valueChange)="pick($event)" [placeholder]="i.t(optional() ? 'campaigns.none' : 'campaigns.pick')" [ariaLabel]="i.t('campaigns.campaign')" />
    @if (q().trim() && found.data()?.length === 0) {
      <span class="text-[13px] font-normal text-urgent" aria-live="polite">{{ i.t('campaigns.noActive') }}</span>
    } @else if ((found.data()?.length ?? 0) >= max) {
      <span class="text-[13px] font-normal text-ink-muted">{{ i.t('campaigns.capped', { n: max }) }}</span>
    }
  `,
})
export class CampaignPicker {
  protected readonly i = inject(I18n);
  protected readonly max = MAX;
  readonly value = model<CampaignOption | null>(null);
  /** A cold call may have come from no campaign. */
  readonly optional = input(false);
  protected readonly q = signal('');
  private readonly qd = debounced(this.q);
  protected readonly found = query(
    () => ['campaigns', 'options', this.qd().trim()],
    () => api.campaigns.options({ status: 'ACTIVE', q: this.qd().trim() || undefined }),
  );
  protected readonly many = computed(() => !!this.q() || (this.found.data()?.length ?? 0) > SHORT);
  protected readonly options = computed<SelectOption[]>(() => {
    const picked = this.value();
    const list = this.found.data() ?? [];
    const all = picked && !list.some((c) => c.id === picked.id) ? [picked, ...list] : list;
    return [...(this.optional() ? [{ value: '', label: this.i.t('campaigns.none') }] : []), ...all.map((c) => ({ value: c.id, label: c.name }))];
  });
  protected pick(id: string) {
    this.value.set((this.found.data() ?? []).find((c) => c.id === id) ?? (this.value()?.id === id ? this.value() : null));
  }
}
