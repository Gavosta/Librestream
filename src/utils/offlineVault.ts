import type { MediaItem } from '../types/media';

const DB_NAME = 'PlayOnVault';
const DB_VERSION = 1;
const KEY_STORE = 'vault_keys';
const MEDIA_STORE = 'vault_media';
const KEY_ID = 'app_master_aes_gcm';
const MAX_OFFLINE_VAULT_BYTES = 1024 * 1024 * 1024;
const STORAGE_HEADROOM_BYTES = 256 * 1024 * 1024;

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

export function getVaultDownloadLimitBytes(
  entries: Pick<VaultEntryMeta, 'mediaId' | 'sizeBytes'>[],
  mediaId: string,
  quotaBytes?: number,
  usageBytes?: number
): number {
  const usedByOtherMedia = entries.reduce(
    (total, entry) =>
      total + (entry.mediaId === mediaId ? 0 : Math.max(0, entry.sizeBytes)),
    0
  );
  const vaultLimit = Math.max(0, MAX_OFFLINE_VAULT_BYTES - usedByOtherMedia);
  if (
    typeof quotaBytes !== 'number' ||
    typeof usageBytes !== 'number' ||
    !Number.isFinite(quotaBytes) ||
    !Number.isFinite(usageBytes)
  ) {
    return vaultLimit;
  }
  const deviceLimit = Math.max(0, quotaBytes - usageBytes - STORAGE_HEADROOM_BYTES);
  return Math.min(vaultLimit, deviceLimit);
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

  const existingEntries = await listVaultMedia();
  const storageEstimate = await navigator.storage?.estimate();
  const downloadLimitBytes = getVaultDownloadLimitBytes(
    existingEntries,
    media.id,
    storageEstimate?.quota,
    storageEstimate?.usage
  );
  if (downloadLimitBytes <= 0) {
    throw new Error(
      'Espace hors-ligne insuffisant. Supprime des éléments du coffre avant de télécharger.'
    );
  }
  if (media.sizeBytes > 0 && media.sizeBytes > downloadLimitBytes) {
    throw new Error(
      'Ce média dépasse l’espace autorisé pour le coffre hors-ligne. Supprime des éléments ou libère de l’espace.'
    );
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
  if (totalBytes > downloadLimitBytes) {
    await response.body?.cancel();
    throw new Error(
      'Ce téléchargement dépasserait la limite de stockage hors-ligne. Supprime des éléments ou libère de l’espace.'
    );
  }

  let rawBuffer: ArrayBuffer;
  if (response.body) {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let received = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        if (received + value.byteLength > downloadLimitBytes) {
          await reader.cancel();
          throw new Error(
            'Le téléchargement a été arrêté pour éviter de remplir le stockage de cet appareil.'
          );
        }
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

  const latestEntries = await listVaultMedia();
  const latestEstimate = await navigator.storage?.estimate();
  const latestLimitBytes = getVaultDownloadLimitBytes(
    latestEntries,
    media.id,
    latestEstimate?.quota,
    latestEstimate?.usage
  );
  if (rawBuffer.byteLength > latestLimitBytes) {
    throw new Error(
      'Le coffre hors-ligne a atteint sa limite pendant le téléchargement. Aucun fichier n’a été enregistré.'
    );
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
    const store = tx.objectStore(MEDIA_STORE);
    const getAll = store.getAll();
    let quotaError: Error | null = null;
    getAll.onsuccess = () => {
      const current = (getAll.result as StoredVaultRecord[]) || [];
      const usedByOtherMedia = current.reduce(
        (total, entry) =>
          total + (entry.mediaId === media.id ? 0 : Math.max(0, entry.sizeBytes)),
        0
      );
      if (usedByOtherMedia + rawBuffer.byteLength > MAX_OFFLINE_VAULT_BYTES) {
        quotaError = new Error(
          'Le coffre hors-ligne a atteint sa limite de 1 Gio. Supprime des éléments avant de télécharger.'
        );
        tx.abort();
        return;
      }
      store.put(record);
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(quotaError || tx.error);
    tx.onabort = () =>
      reject(quotaError || tx.error || new Error('Enregistrement hors-ligne interrompu.'));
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
