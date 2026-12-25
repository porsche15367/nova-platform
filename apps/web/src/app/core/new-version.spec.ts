import { describe, expect, it } from 'vitest';
import { partFailed, scriptsIn } from './new-version';

describe('a page file that could not be loaded', () => {
  it('is recognised in every browser', () => {
    for (const m of ['Failed to fetch dynamically imported module: https://x/chunk-A.js', 'error loading dynamically imported module: https://x/chunk-A.js', 'Importing a module script failed.', "'text/html' is not a valid JavaScript MIME type."])
      expect(partFailed(new TypeError(m))).toBe(true);
    expect(partFailed(new TypeError('Failed to fetch'))).toBe(false);
    expect(partFailed(null)).toBe(false);
  });
  it('tells two versions apart by their scripts', () => {
    const page = (n: string) => `<link rel="modulepreload" href="chunk-${n}.js"><script src="polyfills-1.js" type="module"></script><script type="module" src="main-${n}.js"></script>`;
    expect(scriptsIn(page('A'))).toBe('main-A.js,polyfills-1.js');
    expect(scriptsIn(page('A'))).not.toBe(scriptsIn(page('B')));
    expect(scriptsIn('')).toBe('');
  });
});
