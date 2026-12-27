import { BadRequestException } from '@nestjs/common';

export const FILE_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic'];
export const MAX_FILE_BYTES = 15 * 1024 * 1024;

const ascii = (b: Buffer, from: number, to: number) => b.subarray(from, to).toString('latin1');
const HEIC_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1']);

/** What the file really is, read from its first bytes, or null when it is none of the allowed types. */
export function sniffFileType(b: Buffer): (typeof FILE_TYPES)[number] | null {
  // A PDF's header may follow a little junk, but must start in the first 1 KB.
  if (ascii(b, 0, 1024).includes('%PDF-')) return 'application/pdf';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
    return 'image/png';
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP') return 'image/webp';
  if (ascii(b, 4, 8) === 'ftyp' && HEIC_BRANDS.has(ascii(b, 8, 12))) return 'image/heic';
  return null;
}

/**
 * Every upload goes through this: the type the browser claims must be allowed, and so must the file's real
 * contents, so a renamed file of another kind is refused. Returns the real type.
 */
export function assertUploadType(file: { buffer: Buffer; mimetype: string }): string {
  const real = sniffFileType(file.buffer);
  if (!FILE_TYPES.includes(file.mimetype) || !real) {
    throw new BadRequestException('Use a PDF or a photo (JPG, PNG, WEBP, HEIC)');
  }
  return real;
}
