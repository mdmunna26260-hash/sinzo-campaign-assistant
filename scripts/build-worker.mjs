import { build } from 'esbuild';

/**
 * Bundles the worker and the admin command into single files, so the production
 * image needs no extra node_modules. Optional packages that are never used here
 * stay out.
 */
await build({
  entryPoints: { worker: 'src/worker/index.ts', 'create-admin': 'scripts/create-admin.ts' },
  outdir: 'dist',
  outExtension: { '.js': '.mjs' },
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'esm',
  // Baileys loads files from disk at runtime and must stay unpacked.
  external: ['pg-native', 'redis', 'bullmq-otel', '@whiskeysockets/baileys'],
  // Some dependencies are CommonJS and call require().
  banner: { js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);" },
  logLevel: 'warning',
});
console.log('Built dist/worker.mjs and dist/create-admin.mjs');
