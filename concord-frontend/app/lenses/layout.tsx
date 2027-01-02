import AppRootLayout from '@/components/shell/AppRootLayout';
import { LensChrome } from '@/components/lens/LensChrome';
import '@/app/workspace-transition.css';

export { generateMetadata, viewport } from '@/components/shell/AppRootLayout';

/**
 * Root layout for the lenses segment (multiple root layouts): the
 * dynamic app shell around the lens chrome. Lens-to-lens navigation
 * stays client-side under this one root.
 */
export default function LensRootLayout({ children }: { children: React.ReactNode }) {
  return (
    <AppRootLayout>
      <LensChrome>{children}</LensChrome>
    </AppRootLayout>
  );
}
