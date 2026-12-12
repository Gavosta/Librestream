import type { MediaItem } from '../types/media';

const DB_NAME = 'PlayOnVault';
const DB_VERSION = 1;
const KEY_STORE = 'vault_keys';
const MEDIA_STORE = 'vault_media';
const KEY_ID = 'app_master_aes_gcm';

export interface VaultEntryMeta {
  mediaId: string;
  sizeBytes: number;
  mimeType: string;
  downloadedAt: string;
  media: MediaItem;
}

interface StoredVaultRecord extends VaultEntryMeta {
  iv: Uint8Array;
  cipherBuffer: ArrayBuffer;
}

function openVaultDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(KEY_STORE)) {
        db.createObjectStore(KEY_STORE);
      }
      if (!db.objectStoreNames.contains(MEDIA_STORE)) {
        db.createObjectStore(MEDIA_STORE, { keyPath: 'mediaId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function getOrCreateAppKey(db: IDBDatabase): Promise<CryptoKey> {
  const existing = await new Promise<CryptoKey | undefined>((resolve, reject) => {
    const tx = db.transaction(KEY_STORE, 'readonly');
    const req = tx.objectStore(KEY_STORE).get(KEY_ID);
    req.onsuccess = () => resolve(req.result as CryptoKey | undefined);
    req.onerror = () => reject(req.error);
  });

  if (existing) return existing;

  // Non-extractable AES-256-GCM key bound to PlayOn app origin
  const generated = await window.crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(KEY_STORE, 'readwrite');
    tx.objectStore(KEY_STORE).put(generated, KEY_ID);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });

  return generated;
}

export async function downloadMediaToVault(
  media: MediaItem,
  onProgress?: (percent: number) => void,
  auth?: { authToken?: string | null; streamTicket?: string | null }
): Promise<VaultEntryMeta> {
  if (!window.crypto?.subtle || !window.indexedDB) {
    throw new Error('Le stockage chiffré hors-ligne n’est pas supporté par ce navigateur.');
  }

  const streamUrl = auth?.streamTicket
    ? `/api/stream/${encodeURIComponent(media.id)}?ticket=${encodeURIComponent(auth.streamTicket)}&download=1`
    : `/api/stream/${encodeURIComponent(media.id)}?download=1`;
  const headers: Record<string, string> = {};
  if (auth?.authToken) {
    headers.Authorization = `Bearer ${auth.authToken}`;
  }

  const response = await fetch(streamUrl, { headers });
  if (!response.ok) {
    throw new Error('Impossible de télécharger le flux depuis le serveur.');
  }

  const mimeType = response.headers.get('Content-Type') || 'video/mp4';
  const totalBytes = Number(response.headers.get('Content-Length') || media.sizeBytes || 0);

  let rawBuffer: ArrayBuffer;
  if (response.body) {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let received = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        received += value.byteLength;
        if (onProgress && totalBytes > 0) {
          onProgress(Math.min(95, Math.round((received / totalBytes) * 95)));
        }
      }
    }

    const merged = new Uint8Array(received);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    rawBuffer = merged.buffer;
  } else {
    rawBuffer = await response.arrayBuffer();
  }

  const db = await openVaultDb();
  const key = await getOrCreateAppKey(db);
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const cipherBuffer = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    rawBuffer
  );

  const record: StoredVaultRecord = {
    mediaId: media.id,
    sizeBytes: rawBuffer.byteLength,
    mimeType,
    downloadedAt: new Date().toISOString(),
    media,
    iv,
    cipherBuffer,
  };

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(MEDIA_STORE, 'readwrite');
    tx.objectStore(MEDIA_STORE).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });

  if (onProgress) onProgress(100);

  return {
    mediaId: record.mediaId,
    sizeBytes: record.sizeBytes,
    mimeType: record.mimeType,
    downloadedAt: record.downloadedAt,
    media: record.media,
  };
}

export async function listVaultMedia(): Promise<VaultEntryMeta[]> {
  if (!window.indexedDB) return [];
  const db = await openVaultDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(MEDIA_STORE, 'readonly');
    const req = tx.objectStore(MEDIA_STORE).getAll();
    req.onsuccess = () => {
      const rows = (req.result as StoredVaultRecord[]) || [];
      resolve(
        rows.map(({ mediaId, sizeBytes, mimeType, downloadedAt, media }) => ({
          mediaId,
          sizeBytes,
          mimeType,
          downloadedAt,
          media,
        }))
      );
    };
    req.onerror = () => reject(req.error);
  });
}

export async function removeVaultMedia(mediaId: string): Promise<void> {
  if (!window.indexedDB) return;
  const db = await openVaultDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(MEDIA_STORE, 'readwrite');
    tx.objectStore(MEDIA_STORE).delete(mediaId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function clearVaultMedia(): Promise<void> {
  if (!window.indexedDB) return;
  const db = await openVaultDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(MEDIA_STORE, 'readwrite');
    tx.objectStore(MEDIA_STORE).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function createVaultPlaybackUrl(mediaId: string): Promise<string | null> {
  if (!window.crypto?.subtle || !window.indexedDB) return null;
  const db = await openVaultDb();
  const record = await new Promise<StoredVaultRecord | undefined>((resolve, reject) => {
    const tx = db.transaction(MEDIA_STORE, 'readonly');
    const req = tx.objectStore(MEDIA_STORE).get(mediaId);
    req.onsuccess = () => resolve(req.result as StoredVaultRecord | undefined);
    req.onerror = () => reject(req.error);
  });

  if (!record) return null;

  const key = await getOrCreateAppKey(db);
  const plainBuffer = await window.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: new Uint8Array(record.iv) },
    key,
    record.cipherBuffer
  );

  const blob = new Blob([plainBuffer], { type: record.mimeType || 'video/mp4' });
  return URL.createObjectURL(blob);
}
