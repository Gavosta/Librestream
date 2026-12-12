export function isIOSDevice(
  userAgent: string,
  platform: string,
  maxTouchPoints: number,
  nativePlatform?: string | null
): boolean {
  const isIPadOS = platform === 'MacIntel' && maxTouchPoints > 1;
  return nativePlatform === 'ios' || /iPhone|iPad|iPod/i.test(userAgent) || isIPadOS;
}

export function isMacDesktopDevice(
  userAgent: string,
  platform: string,
  maxTouchPoints: number
): boolean {
  return (
    /Macintosh|Mac OS X/i.test(userAgent) &&
    !isIOSDevice(userAgent, platform, maxTouchPoints)
  );
}
