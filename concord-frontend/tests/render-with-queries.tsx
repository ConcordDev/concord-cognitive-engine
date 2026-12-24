import type { ReactElement, ReactNode } from 'react';
import { render as plain } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/** `render`, inside the query client every page has. Each call starts with an empty one. */
export function render(ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return plain(ui, { wrapper: ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider> });
}
