import assert from 'node:assert/strict';
import test from 'node:test';
import { castToDlnaRenderer, normalizeDlnaServerUrl } from './dlnaCast.ts';

test('DLNA playback accepts a private LAN server URL', () => {
  assert.equal(
    normalizeDlnaServerUrl('http://192.168.1.25:3000/'),
    'http://192.168.1.25:3000'
  );
});

test('DLNA playback rejects non-local or HTTPS server URLs', () => {
  assert.throws(
    () => normalizeDlnaServerUrl('http://example.com'),
    /adresse HTTP locale/
  );
  assert.throws(
    () => normalizeDlnaServerUrl('https://192.168.1.25:3000'),
    /adresse HTTP locale/
  );
});

test('DLNA playback does not send commands to an undiscovered renderer', async () => {
  await assert.rejects(
    castToDlnaRenderer({
      deviceId: 'a'.repeat(24),
      mediaUrl: 'http://192.168.1.25:3000/api/stream/movie',
      title: 'Film',
      mimeType: 'video/mp4',
    }),
    /Téléviseur introuvable/
  );
});
