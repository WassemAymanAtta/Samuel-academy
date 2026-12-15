import assert from 'node:assert/strict';
import test from 'node:test';
import { parseRange } from '../src/lib/httpRange';

test('no header means no range', () => {
  assert.deepEqual(parseRange(undefined, 100), { kind: 'none' });
  assert.deepEqual(parseRange('   ', 100), { kind: 'none' });
});

test('normal range', () => {
  assert.deepEqual(parseRange('bytes=0-99', 1000), { kind: 'range', start: 0, end: 99 });
});

test('open-ended range runs to the last byte', () => {
  assert.deepEqual(parseRange('bytes=500-', 1000), { kind: 'range', start: 500, end: 999 });
});

test('suffix range returns the last N bytes', () => {
  assert.deepEqual(parseRange('bytes=-100', 1000), { kind: 'range', start: 900, end: 999 });
  assert.deepEqual(parseRange('bytes=-5000', 1000), { kind: 'range', start: 0, end: 999 });
});

test('range beyond the file size is unsatisfiable', () => {
  assert.deepEqual(parseRange('bytes=1000-', 1000), { kind: 'unsatisfiable' });
  assert.deepEqual(parseRange('bytes=2000-3000', 1000), { kind: 'unsatisfiable' });
});

test('end is clamped to the last byte', () => {
  assert.deepEqual(parseRange('bytes=900-2000', 1000), { kind: 'range', start: 900, end: 999 });
});

test('empty file: any range is unsatisfiable, no header is none', () => {
  assert.deepEqual(parseRange('bytes=0-', 0), { kind: 'unsatisfiable' });
  assert.deepEqual(parseRange('bytes=-10', 0), { kind: 'unsatisfiable' });
  assert.deepEqual(parseRange(undefined, 0), { kind: 'none' });
});

test('malformed ranges are invalid', () => {
  for (const header of ['items=0-1', 'bytes=a-b', 'bytes=', 'bytes=-', 'bytes=0-1,2-3', 'bytes 0-1']) {
    assert.deepEqual(parseRange(header, 100), { kind: 'invalid' }, header);
  }
});

test('start after end is invalid', () => {
  assert.deepEqual(parseRange('bytes=10-5', 100), { kind: 'invalid' });
});

test('zero-length suffix is unsatisfiable', () => {
  assert.deepEqual(parseRange('bytes=-0', 100), { kind: 'unsatisfiable' });
});
