// Stub replacing `npm:@supabase/supabase-js@2` when bundling for Plesk Node.js / MariaDB mode.
export function createClient(): never {
  throw new Error('Supabase client is disabled in Plesk MariaDB mode.');
}
