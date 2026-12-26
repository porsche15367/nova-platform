import { ChangeDetectionStrategy, Component, input } from '@angular/core';

export type IconName = 'id-card' | 'megaphone' | 'handshake' | 'users' | 'calendar' | 'building' | 'chart' | 'inbox' | 'list' | 'bell' | 'sliders' | 'wallet' | 'globe' | 'moon' | 'sun' | 'phone' | 'clock' | 'logout' | 'upload' | 'check' | 'org' | 'building-search' | 'contact-card' | 'user' | 'key' | 'chevron' | 'mail' | 'menu' | 'x' | 'search' | 'arrow-left' | 'message' | 'filter' | 'info' | 'book' | 'money-in' | 'money-out' | 'bank';

/** Stroke icons, inheriting text colour. Decorative unless labelled by their button. */
@Component({
  selector: 'nv-icon',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'inline-flex shrink-0' },
  template: `
    @switch (name()) {
      @case ('id-card') {
        <svg [attr.width]="size() ?? 20" [attr.height]="size() ?? 20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2" /><circle cx="8.5" cy="11" r="2" /><path d="M5.5 16a3 3 0 0 1 6 0M14.5 10H18M14.5 14H18" /></svg>
      }
      @case ('menu') {
        <svg [attr.width]="size() ?? 22" [attr.height]="size() ?? 22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16" /></svg>
      }
      @case ('x') {
        <svg [attr.width]="size() ?? 20" [attr.height]="size() ?? 20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
      }
      @case ('search') {
        <svg [attr.width]="size() ?? 18" [attr.height]="size() ?? 18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8" /><path d="m21 21-4.3-4.3" /></svg>
      }
      @case ('arrow-left') {
        <svg class="rtl:-scale-x-100" [attr.width]="size() ?? 22" [attr.height]="size() ?? 22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m12 19-7-7 7-7M19 12H5" /></svg>
      }
      @case ('message') {
        <svg [attr.width]="size() ?? 18" [attr.height]="size() ?? 18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" /></svg>
      }
      @case ('filter') {
        <svg [attr.width]="size() ?? 18" [attr.height]="size() ?? 18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 5h18M6 12h12M10 19h4" /></svg>
      }
      @case ('info') {
        <svg [attr.width]="size() ?? 16" [attr.height]="size() ?? 16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 11v6M12 7.5h.01" /></svg>
      }
      @case ('megaphone') {
        <svg [attr.width]="size() ?? 20" [attr.height]="size() ?? 20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 11 18-5v12L3 14v-3z" /><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6" /></svg>
      }
      @case ('handshake') {
        <svg [attr.width]="size() ?? 20" [attr.height]="size() ?? 20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m11 17 2 2a1 1 0 1 0 3-3" /><path d="m14 14 2.5 2.5a1 1 0 1 0 3-3l-3.88-3.88a3 3 0 0 0-4.24 0l-.88.88a1 1 0 1 1-3-3l2.81-2.81a5.79 5.79 0 0 1 7.06-.87l.47.28a2 2 0 0 0 1.42.25L21 4" /><path d="m21 3 1 11h-2" /><path d="M3 3 2 14l6.5 6.5a1 1 0 1 0 3-3" /><path d="M3 4h8" /></svg>
      }
      @case ('building-search') {
        <svg [attr.width]="size() ?? 20" [attr.height]="size() ?? 20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 21H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v4" /><path d="M8 7.5h1M12 7.5h.01M8 11.5h1M8 15.5h.01" /><circle cx="15.5" cy="15.5" r="3.5" /><path d="M18.2 18.2 21 21" /></svg>
      }
      @case ('contact-card') {
        <svg [attr.width]="size() ?? 20" [attr.height]="size() ?? 20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2.5" y="4.5" width="19" height="15" rx="2" /><circle cx="8.5" cy="10.5" r="2" /><path d="M5.5 16c.3-1.6 1.5-2.5 3-2.5s2.7.9 3 2.5" /><path d="M15 10h3.5M15 14h3.5" /></svg>
      }
      @case ('users') {
        <svg [attr.width]="size() ?? 20" [attr.height]="size() ?? 20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" /></svg>
      }
      @case ('calendar') {
        <svg [attr.width]="size() ?? 20" [attr.height]="size() ?? 20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></svg>
      }
      @case ('building') {
        <svg [attr.width]="size() ?? 20" [attr.height]="size() ?? 20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 21h18M5 21V7l7-4 7 4v14M9 21v-6h6v6" /></svg>
      }
      @case ('chart') {
        <svg [attr.width]="size() ?? 20" [attr.height]="size() ?? 20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3v18h18" /><path d="m7 14 4-4 4 4 5-6" /></svg>
      }
      @case ('inbox') {
        <svg [attr.width]="size() ?? 20" [attr.height]="size() ?? 20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 12h-6l-2 3h-4l-2-3H2" /><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z" /></svg>
      }
      @case ('list') {
        <svg [attr.width]="size() ?? 20" [attr.height]="size() ?? 20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" /></svg>
      }
      @case ('bell') {
        <svg [attr.width]="size() ?? 20" [attr.height]="size() ?? 20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></svg>
      }
      @case ('sliders') {
        <svg [attr.width]="size() ?? 20" [attr.height]="size() ?? 20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6" /></svg>
      }
      @case ('wallet') {
        <svg [attr.width]="size() ?? 20" [attr.height]="size() ?? 20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="5" width="20" height="14" rx="2" /><path d="M16 12h2M2 10h20" /></svg>
      }
      @case ('globe') {
        <svg [attr.width]="size() ?? 20" [attr.height]="size() ?? 20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10" /><path d="M2 12h20M12 2a15.3 15.3 0 0 1 0 20M12 2a15.3 15.3 0 0 0 0 20" /></svg>
      }
      @case ('moon') {
        <svg [attr.width]="size() ?? 18" [attr.height]="size() ?? 18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" /></svg>
      }
      @case ('sun') {
        <svg [attr.width]="size() ?? 18" [attr.height]="size() ?? 18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" /></svg>
      }
      @case ('phone') {
        <svg [attr.width]="size() ?? 18" [attr.height]="size() ?? 18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2Z" /></svg>
      }
      @case ('clock') {
        <svg [attr.width]="size() ?? 13" [attr.height]="size() ?? 13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
      }
      @case ('user') {
        <svg [attr.width]="size() ?? 18" [attr.height]="size() ?? 18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></svg>
      }
      @case ('key') {
        <svg [attr.width]="size() ?? 18" [attr.height]="size() ?? 18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="7.5" cy="15.5" r="4.5" /><path d="m10.7 12.3 9.8-9.8M17 6l3 3M14.5 8.5l2 2" /></svg>
      }
      @case ('chevron') {
        <svg [attr.width]="size() ?? 16" [attr.height]="size() ?? 16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
      }
      @case ('mail') {
        <svg [attr.width]="size() ?? 18" [attr.height]="size() ?? 18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></svg>
      }
      @case ('logout') {
        <svg [attr.width]="size() ?? 18" [attr.height]="size() ?? 18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" /></svg>
      }
      @case ('upload') {
        <svg [attr.width]="size() ?? 18" [attr.height]="size() ?? 18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12" /></svg>
      }
      @case ('check') {
        <svg [attr.width]="size() ?? 16" [attr.height]="size() ?? 16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg>
      }
      @case ('book') {
        <svg [attr.width]="size() ?? 20" [attr.height]="size() ?? 20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 3h13a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H6.5A2.5 2.5 0 0 1 4 18.5v-13A2.5 2.5 0 0 1 6.5 3M4 18.5A2.5 2.5 0 0 1 6.5 16H19M9 8h6" /></svg>
      }
      @case ('money-in') {
        <svg [attr.width]="size() ?? 20" [attr.height]="size() ?? 20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M15 9l-6 6M9 10.5V15h4.5" /></svg>
      }
      @case ('money-out') {
        <svg [attr.width]="size() ?? 20" [attr.height]="size() ?? 20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M9 15l6-6M10.5 9H15v4.5" /></svg>
      }
      @case ('bank') {
        <svg [attr.width]="size() ?? 20" [attr.height]="size() ?? 20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 10l9-6 9 6zM5 10v8M10 10v8M14 10v8M19 10v8M3 20h18" /></svg>
      }
      @case ('org') {
        <svg [attr.width]="size() ?? 20" [attr.height]="size() ?? 20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="2" width="6" height="5" rx="1" /><rect x="2" y="17" width="6" height="5" rx="1" /><rect x="16" y="17" width="6" height="5" rx="1" /><path d="M12 7v5M5 17v-3h14v3" /></svg>
      }
    }
  `,
})
export class Icon {
  readonly name = input.required<IconName>();
  readonly size = input<number>();
}

@Component({
  selector: 'nv-logo',
  host: { class: 'inline-flex' },
  template: `
    <svg aria-hidden="true" width="26" height="26" viewBox="0 0 26 26">
      <circle cx="13" cy="13" r="11" fill="none" stroke="var(--action)" stroke-width="3" />
      <path d="M13 13 V2 A11 11 0 0 1 24 13 Z" fill="var(--clock)" />
    </svg>
  `,
})
export class Logo {}
