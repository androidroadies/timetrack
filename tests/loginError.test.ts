import { expect, it } from 'vitest';
import { loginErrorMessage } from '@shared/loginError';

const prefix = "Error invoking remote method 'supabase:login': Error: ";

it.each(['Invalid email or password', prefix + 'Invalid email or password', prefix + 'Invalid credentials.'])(
  'explains rejected credentials for %s',
  message => {
    expect(loginErrorMessage(message)).toBe('Incorrect email or password. Check your details and try again.');
  },
);

it('keeps rate limits and network failures distinct from invalid credentials', () => {
  const limit = 'Too many attempts. Try again in 15 minutes.';
  expect(loginErrorMessage(prefix + limit)).toBe(limit);
  expect(loginErrorMessage(prefix + 'fetch failed')).toContain('Unable to connect');
  expect(loginErrorMessage('Failed to fetch')).toContain('Unable to connect');
});
