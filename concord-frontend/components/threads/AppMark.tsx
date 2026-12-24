import { LensIdentityMark } from '@/components/hub/LensIdentityCard';
import { resolveApp, useAppDirectory } from '@/lib/shell/app-directory';
import { APP_ICONS } from '@/lib/shell/app-icons';

/** The hue of an app's icon, which its part of a thread is drawn in. */
export const hueOf = (app: string) => APP_ICONS[app]?.[1] ?? 255;

export function AppMark({ app, size = 40 }: { app: string; size?: number }) {
  const entry = resolveApp(app, useAppDirectory());
  return entry ? <LensIdentityMark lens={entry} size={size} /> : <span style={{ width: size, height: size }} />;
}
