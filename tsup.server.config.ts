import { defineConfig } from 'tsup';
import path from 'node:path';

export default defineConfig({
  entry: {
    index: 'server/index.ts',
    bootstrap: 'server/bootstrap.ts',
    'check-aws': 'server/checkAws.ts',
  },
  format: ['cjs'],
  outDir: 'server/dist',
  outExtension: () => ({ js: '.cjs' }),
  platform: 'node',
  target: 'node22',
  sourcemap: true,
  clean: true,
  splitting: false,
  bundle: true,
  external: [
    'mysql2',
    'mysql2/promise',
    '@aws-sdk/client-s3',
    '@aws-sdk/s3-request-presigner',
  ],
  esbuildOptions(options) {
    options.alias = {
      ...(options.alias || {}),
      'npm:@supabase/supabase-js@2': path.resolve(process.cwd(), 'server/supabaseStub.ts'),
    };
  },
});
