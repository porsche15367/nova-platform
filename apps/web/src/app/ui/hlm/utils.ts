import { brnClasses, type BrnClassesOptions } from '@spartan-ng/brain/core';
import { type ClassValue, cn } from 'cn';

/** spartan/ui helm utilities: merge class values and resolve Tailwind conflicts. */
export const hlm = cn;

/** Adds and removes host classes from a signal, without a [class] binding. */
export function classes(computed: () => ClassValue[] | string, options: Omit<BrnClassesOptions, 'merge'> = {}) {
  brnClasses(computed, { ...options, merge: hlm });
}
