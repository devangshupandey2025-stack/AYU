import { useCallback } from 'react';

export function useApiToken(): () => Promise<string | null> {
  return useCallback(async () => null, []);
}
