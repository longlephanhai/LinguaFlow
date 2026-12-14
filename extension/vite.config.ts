import { defineConfig, loadEnv, type Plugin } from 'vite';
import { existsSync, readFileSync, writeFileSync } from 'fs';
import { resolve } from 'path';

export function injectApiHostPermission<T extends { host_permissions?: string[] }>(
  manifest: T,
  apiUrl?: string,
): T {
  const trimmed = apiUrl?.trim();
  if (!trimmed) {
    return manifest;
  }

  const parsed = new URL(trimmed);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`Invalid VITE_API_URL protocol "${parsed.protocol}"; expected http: or https:`);
  }
  const originPattern = `${parsed.origin}/*`;
  const existing = Array.isArray(manifest.host_permissions) ? manifest.host_permissions : [];

  return {
    ...manifest,
    host_permissions: Array.from(new Set([...existing, originPattern])),
  };
}

function manifestHostPermissionsPlugin(apiUrl?: string): Plugin {
  let outDir = resolve(__dirname, 'dist');

  return {
    name: 'linguaflow-manifest-host-permissions',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      if (!apiUrl?.trim()) {
        return;
      }

      const manifestPath = resolve(outDir, 'manifest.json');
      if (!existsSync(manifestPath)) {
        return;
      }

      const manifest = JSON.parse(readFileSync(manifestPath, 'utf-8')) as {
        host_permissions?: string[];
      };
      const updated = injectApiHostPermission(manifest, apiUrl);
      writeFileSync(manifestPath, `${JSON.stringify(updated, null, 2)}\n`, 'utf-8');
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, __dirname, '');
  const apiUrl = env.VITE_API_URL || process.env.VITE_API_URL;

  return {
    plugins: [manifestHostPermissionsPlugin(apiUrl)],
    build: {
      outDir: 'dist',
      emptyOutDir: true,
      rollupOptions: {
        input: {
          popup: resolve(__dirname, 'popup.html'),
          background: resolve(__dirname, 'src/background.ts'),
          content: resolve(__dirname, 'src/content.ts'),
        },
        output: {
          entryFileNames: (chunkInfo) => {
            if (chunkInfo.name === 'background' || chunkInfo.name === 'content') {
              return '[name].js';
            }
            return 'assets/[name]-[hash].js';
          },
          chunkFileNames: 'assets/[name]-[hash].js',
          assetFileNames: (assetInfo) => {
            if (assetInfo.name === 'content.css') {
              return 'content.css';
            }
            return 'assets/[name]-[hash].[ext]';
          },
        },
      },
    },
  };
});
