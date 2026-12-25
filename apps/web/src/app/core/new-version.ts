import { ErrorHandler, inject, Injectable } from '@angular/core';
import type { NavigationError } from '@angular/router';
import { Flash } from '../ui/flash';
import { I18n } from './i18n';

/** Each browser says it in its own words: Chrome, Firefox, Safari (two ways). */
const PART_FAILED = /dynamically imported module|importing a module script failed|not a valid JavaScript MIME type/i;
export const partFailed = (e: unknown) => PART_FAILED.test(e instanceof Error ? e.message : '');

/** The names of the app's own scripts. They change with every version. */
export const scriptsIn = (html: string) => [...html.matchAll(/<script[^>]*\ssrc="([^"]+)"/g)].map((m) => m[1].replace(/^\//, '')).sort().join();

const RELOADED = 'nova.new-version';
const ONCE_MS = 30_000;
const OUTDATED = 'nova:part-failed';

/** Loads a part of the app that a page needs on demand. If it can't be loaded, the person is told, and the page keeps what they typed. */
export async function part<T>(load: () => Promise<T>): Promise<T> {
  try {
    return await load();
  } catch (e) {
    if (partFailed(e)) dispatchEvent(new Event(OUTDATED));
    throw e;
  }
}

/**
 * Pages load when they are first opened. After Nova is updated, a tab that was already open asks for files
 * that are gone, so the page the person asked for opens in the new version instead.
 */
@Injectable({ providedIn: 'root' })
export class NewVersion {
  private readonly flash = inject(Flash);
  private readonly i = inject(I18n);
  private readonly errors = inject(ErrorHandler);

  constructor() {
    addEventListener(OUTDATED, () => void this.tell());
  }

  async pageFailed(e: NavigationError) {
    if (!partFailed(e.error)) return;
    const last = Number(sessionStorage.getItem(RELOADED));
    const state = await this.check();
    // Leaving the page was the person's own click, so nothing more is lost by loading it fresh. Never twice in a row.
    if (state === 'new' && Date.now() - last > ONCE_MS) {
      sessionStorage.setItem(RELOADED, String(Date.now()));
      location.assign(e.url);
      return;
    }
    this.say(state);
    // The server answers and has nothing newer, so the file really is missing.
    if (state !== 'offline') this.errors.handleError(new Error('A page file is missing from the version on the server', { cause: e.error }));
  }

  private async tell() {
    this.say(await this.check());
  }
  private say(state: 'new' | 'same' | 'offline') {
    this.flash.error(this.i.t(state === 'offline' ? 'common.pageOffline' : 'common.refreshPage'), 15_000);
  }

  /** Whether the server has another version than this tab. */
  private async check(): Promise<'new' | 'same' | 'offline'> {
    try {
      const res = await fetch('/', { cache: 'no-store' });
      const html = res.ok ? await res.text() : '';
      const now = scriptsIn(html);
      if (!now) return 'offline';
      return now === scriptsIn(document.documentElement.outerHTML) ? 'same' : 'new';
    } catch {
      return 'offline';
    }
  }
}
