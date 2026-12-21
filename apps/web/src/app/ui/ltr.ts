/** Splits text so numbers, ranges and unit codes can sit in a left-to-right island inside Arabic. */
const LTR = /([A-Za-z]{1,4}-\d[\w-]*|\d[\d.,]*(?:\s?[–-]\s?\d[\d.,]*)?[MKk]?)/g;
export function ltrParts(text: string): Array<{ t: string; ltr: boolean }> {
  return text
    .split(LTR)
    .filter((t) => t !== '')
    .map((t) => ({ t, ltr: /^([A-Za-z]{1,4}-\d|\d)/.test(t) }));
}
