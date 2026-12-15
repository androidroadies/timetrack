import { useEffect, useState } from 'react';
import type { ThemePreference } from '@shared/types';

export function useTheme(preference: ThemePreference) {
  const [resolvedDark, setResolvedDark] = useState(false);

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');

    const applyTheme = () => {
      const isDark =
        preference === 'dark' || (preference === 'system' && media.matches);
      document.documentElement.classList.toggle('dark', isDark);
      setResolvedDark(isDark);
    };

    applyTheme();
    media.addEventListener('change', applyTheme);
    return () => media.removeEventListener('change', applyTheme);
  }, [preference]);

  return resolvedDark;
}
