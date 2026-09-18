import { QueryClient } from '@tanstack/react-query';

// Shared singleton, not created inline in app/_layout.tsx -- businessStore.ts
// (switchActive) and app/index.tsx both need to call queryClient.fetchQuery
// themselves (to prefetch the ledger as part of the loading-screen buffer,
// see ledgerQuery.ts's prefetchLedger), and neither is a place a hook like
// useQueryClient() can be called from -- a store action isn't a component,
// and index.tsx needs the client before QueryClientProvider even renders.
export const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1 } },
});
