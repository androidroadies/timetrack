export function loginErrorMessage(message: string): string {
  const detail = message.replace(/^Error invoking remote method 'supabase:[^']+': (?:Error: )?/, '');
  if (/^invalid (?:email or password|credentials)\.?$/i.test(detail)) {
    return 'Incorrect email or password. Check your details and try again.';
  }
  if (/^(?:failed to fetch|fetch failed)$/i.test(detail)) {
    return 'Unable to connect. Check your internet connection and try again.';
  }
  return detail;
}
