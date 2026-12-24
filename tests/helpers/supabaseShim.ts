// Test-only shim so Vitest (Node) can import Deno Edge Function modules that statically import npm:@supabase/supabase-js@2.
// Deno uses the real npm:@supabase/supabase-js@2 package at runtime.
export function createClient() {
  throw new Error('createClient should not be called directly in unit tests; pass a mock db to createAdminApiHandler.');
}
export type SupabaseClient = unknown;
