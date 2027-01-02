export type InstallPlatform =
  | 'ios-safari'
  | 'ios-other'
  | 'desktop-safari'
  | 'desktop-firefox'
  | 'chromium'
  | 'other';

export interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

type InstallEnvironment = {
  userAgent: string;
  platform: string;
  maxTouchPoints: number;
};

export function detectInstallPlatform({
  userAgent,
  platform,
  maxTouchPoints,
}: InstallEnvironment): InstallPlatform {
  const ua = userAgent.toLowerCase();
  const ios =
    /iphone|ipad|ipod/.test(ua) ||
    (platform.toLowerCase() === 'macintel' && maxTouchPoints > 1);
  if (ios) {
    const safari =
      /safari/.test(ua) &&
      !/(crios|fxios|edgios|opios|chrome)/.test(ua);
    return safari ? 'ios-safari' : 'ios-other';
  }
  if (/firefox|fxios/.test(ua)) return 'desktop-firefox';
  if (/safari/.test(ua) && !/(chrome|chromium|crios|edg|opr)/.test(ua)) {
    return 'desktop-safari';
  }
  if (/(chrome|chromium|edg|opr)/.test(ua)) return 'chromium';
  return 'other';
}

export function detectBrowserInstallPlatform(
  navigatorValue: Navigator = navigator,
): InstallPlatform {
  return detectInstallPlatform({
    userAgent: navigatorValue.userAgent,
    platform: navigatorValue.platform,
    maxTouchPoints: navigatorValue.maxTouchPoints || 0,
  });
}

export function isInstalledPwa(
  windowValue: Window = window,
  navigatorValue: Navigator = navigator,
): boolean {
  const safariNavigator = navigatorValue as Navigator & { standalone?: boolean };
  return (
    safariNavigator.standalone === true ||
    windowValue.matchMedia('(display-mode: standalone)').matches ||
    windowValue.matchMedia('(display-mode: minimal-ui)').matches
  );
}
