import { useEffect, useState } from 'react';

/**
 * Debounces a rapidly changing value (such as a search query) so API calls
 * only fire after the user pauses typing.
 */
export function useDebounce<T>(value: T, delayMs = 250): T {
  const [debounced, setDebounced] = useState(value);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);

  return debounced;
}
