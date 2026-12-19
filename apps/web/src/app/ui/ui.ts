import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import type { LeadStatus } from '@nova/shared';
import { I18n } from '../core/i18n';

@Component({
  selector: 'nv-page-header',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-wrap items-center gap-4' },
  template: `
    <div class="min-w-0 flex-[1_1_280px]">
      <h1 class="m-0 text-2xl leading-8 font-semibold">{{ title() }}</h1>
      @if (subtitle()) {
        <p class="m-0 text-ink-muted">{{ subtitle() }}</p>
      }
    </div>
    <ng-content />
  `,
})
export class PageHeader {
  readonly title = input.required<string>();
  readonly subtitle = input<string>();
}

@Component({
  selector: 'nv-panel-title',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex items-center gap-3 border-b border-line px-5 py-3' },
  template: `
    <h2 class="m-0 flex-1 text-lg leading-7 font-semibold"><ng-content /></h2>
    <ng-content select="[aside]" />
  `,
})
export class PanelTitle {}

@Component({
  selector: 'nv-stat',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block rounded-[14px] border border-line bg-surface px-5 py-4' },
  template: `
    <div class="text-[13px] font-medium text-ink-muted">{{ label() }}</div>
    <div class="tabular text-[28px] leading-9 font-medium">
      {{ value() }}
      @if (of() !== undefined) {
        <span class="ms-1 text-base text-ink-muted">/ {{ of() }}</span>
      }
    </div>
    @if (progress() !== undefined) {
      <div class="mt-2 h-1.5 rounded bg-sunken" aria-hidden="true">
        <div class="h-1.5 rounded" [class]="bar()" [style.width.%]="width()"></div>
      </div>
    }
    @if (hint()) {
      <div class="mt-1 text-[13px]" [class]="hintColor()">{{ hint() }}</div>
    }
  `,
})
export class Stat {
  readonly label = input.required<string>();
  readonly value = input.required<string | number>();
  readonly of = input<string | number>();
  readonly hint = input<string | null>();
  readonly progress = input<number>();
  readonly tone = input<'positive' | 'clock' | 'urgent' | undefined>();
  protected readonly width = computed(() => Math.min(100, Math.round((this.progress() ?? 0) * 100)));
  protected readonly bar = computed(() => {
    const t = this.tone();
    return t === 'positive' ? 'bg-positive' : t === 'urgent' ? 'bg-urgent' : t === 'clock' ? 'bg-clock' : 'bg-action';
  });
  protected readonly hintColor = computed(() => {
    const t = this.tone();
    return t === 'positive' ? 'text-positive font-semibold' : t === 'clock' ? 'text-clock-ink' : t === 'urgent' ? 'text-urgent' : 'text-ink-muted';
  });
}

const BADGE: Record<LeadStatus, string> = {
  NEW: 'bg-sunken text-ink',
  CALL_BACK: 'bg-clock-soft text-clock-ink',
  INTERESTED: 'bg-positive-soft text-positive',
  MEETING: 'bg-action-soft text-action',
  NOT_INTERESTED: 'bg-sunken text-ink-muted',
  NOT_REACHABLE: 'bg-reach-soft text-reach',
  RESERVATION: 'bg-eoi-soft text-eoi',
  DONE_DEAL: 'bg-positive text-action-ink',
};

@Component({
  selector: 'nv-outcome',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<span class="inline-block rounded-[4px] px-2 py-0.5 text-xs leading-[18px] font-semibold whitespace-nowrap" [class]="cls()">{{ i.t('actions.' + status()) }}</span>`,
})
export class OutcomeBadge {
  protected readonly i = inject(I18n);
  readonly status = input.required<LeadStatus>();
  protected readonly cls = computed(() => BADGE[this.status()]);
}

export type Tone = 'info' | 'error' | 'success' | 'warn';
const NOTICE: Record<Tone, string> = {
  info: 'bg-action-soft text-action',
  error: 'bg-urgent-soft text-urgent',
  success: 'bg-positive-soft text-positive',
  warn: 'bg-clock-soft text-clock-ink',
};

@Component({
  selector: 'nv-notice',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block rounded-lg px-4 py-2.5 text-[13px]', 'animate.enter': 'nv-enter', '[class]': 'cls()', '[attr.role]': "tone() === 'error' ? 'alert' : 'status'" },
  template: `<ng-content />`,
})
export class Notice {
  readonly tone = input<Tone>('info');
  protected readonly cls = computed(() => NOTICE[this.tone()]);
}

@Component({
  selector: 'nv-empty',
  host: { class: 'block px-5 py-10 text-center text-ink-muted' },
  template: `<ng-content />`,
})
export class Empty {}

@Component({
  selector: 'nv-progress',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex items-center gap-2' },
  template: `
    <span class="tabular w-14 shrink-0">{{ value() }}<span class="text-ink-muted">/{{ target() }}</span></span>
    <span class="h-1.5 w-20 rounded bg-sunken" aria-hidden="true">
      <span class="block h-1.5 rounded" [class]="p() >= 1 ? 'bg-positive' : 'bg-action'" [style.width.%]="p() * 100"></span>
    </span>
  `,
})
export class Progress {
  readonly value = input.required<number>();
  readonly target = input.required<number>();
  protected readonly p = computed(() => (this.target() ? Math.min(1, this.value() / this.target()) : 0));
}

/** A message slot for forms: { tone, text } or null. */
export type Msg = { tone: Tone; text: string } | null;
