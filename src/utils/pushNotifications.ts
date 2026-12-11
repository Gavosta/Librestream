import type { LibraryNotification } from '../types/media';

interface NotificationApiPayload {
  notifications: LibraryNotification[];
  followedKeys: string[];
}

function authHeaders(authToken: string | null, json = false): Record<string, string> {
  return {
    ...(json ? { 'Content-Type': 'application/json' } : {}),
    ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
  };
}

async function readApiError(response: Response, fallback: string): Promise<string> {
  const payload = (await response.json().catch(() => null)) as { error?: string } | null;
  return payload?.error || fallback;
}

export async function loadLibraryNotifications(
  authToken: string | null,
  profileId: string
): Promise<NotificationApiPayload> {
  const response = await fetch(`/api/notifications?profileId=${encodeURIComponent(profileId)}`, {
    headers: authHeaders(authToken),
    cache: 'no-store',
  });
  if (!response.ok) throw new Error(await readApiError(response, 'Impossible de charger les notifications.'));
  return (await response.json()) as NotificationApiPayload;
}

function decodeApplicationServerKey(encoded: string): ArrayBuffer {
  const padded = encoded.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(padded);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return buffer;
}

export async function ensurePushSubscription(
  authToken: string | null,
  profileId: string
): Promise<void> {
  if (
    !window.isSecureContext ||
    !('serviceWorker' in navigator) ||
    !('PushManager' in window) ||
    !('Notification' in window)
  ) {
    throw new Error('Les notifications exigent une PWA installée, HTTPS et un navigateur compatible.');
  }

  let permission = Notification.permission;
  if (permission === 'default') permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Error('Autorise les notifications PlayOn dans les réglages de ton appareil.');
  }

  const configResponse = await fetch('/api/notifications/config', { cache: 'no-store' });
  if (!configResponse.ok) {
    throw new Error(await readApiError(configResponse, 'Le serveur ne peut pas activer les notifications.'));
  }
  const { publicKey } = (await configResponse.json()) as { publicKey?: string };
  if (!publicKey) throw new Error('La clé de notification PlayOn est indisponible.');

  const registration = await navigator.serviceWorker.ready;
  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: decodeApplicationServerKey(publicKey),
    });
  }

  const response = await fetch('/api/notifications/subscribe', {
    method: 'POST',
    headers: authHeaders(authToken, true),
    body: JSON.stringify({ profileId, subscription: subscription.toJSON() }),
  });
  if (!response.ok) {
    throw new Error(await readApiError(response, 'Impossible d’enregistrer cet appareil pour les notifications.'));
  }
}

export async function setContentFollow(
  authToken: string | null,
  profileId: string,
  followKey: string,
  enabled: boolean
): Promise<string[]> {
  const response = await fetch('/api/notifications/follows', {
    method: 'PUT',
    headers: authHeaders(authToken, true),
    body: JSON.stringify({ profileId, followKey, enabled }),
  });
  if (!response.ok) throw new Error(await readApiError(response, 'Impossible de modifier le suivi.'));
  const payload = (await response.json()) as { followedKeys: string[] };
  return payload.followedKeys;
}

export async function markLibraryNotificationsRead(
  authToken: string | null,
  profileId: string
): Promise<LibraryNotification[]> {
  const response = await fetch('/api/notifications/read', {
    method: 'POST',
    headers: authHeaders(authToken, true),
    body: JSON.stringify({ profileId }),
  });
  if (!response.ok) throw new Error(await readApiError(response, 'Impossible de marquer les notifications comme lues.'));
  const payload = (await response.json()) as { notifications: LibraryNotification[] };
  return payload.notifications;
}
