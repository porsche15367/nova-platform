import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { UNIT_IMPORT_MAX, type UnitImportProblem, type UnitImportResult } from '@nova/shared';
import { api, errorMessage } from '../core/api';
import { fmtNumber, I18n } from '../core/i18n';
import { readUnitFile, unitTemplateCsv, type UnitFile } from '../core/unit-file';
import { Notice } from './ui';

const SHOWN = 30;

/** Import a price list: pick the file, see what it would change, then import. Nothing is saved before that. */
@Component({
  selector: 'nv-unit-import',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Notice],
  host: { class: 'flex flex-col gap-4 px-5 py-4 text-sm' },
  template: `
    <p class="m-0 text-ink-muted">{{ i.t('unitImport.intro') }}</p>
    @if (here(); as h) {
      <p class="m-0 text-ink-muted">{{ i.t('unitImport.here', { project: h.project }) }}</p>
    }
    <div class="flex flex-wrap items-center gap-4">
      <label class="btn btn-secondary focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-action" [class.pointer-events-none]="busy()" [class.opacity-60]="busy()">
        {{ i.t(result() ? 'unitImport.another' : 'unitImport.choose') }}
        <input type="file" accept=".csv,text/csv,.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" class="sr-only" [disabled]="busy()" (change)="pick($event)" />
      </label>
      <a class="link text-[13px]" [href]="templateHref" [download]="'nova-units-template.csv'">{{ i.t('intake.template') }}</a>
    </div>
    @if (busy()) {
      <p class="m-0 text-ink-muted" role="status">{{ i.t(result() ? 'unitImport.importing' : 'unitImport.checking') }}</p>
    }
    @if (err()) {
      <nv-notice tone="error">{{ err() }}</nv-notice>
    }
    @if (result(); as r) {
      @if (r.applied) {
        <nv-notice tone="success">{{ i.t('unitImport.done', { added: num(r.added), updated: num(r.updated) }) }}</nv-notice>
      }
      <section class="overflow-hidden rounded-[12px] border border-line">
        <h3 class="m-0 truncate border-b border-line bg-sunken px-4 py-2.5 text-sm font-semibold" dir="auto">{{ fileName() }}</h3>
        <dl class="m-0 grid grid-cols-[1fr_auto] gap-x-4 gap-y-2 px-4 py-3">
          <dt>{{ i.t('unitImport.added') }}</dt><dd class="tabular m-0 text-end font-semibold">{{ num(r.added) }}</dd>
          <dt>{{ i.t('unitImport.updated') }}</dt><dd class="tabular m-0 text-end font-semibold">{{ num(r.updated) }}</dd>
          <dt>{{ i.t('unitImport.unchanged') }}</dt><dd class="tabular m-0 text-end font-semibold">{{ num(r.unchanged) }}</dd>
          <dt>{{ i.t('unitImport.leftOut') }}</dt><dd class="tabular m-0 text-end font-semibold" [class.text-urgent]="problems().length">{{ num(problems().length) }}</dd>
        </dl>
      </section>
      @if (sheet()) {
        <p class="m-0 text-ink-muted">{{ i.t('unitImport.sheet', { name: sheet()! }) }}</p>
      }
      @if (r.newDevelopers.length || r.newProjects.length) {
        <section class="rounded-[12px] bg-clock-soft px-4 py-3 text-clock-ink">
          <p class="m-0 font-semibold">{{ i.t(r.applied ? 'unitImport.newNamesDone' : 'unitImport.newNames') }}</p>
          <ul class="m-0 mt-2 flex list-none flex-col gap-1 p-0">
            @for (d of r.newDevelopers.slice(0, SHOWN); track d) {
              <li>{{ i.t('inv.developer') }}: <bdi class="font-semibold">{{ d }}</bdi></li>
            }
            @for (p of r.newProjects.slice(0, SHOWN); track p.developer + p.name) {
              <li>{{ i.t('inv.project') }}: <bdi class="font-semibold">{{ p.name }}</bdi> · <bdi>{{ p.developer }}</bdi></li>
            }
          </ul>
          @if (moreNames(); as n) {
            <p class="m-0 mt-1">{{ i.t('unitImport.more', { n }) }}</p>
          }
        </section>
      }
      @if (r.statusKept.length) {
        <p class="m-0">{{ i.t('unitImport.statusKept') }} <bdi class="font-semibold">{{ kept() }}</bdi></p>
      }
      @if (problems().length) {
        <section>
          <h3 class="m-0 text-sm font-semibold">{{ i.t('unitImport.leftOutTitle') }}</h3>
          <ul class="m-0 mt-2 flex list-none flex-col gap-1.5 p-0 text-[13px]">
            @for (p of problems().slice(0, SHOWN); track $index) {
              <li class="text-urgent [unicode-bidi:plaintext]">{{ i.t('intake.importRow', { n: p.row, error: why(p) }) }}</li>
            }
          </ul>
          @if (problems().length > SHOWN) {
            <p class="m-0 mt-1.5 text-[13px] text-ink-muted">{{ i.t('unitImport.more', { n: problems().length - SHOWN }) }}</p>
          }
        </section>
      }
      @if (!r.applied) {
        <div class="sticky bottom-0 -mx-5 border-t border-line bg-surface px-5 py-3">
          @if (r.added + r.updated) {
            <button type="button" class="btn btn-primary" [disabled]="busy()" (click)="apply()">{{ i.t('unitImport.go', { n: num(r.added + r.updated) }) }}</button>
          } @else {
            <p class="m-0 text-ink-muted">{{ i.t('unitImport.nothing') }}</p>
          }
        </div>
      }
    }
  `,
})
export class UnitImport {
  protected readonly i = inject(I18n);
  protected readonly num = fmtNumber;
  protected readonly SHOWN = SHOWN;
  /** The project open on the page: a sheet with no project column is taken to be for it. */
  readonly here = input<{ project: string; developer: string } | null>(null);
  readonly imported = output<void>();

  protected readonly templateHref = 'data:text/csv;charset=utf-8,' + encodeURIComponent(unitTemplateCsv(this.i.locale));
  protected readonly busy = signal(false);
  protected readonly err = signal<string | null>(null);
  protected readonly fileName = signal('');
  private readonly file = signal<UnitFile | null>(null);
  protected readonly sheet = computed(() => this.file()?.sheet ?? null);
  protected readonly result = signal<UnitImportResult | null>(null);
  protected readonly problems = computed(() => [...(this.file()?.problems ?? []), ...(this.result()?.problems ?? [])].sort((a, b) => a.row - b.row));
  protected readonly moreNames = computed(() => {
    const r = this.result();
    return r ? Math.max(0, r.newDevelopers.length - SHOWN) + Math.max(0, r.newProjects.length - SHOWN) : 0;
  });
  protected readonly kept = computed(() => {
    const k = this.result()?.statusKept ?? [];
    return k.slice(0, SHOWN).map((x) => x.unit).join(', ') + (k.length > SHOWN ? '…' : '');
  });

  protected readonly why = (p: UnitImportProblem) => this.i.t('unitImport.bad.' + p.code, { value: p.value });

  protected async pick(ev: Event) {
    const el = ev.target as HTMLInputElement;
    const file = el.files?.[0];
    el.value = '';
    if (!file) return;
    this.result.set(null);
    this.file.set(null);
    this.err.set(null);
    this.fileName.set(file.name);
    if (!/\.(xlsx|csv)$/i.test(file.name)) {
      this.err.set(this.i.t('unitImport.wrongFile'));
      return;
    }
    this.busy.set(true);
    try {
      const read = await readUnitFile(file, this.here()).catch(() => undefined);
      if (!read) this.err.set(this.i.t(read === null ? 'unitImport.noHeads' : 'unitImport.wrongFile'));
      else if (!read.rows.length && !read.problems.length) this.err.set(this.i.t('unitImport.empty'));
      else if (read.rows.length > UNIT_IMPORT_MAX) this.err.set(this.i.t('unitImport.tooMany', { n: fmtNumber(UNIT_IMPORT_MAX) }));
      else {
        const none: UnitImportResult = { applied: false, added: 0, updated: 0, unchanged: 0, newDevelopers: [], newProjects: [], problems: [], statusKept: [] };
        const checked = read.rows.length ? await api.inventory.importUnits(read.rows, false) : none;
        this.file.set(read);
        this.result.set(checked);
      }
    } catch (e) {
      this.err.set(errorMessage(e));
    } finally {
      this.busy.set(false);
    }
  }

  protected async apply() {
    const f = this.file();
    if (!f || this.busy()) return;
    this.busy.set(true);
    this.err.set(null);
    try {
      this.result.set(await api.inventory.importUnits(f.rows, true));
      this.imported.emit();
    } catch (e) {
      this.err.set(errorMessage(e));
    } finally {
      this.busy.set(false);
    }
  }
}
