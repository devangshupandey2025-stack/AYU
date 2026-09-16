import { useAuth } from '@clerk/react';
import { useCallback } from 'react';

/**
 * Session token accessor for the Worker API.
 *
 * Clerk's `getToken` can reject when the session has expired or the network is
 * unavailable. Callers want an optional token, not an exception, so a failure
 * resolves to null and the request proceeds unauthenticated — which the Worker
 * then answers with a 401, which is the honest outcome.
 */
export function useApiToken(): () => Promise<string | null> {
  const { getToken } = useAuth();

  return useCallback(async () => {
    try {
      return await getToken();
    } catch {
      return null;
    }
  }, [getToken]);
}
