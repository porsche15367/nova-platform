import { ChangeDetectionStrategy, Component, input, model } from '@angular/core';
import { Icon } from '../../ui/icons';

/** Chooses one PDF or photo to send with a form. */
@Component({
  selector: 'nv-file-pick',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [Icon],
  host: { class: 'inline-flex max-w-full' },
  template: `
    <label class="btn btn-secondary btn-sm max-w-full cursor-pointer focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-action">
      <nv-icon [name]="file() ? 'check' : 'upload'" /><span class="truncate"><bdi>{{ file()?.name ?? label() }}</bdi></span>
      <input type="file" accept="application/pdf,image/*" class="sr-only" (change)="pick($event)" />
    </label>
  `,
})
export class FilePick {
  readonly label = input.required<string>();
  readonly file = model<File | null>(null);
  protected pick(e: Event) {
    const box = e.target as HTMLInputElement;
    this.file.set(box.files?.[0] ?? null);
    box.value = '';
  }
}
