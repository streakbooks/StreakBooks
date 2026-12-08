/**
 * Browser network failures ("Failed to fetch", "Load failed", "NetworkError…") happen before the
 * server answers, so a read can be retried safely. Server errors and permission errors are not
 * network failures and are never retried here.
 */
export function isNetworkFailure(error: unknown): boolean {
  if (!(error instanceof TypeError)) return false;
  return /failed to fetch|load failed|networkerror|network request failed/i.test(error.message);
}

/** React Query retry policy for safe reads: up to two retries, network failures only. */
export function retryNetworkFailures(failureCount: number, error: unknown): boolean {
  return failureCount < 2 && isNetworkFailure(error);
}

/** Runs a safe, read-only request again once if the browser could not reach the server. */
export async function withNetworkRetry<T>(request: () => Promise<T>): Promise<T> {
  try {
    return await request();
  } catch (error) {
    if (!isNetworkFailure(error)) throw error;
    await new Promise((resolve) => setTimeout(resolve, 600));
    return request();
  }
}
