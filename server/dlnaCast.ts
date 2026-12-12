import crypto from 'node:crypto';
import dgram from 'node:dgram';
import { isIP } from 'node:net';

export interface DlnaRenderer {
  id: string;
  name: string;
  model: string;
  host: string;
}

interface DlnaRendererTarget extends DlnaRenderer {
  serviceType: string;
  controlUrl: string;
  expiresAt: number;
}

const SSDP_ADDRESS = '239.255.255.250';
const RENDERER_TARGET_TTL_MS = 4 * 60 * 60 * 1000;
const rendererTargets = new Map<string, DlnaRendererTarget>();

function isPrivateAddress(host: string): boolean {
  const address = host.replace(/^\[|\]$/g, '').split('%')[0].toLowerCase();
  if (isIP(address) === 4) {
    const [a, b] = address.split('.').map(Number);
    return (
      a === 10 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254)
    );
  }
  if (isIP(address) === 6) {
    return (
      address.startsWith('fc') ||
      address.startsWith('fd') ||
      address.startsWith('fe8') ||
      address.startsWith('fe9') ||
      address.startsWith('fea') ||
      address.startsWith('feb')
    );
  }
  return false;
}

function parseLocation(response: string): string | null {
  const match = response.match(/^location:\s*(\S+)/im);
  if (!match) return null;
  try {
    const url = new URL(match[1]);
    return url.protocol === 'http:' && isPrivateAddress(url.hostname) ? url.href : null;
  } catch {
    return null;
  }
}

export function normalizeDlnaServerUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error('Choisissez une adresse LAN valide pour le serveur PlayOn.');
  }
  if (
    url.protocol !== 'http:' ||
    !isPrivateAddress(url.hostname) ||
    url.username ||
    url.password
  ) {
    throw new Error('La diffusion DLNA exige une adresse HTTP locale du serveur PlayOn.');
  }
  return url.origin;
}

function decodeXml(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_match, code: string) =>
      String.fromCodePoint(parseInt(code, 16))
    )
    .replace(/&#(\d+);/g, (_match, code: string) =>
      String.fromCodePoint(parseInt(code, 10))
    )
    .replace(/&amp;/g, '&')
    .trim();
}

function readXmlTag(xml: string, tag: string): string {
  const match = xml.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i'));
  return match ? decodeXml(match[1]) : '';
}

async function readRenderer(location: string): Promise<DlnaRendererTarget | null> {
  try {
    const descriptionUrl = new URL(location);
    if (!isPrivateAddress(descriptionUrl.hostname)) return null;
    const response = await fetch(descriptionUrl, {
      signal: AbortSignal.timeout(3000),
      headers: { Accept: 'application/xml, text/xml' },
    });
    if (!response.ok) return null;
    const length = Number(response.headers.get('content-length') || 0);
    if (length > 1024 * 1024) return null;
    const xml = await response.text();
    const service = (xml.match(/<service(?:\s[^>]*)?>[\s\S]*?<\/service>/gi) || []).find(
      (block) =>
        /^urn:schemas-upnp-org:service:AVTransport:\d+$/i.test(
          readXmlTag(block, 'serviceType')
        )
    );
    if (!service) return null;
    const serviceType = readXmlTag(service, 'serviceType');
    const controlPath = readXmlTag(service, 'controlURL');
    if (!controlPath) return null;
    const urlBase = readXmlTag(xml, 'URLBase');
    const baseUrl = urlBase ? new URL(urlBase, descriptionUrl) : descriptionUrl;
    const controlUrl = new URL(controlPath, baseUrl);
    if (controlUrl.origin !== descriptionUrl.origin) return null;
    const udn = readXmlTag(xml, 'UDN');
    const id = crypto
      .createHash('sha256')
      .update(`${udn || descriptionUrl.href}|${controlUrl.href}`)
      .digest('hex')
      .slice(0, 24);
    const renderer: DlnaRendererTarget = {
      id,
      name: readXmlTag(xml, 'friendlyName') || 'Téléviseur DLNA',
      model: readXmlTag(xml, 'modelName'),
      host: descriptionUrl.hostname,
      serviceType,
      controlUrl: controlUrl.href,
      expiresAt: Date.now() + RENDERER_TARGET_TTL_MS,
    };
    rendererTargets.set(id, renderer);
    return renderer;
  } catch {
    return null;
  }
}

export async function discoverDlnaRenderers(timeoutMs = 3000): Promise<DlnaRenderer[]> {
  const locations = new Set<string>();
  const messages = [
    'urn:schemas-upnp-org:device:MediaRenderer:1',
    'urn:schemas-upnp-org:service:AVTransport:1',
    'ssdp:all',
  ].map((searchTarget) =>
    Buffer.from(
      [
        'M-SEARCH * HTTP/1.1',
        `HOST: ${SSDP_ADDRESS}:1900`,
        'MAN: "ssdp:discover"',
        'MX: 2',
        `ST: ${searchTarget}`,
        '',
        '',
      ].join('\r\n')
    )
  );

  let discovered: string[];
  try {
    discovered = await new Promise<string[]>((resolve, reject) => {
      const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      let finished = false;
      const finish = (error?: Error) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        try {
          socket.close();
        } catch {
          // The socket may not have been bound yet.
        }
        if (error) reject(error);
        else resolve([...locations]);
      };
      const timer = setTimeout(() => finish(), Math.min(Math.max(timeoutMs, 500), 5000));

      socket.on('error', (error) => finish(error));
      socket.on('message', (packet) => {
        const location = parseLocation(packet.toString('utf8'));
        if (location) locations.add(location);
      });
      socket.bind(0, () => {
        for (const message of messages) {
          socket.send(message, 1900, SSDP_ADDRESS, (error) => {
            if (error) finish(error);
          });
        }
      });
    });
  } catch (error) {
    const code =
      typeof error === 'object' && error !== null && 'code' in error
        ? String(error.code)
        : '';
    if (['EACCES', 'EADDRNOTAVAIL', 'ENETUNREACH', 'EPERM'].includes(code)) {
      throw new Error(
        'La recherche DLNA est bloquée par les permissions réseau ou le pare-feu de l’hôte PlayOn.'
      );
    }
    throw error;
  }

  const results = await Promise.all(discovered.map(readRenderer));
  const now = Date.now();
  for (const [id, renderer] of rendererTargets) {
    if (renderer.expiresAt <= now) rendererTargets.delete(id);
  }
  return results
    .filter((renderer): renderer is DlnaRendererTarget => Boolean(renderer))
    .map(({ id, name, model, host }) => ({ id, name, model, host }));
}

function xmlEscape(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function formatUpnpTime(positionSec: number): string {
  const total = Math.max(0, Math.floor(positionSec));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

async function callTransport(
  renderer: DlnaRendererTarget,
  action: string,
  argumentsXml: string
): Promise<void> {
  const serviceType = renderer.serviceType;
  const body =
    '<?xml version="1.0" encoding="utf-8"?>' +
    `<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:${action} xmlns:u="${serviceType}">${argumentsXml}</u:${action}></s:Body></s:Envelope>`;
  const response = await fetch(renderer.controlUrl, {
    method: 'POST',
    signal: AbortSignal.timeout(8000),
    headers: {
      'Content-Type': 'text/xml; charset="utf-8"',
      SOAPAction: `"${serviceType}#${action}"`,
      'User-Agent': 'PlayOn/1.1 DLNA',
    },
    body,
  });
  const responseText = await response.text();
  if (!response.ok) {
    const code = responseText.match(/<errorCode>(\d+)<\/errorCode>/i)?.[1];
    throw new Error(
      code
        ? `Le téléviseur a refusé la commande DLNA (${code}).`
        : `Le téléviseur n’a pas répondu à la commande DLNA (HTTP ${response.status}).`
    );
  }
}

function getRenderer(deviceId: string): DlnaRendererTarget {
  const renderer = rendererTargets.get(deviceId);
  if (!renderer || renderer.expiresAt <= Date.now()) {
    rendererTargets.delete(deviceId);
    throw new Error('Téléviseur introuvable. Relancez la recherche des appareils.');
  }
  renderer.expiresAt = Date.now() + RENDERER_TARGET_TTL_MS;
  return renderer;
}

export async function castToDlnaRenderer(options: {
  deviceId: string;
  mediaUrl: string;
  title: string;
  mimeType: string;
  positionSec?: number;
  status?: 'playing' | 'paused';
}): Promise<void> {
  const renderer = getRenderer(options.deviceId);
  const mediaUrl = new URL(options.mediaUrl);
  if (mediaUrl.protocol !== 'http:' && mediaUrl.protocol !== 'https:') {
    throw new Error('URL de lecture invalide.');
  }
  const mimeType = /^video\/[a-z0-9.+-]+$/i.test(options.mimeType)
    ? options.mimeType
    : 'video/mp4';
  const metadata =
    `<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/">` +
    `<item id="0" parentID="-1" restricted="1"><dc:title>${xmlEscape(options.title)}</dc:title><upnp:class>object.item.videoItem</upnp:class><res protocolInfo="http-get:*:${xmlEscape(mimeType)}:*">${xmlEscape(mediaUrl.href)}</res></item></DIDL-Lite>`;

  await callTransport(
    renderer,
    'SetAVTransportURI',
    `<InstanceID>0</InstanceID><CurrentURI>${xmlEscape(mediaUrl.href)}</CurrentURI><CurrentURIMetaData>${xmlEscape(metadata)}</CurrentURIMetaData>`
  );
  await callTransport(
    renderer,
    'Play',
    '<InstanceID>0</InstanceID><Speed>1</Speed>'
  );

  const positionSec = Math.max(0, options.positionSec || 0);
  if (positionSec > 0) {
    await new Promise((resolve) => setTimeout(resolve, 600));
    await callTransport(
      renderer,
      'Seek',
      `<InstanceID>0</InstanceID><Unit>REL_TIME</Unit><Target>${formatUpnpTime(positionSec)}</Target>`
    );
  }
  if (options.status === 'paused') {
    await callTransport(
      renderer,
      'Pause',
      '<InstanceID>0</InstanceID>'
    );
  }
}

export async function controlDlnaRenderer(options: {
  deviceId: string;
  action: 'play' | 'pause' | 'stop' | 'seek';
  positionSec?: number;
}): Promise<void> {
  const renderer = getRenderer(options.deviceId);
  if (options.action === 'seek') {
    await callTransport(
      renderer,
      'Seek',
      `<InstanceID>0</InstanceID><Unit>REL_TIME</Unit><Target>${formatUpnpTime(options.positionSec || 0)}</Target>`
    );
    return;
  }
  const action = options.action[0].toUpperCase() + options.action.slice(1);
  await callTransport(renderer, action, '<InstanceID>0</InstanceID>');
}
