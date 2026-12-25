import { ChangeDetectionStrategy, Component, computed, inject, input, model, signal } from '@angular/core';
import { REFERRER_KINDS, type PersonRef, type Referrer, type ReferrerInput, type ReferrerKind } from '@nova/shared';
import { api, debounced, errorMessage, query } from '../core/api';
import { I18n } from '../core/i18n';
import { refusal } from './campaign-dialog';
import { Choice } from './choice';
import { Select, type SelectOption } from './select';

/** What has been filled in so far. No kind means nobody is recorded. */
export interface ReferrerDraft {
  kind: ReferrerKind | '';
  phone: string;
  name: string;
  employee: PersonRef | null;
}
export const NO_REFERRER: ReferrerDraft = { kind: '', phone: '', name: '', employee: null };

export const referrerDraft = (r: Referrer | null | undefined): ReferrerDraft =>
  !r ? NO_REFERRER : { kind: r.kind, phone: r.phone ?? '', name: r.kind === 'OTHER' ? r.name : '', employee: r.kind === 'EMPLOYEE' ? { id: r.id!, name: r.name } : null };

/** The words for what is missing, or null when it can be sent. */
export function referrerProblem(i: I18n, d: ReferrerDraft): string | null {
  if (d.kind === 'CLIENT' && d.phone.replace(/\D/g, '').length < 8) return i.t('refer.err.phone');
  if (d.kind === 'EMPLOYEE' && !d.employee) return i.t('refer.err.employee');
  if (d.kind === 'OTHER' && d.name.trim().length < 2) return i.t('refer.err.name');
  return null;
}

export function referrerInput(d: ReferrerDraft): ReferrerInput | null {
  if (d.kind === 'CLIENT') return { kind: 'CLIENT', phone: d.phone.trim() };
  if (d.kind === 'EMPLOYEE') return { kind: 'EMPLOYEE', userId: d.employee!.id };
  if (d.kind === 'OTHER') return { kind: 'OTHER', name: d.name.trim() };
  return null;
}

export function referrerError(i: I18n, e: unknown): string {
  const code = refusal(e);
  return (code && i.raw<string>(`refer.err.${code}`)) || errorMessage(e);
}

/** Who referred a client: one of our clients by phone, an employee from the list, or anyone else by name. */
@Component({
  selector: 'nv-referrer-field',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Choice, Select],
  host: { class: 'flex flex-col gap-3' },
  template: `
    @let d = value();
    <nv-choice [legend]="legend()" [options]="kinds" [value]="d.kind" (valueChange)="set({ kind: $any($event) })" />
    @if (d.kind === 'CLIENT') {
      <label class="field">{{ i.t('refer.phone') }}<input #phone class="input" dir="ltr" inputmode="tel" maxlength="30" [value]="d.phone" (input)="set({ phone: phone.value })" /></label>
      @if (found(); as f) {
        <p class="m-0 -mt-1 text-[13px]" [class]="f.name ? 'text-ink-muted' : 'text-urgent'" aria-live="polite">{{ f.name ? i.t('refer.found', { name: f.name }) : i.t('refer.notFound') }}</p>
      }
    } @else if (d.kind === 'EMPLOYEE') {
      <div class="field">
        <span>{{ i.t('refer.employee') }}</span>
        <input #box class="input" type="search" [placeholder]="i.t('refer.searchStaff')" [attr.aria-label]="i.t('refer.searchStaff')" [value]="staffQ()" (input)="staffQ.set(box.value)" (keydown.enter)="$event.preventDefault()" />
        <nv-select [options]="staffOptions()" [value]="d.employee?.id ?? ''" (valueChange)="pick($event)" [placeholder]="i.t('refer.pick')" [ariaLabel]="i.t('refer.employee')" />
        @if (staffQ().trim() && staff.data()?.length === 0) {
          <span class="text-[13px] font-normal text-urgent" aria-live="polite">{{ i.t('refer.noStaff') }}</span>
        }
      </div>
    } @else if (d.kind === 'OTHER') {
      <label class="field">{{ i.t('refer.name') }}<input #name class="input" maxlength="120" [value]="d.name" (input)="set({ name: name.value })" /></label>
    }
  `,
})
export class ReferrerField {
  protected readonly i = inject(I18n);
  readonly value = model<ReferrerDraft>(NO_REFERRER);
  readonly legend = input('');
  protected readonly kinds: SelectOption[] = [{ value: '', label: this.i.t('refer.none') }, ...REFERRER_KINDS.map((k) => ({ value: k, label: this.i.t('refer.kinds.' + k) }))];
  protected set(patch: Partial<ReferrerDraft>) {
    this.value.set({ ...this.value(), ...patch });
  }

  private readonly digits = computed(() => (this.value().kind === 'CLIENT' ? this.value().phone.replace(/\D/g, '') : ''));
  private readonly phoneQ = debounced(this.digits);
  private readonly check = query(
    () => (this.phoneQ().length >= 8 ? ['check-phone', this.phoneQ()] : null),
    async ([, phone]) => ({ phone: String(phone), name: (await api.leads.checkPhone(String(phone))).client?.name ?? null }),
  );
  /** Only the answer for the number as it stands now. */
  protected readonly found = computed(() => {
    const c = this.check.data();
    return c && c.phone === this.digits() ? c : null;
  });

  protected readonly staffQ = signal('');
  private readonly staffQd = debounced(this.staffQ);
  protected readonly staff = query(
    () => (this.value().kind === 'EMPLOYEE' ? ['referrers', this.staffQd().trim()] : null),
    ([, q]) => api.leads.referrers(String(q) || undefined),
  );
  protected readonly staffOptions = computed<SelectOption[]>(() => {
    const own = this.value().employee;
    const list = this.staff.data() ?? [];
    return (own && !list.some((p) => p.id === own.id) ? [own, ...list] : list).map((p) => ({ value: p.id, label: p.name }));
  });
  protected pick(id: string) {
    this.set({ employee: this.staff.data()?.find((p) => p.id === id) ?? this.value().employee });
  }
}
