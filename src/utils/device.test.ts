import assert from 'node:assert/strict';
import test from 'node:test';
import { isIOSDevice, isMacDesktopDevice } from './device';

test('identifies iPadOS desktop Safari as iOS, not macOS', () => {
  const userAgent =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15';

  assert.equal(isIOSDevice(userAgent, 'MacIntel', 5), true);
  assert.equal(isMacDesktopDevice(userAgent, 'MacIntel', 5), false);
});

test('keeps desktop Safari classified as macOS', () => {
  const userAgent =
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15';

  assert.equal(isIOSDevice(userAgent, 'MacIntel', 0), false);
  assert.equal(isMacDesktopDevice(userAgent, 'MacIntel', 0), true);
});
