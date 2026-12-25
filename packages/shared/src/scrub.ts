/**
 * Removes client details from an error's text before it leaves for error tracking: the values of a failed
 * database query, email addresses and phone numbers.
 */
export function scrubText(text: string): string {
  return text
    .replace(/\n?params:[\s\S]*$/i, ' [values removed]')
    .replace(/[^\s@<>"'(),;:]+@[^\s@<>"'(),;:]+\.[a-z]{2,}/gi, '[email]')
    .replace(/(?<![\w-])\+?[\d٠-٩](?:[ -]?[\d٠-٩]){7,14}(?![\w-])/g, '[number]');
}

/** The address without its query string, which can hold a searched name or phone number. */
export function scrubUrl(url: string): string {
  return url.split(/[?#]/)[0];
}
