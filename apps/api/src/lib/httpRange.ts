/**
 * Pure HTTP Range parsing for single byte ranges (RFC 9110 §14).
 * Kept dependency-free so it can be unit tested in isolation.
 */

export type ParsedRange =
  | { kind: 'none' }
  | { kind: 'invalid' }
  | { kind: 'unsatisfiable' }
  | { kind: 'range'; start: number; end: number };

export function parseRange(header: string | undefined | null, size: number): ParsedRange {
  if (!Number.isInteger(size) || size < 0) throw new Error('size must be a non-negative integer');
  if (header === undefined || header === null || header.trim() === '') return { kind: 'none' };

  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return { kind: 'invalid' };
  const [, rawStart, rawEnd] = match;
  if (!rawStart && !rawEnd) return { kind: 'invalid' };
  if (size === 0) return { kind: 'unsatisfiable' };

  if (!rawStart) {
    // Suffix range: the last N bytes.
    const suffix = Number(rawEnd);
    if (!Number.isInteger(suffix)) return { kind: 'invalid' };
    if (suffix === 0) return { kind: 'unsatisfiable' };
    return { kind: 'range', start: Math.max(0, size - suffix), end: size - 1 };
  }

  const start = Number(rawStart);
  const end = rawEnd ? Number(rawEnd) : size - 1;
  if (!Number.isInteger(start) || !Number.isInteger(end)) return { kind: 'invalid' };
  if (start >= size) return { kind: 'unsatisfiable' };
  if (start > end) return { kind: 'invalid' };
  return { kind: 'range', start, end: Math.min(end, size - 1) };
}
