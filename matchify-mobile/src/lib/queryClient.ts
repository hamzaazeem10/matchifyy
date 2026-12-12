import { QueryClient } from '@tanstack/react-query';
import { ApiError } from '@/api/http';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      // Trying again helps with a bad connection or a server hiccup, never with "not found" or "not allowed".
      retry: (count, error) => count < 2 && error instanceof ApiError && (error.offline || error.status >= 500),
    },
    mutations: { retry: false },
  },
});
