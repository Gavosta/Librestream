const MAX_TRACKED_URLS = 3000;
const MAX_CONCURRENT_PRELOADS = 6;
const MAX_BACKGROUND_QUEUE = 650;

const decodedCoverUrls = new Set<string>();
const attemptedCoverUrls = new Set<string>();
const inFlightPreloads = new Map<string, Promise<void>>();

let activePreloads = 0;
const highPriorityQueue: string[] = [];
const backgroundQueue: string[] = [];
const queuedSet = new Set<string>();
let idlePumpScheduled = false;

function addBounded(set: Set<string>, value: string): void {
  if (set.has(value)) return;
  if (set.size >= MAX_TRACKED_URLS) {
    const first = set.values().next().value;
    if (first) set.delete(first);
  }
  set.add(value);
}

export function isCoverDecoded(url?: string | null): boolean {
  if (!url) return false;
  return decodedCoverUrls.has(url);
}

export function markCoverDecoded(url?: string | null): void {
  if (!url) return;
  addBounded(decodedCoverUrls, url);
  addBounded(attemptedCoverUrls, url);
}

function loadAndDecodeImage(url: string): Promise<void> {
  if (typeof window === 'undefined' || typeof Image === 'undefined') {
    return Promise.resolve();
  }
  if (decodedCoverUrls.has(url) || attemptedCoverUrls.has(url)) {
    return Promise.resolve();
  }
  const existing = inFlightPreloads.get(url);
  if (existing) return existing;

  const job = new Promise<void>((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    let settled = false;

    const finish = (success: boolean) => {
      if (settled) return;
      settled = true;
      addBounded(attemptedCoverUrls, url);
      if (success) {
        addBounded(decodedCoverUrls, url);
      }
      resolve();
    };

    const timeout = window.setTimeout(() => finish(false), 8000);

    img.onload = () => {
      window.clearTimeout(timeout);
      if (typeof img.decode === 'function') {
        img
          .decode()
          .then(() => finish(true))
          .catch(() => finish(true));
      } else {
        finish(true);
      }
    };

    img.onerror = () => {
      window.clearTimeout(timeout);
      finish(false);
    };

    img.src = url;
  }).finally(() => {
    inFlightPreloads.delete(url);
  });

  inFlightPreloads.set(url, job);
  return job;
}

function scheduleBackgroundPump(): void {
  if (idlePumpScheduled || typeof window === 'undefined') return;
  if (backgroundQueue.length === 0) return;
  idlePumpScheduled = true;

  const run = () => {
    idlePumpScheduled = false;
    pumpPreloadQueues();
  };

  const ric = (window as unknown as {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  }).requestIdleCallback;

  if (typeof ric === 'function') {
    ric(run, { timeout: 220 });
  } else {
    window.setTimeout(run, 50);
  }
}

function pumpPreloadQueues(): void {
  if (typeof window === 'undefined') return;

  while (activePreloads < MAX_CONCURRENT_PRELOADS) {
    let nextUrl: string | undefined;
    if (highPriorityQueue.length > 0) {
      nextUrl = highPriorityQueue.shift();
    } else if (backgroundQueue.length > 0) {
      // Keep 2 slots free for urgent visible / high-priority requests
      if (activePreloads >= MAX_CONCURRENT_PRELOADS - 2) break;
      nextUrl = backgroundQueue.shift();
    }

    if (!nextUrl) break;
    queuedSet.delete(nextUrl);

    if (decodedCoverUrls.has(nextUrl) || attemptedCoverUrls.has(nextUrl)) {
      continue;
    }

    activePreloads += 1;
    void loadAndDecodeImage(nextUrl).finally(() => {
      activePreloads = Math.max(0, activePreloads - 1);
      if (highPriorityQueue.length > 0) {
        pumpPreloadQueues();
      } else if (backgroundQueue.length > 0) {
        scheduleBackgroundPump();
      }
    });
  }

  if (backgroundQueue.length > 0 && activePreloads < MAX_CONCURRENT_PRELOADS - 2) {
    scheduleBackgroundPump();
  }
}

export function warmImmediateCoverUrls(urls: string[]): void {
  if (typeof window === 'undefined' || urls.length === 0) return;
  for (let i = urls.length - 1; i >= 0; i--) {
    const url = (urls[i] || '').trim();
    if (!url || decodedCoverUrls.has(url) || attemptedCoverUrls.has(url) || queuedSet.has(url)) {
      continue;
    }
    queuedSet.add(url);
    highPriorityQueue.unshift(url);
  }
  pumpPreloadQueues();
}

export function warmCoverUrls(urls: string[], priorityBatch = 36): void {
  if (typeof window === 'undefined' || urls.length === 0) return;

  let addedHigh = 0;
  let addedBg = 0;

  for (const raw of urls) {
    const url = (raw || '').trim();
    if (!url || decodedCoverUrls.has(url) || attemptedCoverUrls.has(url) || queuedSet.has(url)) {
      continue;
    }
    if (addedHigh < priorityBatch) {
      queuedSet.add(url);
      highPriorityQueue.push(url);
      addedHigh += 1;
    } else if (backgroundQueue.length + addedBg < MAX_BACKGROUND_QUEUE) {
      queuedSet.add(url);
      backgroundQueue.push(url);
      addedBg += 1;
    } else {
      break;
    }
  }

  pumpPreloadQueues();
}
