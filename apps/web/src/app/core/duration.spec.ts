import { describe, expect, it } from 'vitest';
import { fmtDuration } from './i18n';
import { ar, en } from './dict';

describe('fmtDuration', () => {
  it('keeps minutes under an hour', () => {
    expect(fmtDuration(0, en.dur)).toBe('0 min');
    expect(fmtDuration(0.4, en.dur)).toBe('< 1 min');
    expect(fmtDuration(45, en.dur)).toBe('45 min');
    expect(fmtDuration(59, en.dur)).toBe('59 min');
  });
  it('uses hours and minutes under a day', () => {
    expect(fmtDuration(60, en.dur)).toBe('1 h');
    expect(fmtDuration(615, en.dur)).toBe('10 h 15 m');
    expect(fmtDuration(1439, en.dur)).toBe('23 h 59 m');
  });
  it('uses days and hours from a day on, dropping the minutes', () => {
    expect(fmtDuration(1440, en.dur)).toBe('1 d');
    expect(fmtDuration(1440 * 2 + 185, en.dur)).toBe('2 d 3 h');
  });
  it('speaks Arabic', () => {
    expect(fmtDuration(615, ar.dur)).toBe('10 س 15 د');
    expect(fmtDuration(1440 * 3, ar.dur)).toBe('3 ي');
    expect(fmtDuration(1440 * 2 + 120, ar.dur)).toBe('2 ي 2 س');
  });
});
