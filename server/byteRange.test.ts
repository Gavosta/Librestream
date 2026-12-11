import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseByteRangeHeader } from './byteRange.ts';

describe('parseByteRangeHeader', () => {
  it('resolves open-ended and explicit byte ranges', () => {
    assert.deepEqual(parseByteRangeHeader('bytes=10-', 100), { start: 10, end: 99 });
    assert.deepEqual(parseByteRangeHeader('bytes=10-20', 100), { start: 10, end: 20 });
  });

  it('supports suffix ranges used to read the end of a media file', () => {
    assert.deepEqual(parseByteRangeHeader('bytes=-10', 100), { start: 90, end: 99 });
    assert.deepEqual(parseByteRangeHeader('bytes=-150', 100), { start: 0, end: 99 });
  });

  it('rejects malformed, empty, and unsatisfiable ranges', () => {
    assert.equal(parseByteRangeHeader('bytes=-0', 100), null);
    assert.equal(parseByteRangeHeader('bytes=20-10', 100), null);
    assert.equal(parseByteRangeHeader('bytes=100-', 100), null);
    assert.equal(parseByteRangeHeader('bytes=0-1,4-5', 100), null);
  });
});
