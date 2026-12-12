import assert from 'node:assert/strict';
import test from 'node:test';
import { getVaultDownloadLimitBytes } from './offlineVault';

const MiB = 1024 * 1024;
const GiB = 1024 * MiB;

test('limits offline storage to 1 GiB and accounts for existing downloads', () => {
  assert.equal(
    getVaultDownloadLimitBytes(
      [
        { mediaId: 'one', sizeBytes: 700 * MiB },
        { mediaId: 'two', sizeBytes: 200 * MiB },
      ],
      'three'
    ),
    124 * MiB
  );
});

test('allows replacing an existing offline entry without counting it twice', () => {
  assert.equal(
    getVaultDownloadLimitBytes(
      [{ mediaId: 'one', sizeBytes: 900 * MiB }],
      'one'
    ),
    GiB
  );
});

test('reserves device storage headroom when browser quota is available', () => {
  assert.equal(
    getVaultDownloadLimitBytes(
      [{ mediaId: 'one', sizeBytes: 100 * MiB }],
      'two',
      2 * GiB,
      1500 * MiB
    ),
    292 * MiB
  );
});
