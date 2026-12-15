import { useEffect, useState } from 'react';
import { formatDisplayDateTime, getLocalDateParts, isValidTimeZone } from '@shared/time';

export function useClock(timeZone: string) {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = setInterval(() => {
      setNow(new Date());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const safeTz = isValidTimeZone(timeZone) ? timeZone : 'Asia/Kolkata';
  const parts = getLocalDateParts(now, safeTz);
  const formatted = formatDisplayDateTime(now.toISOString(), safeTz);

  return {
    now,
    dateKey: parts.dateKey,
    formatted,
    timeZone: safeTz,
  };
}
