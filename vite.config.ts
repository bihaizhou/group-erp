import { createAppViteConfig } from '@nocobase/dev-config/vite/app';
import { loadAppVitePlugins } from '@nocobase/dev-config/vite/plugins';
import path from 'path';
import type { Plugin } from 'vite';
import {
  createDevClientConfigPlugin,
  createDevProxy,
} from '@nocobase/app-cli/dev/proxy';

const pluginLocaleChunks: Plugin = {
  name: 'group-erp-plugin-locales',
  apply: 'build',
  outputOptions(output) {
    if (
      output.format !== 'es' ||
      output.inlineDynamicImports ||
      output.manualChunks
    )
      return;
    return {
      ...output,
      // Keep languages lazy, but share a request across the enabled plugins
      // and their nested translations. Single-file builds cannot split chunks.
      onlyExplicitManualChunks: true,
      manualChunks(id: string) {
        const normalized = id.replaceAll('\\', '/');
        if (!normalized.includes('/@nocobase/app-plugin-')) return;
        const locale = /\/locales\/(?:[^/]+\.)?(zh-CN|en-US)\.[jt]s$/.exec(
          normalized,
        );
        if (locale) return `plugin-locales-${locale[1]}`;
      },
    };
  },
};

const numberFromEnv = (value: string | undefined): number | undefined => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
};

// https://vite.dev/config/
export default createAppViteConfig(async (environment) => {
  const command = environment.command;
  // Configuration is loaded by the application runtime. Vite should only
  // consume the environment explicitly supplied by the invoking process;
  // reading .env here would make the client and server use different paths.
  const env = process.env;
  // `pnpm dev` passes the mount path it resolved; the preset serves from it, and a build does not depend on one.
  const appBase = env.APP_BASE_PATH ?? '';
  const devClientConfig =
    command === 'serve'
      ? createDevClientConfigPlugin(appBase, env.PROXY_TARGET_URL)
      : undefined;
  const viteHmrHost = env.APP_VITE_HMR_HOST;
  const viteDevPort = numberFromEnv(env.APP_VITE_DEV_PORT) ?? 5173;
  const devProxy =
    command === 'serve'
      ? createDevProxy(appBase, env.PROXY_TARGET_URL)
      : undefined;
  if (devProxy) {
    // The official proxy maps API/WebSocket paths only. These application-owned
    // private streams live outside /api; retain its cookie, mount-path and
    // browser-origin adaptation instead of sending file fetches to Vite's HTML.
    const httpProxy = Object.values(devProxy).find((options) => !options.ws);
    if (httpProxy) {
      const prefix = appBase
        .replace(/\/+$/u, '')
        .replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
      devProxy[
        `^${prefix}/uploads/(?:supplyChainFiles|peoplePhotos)(?=/|\\?|$)`
      ] = { ...httpProxy };
    }
  }

  return {
    root: __dirname,
    ...(command === 'build' ? { base: env.CDN_BASE_URL?.trim() || './' } : {}),
    plugins: [
      pluginLocaleChunks,
      ...(await loadAppVitePlugins({ appRoot: __dirname, environment })),
      ...(devClientConfig ? [devClientConfig] : []),
    ],
    server: {
      proxy: devProxy,
      watch: {
        ignored: [
          '**/storage/**',
          // Vite only excludes dist/client automatically. The server build and
          // vendored packages also live in dist and can exhaust file watchers.
          // Scope this to the app so linked dependencies still receive HMR.
          (filePath: string) => {
            const relativePath = path.relative(__dirname, filePath);
            return (
              relativePath === 'dist' ||
              relativePath.startsWith(`dist${path.sep}`)
            );
          },
        ],
      },
      ...(command === 'serve'
        ? {
            hmr: {
              ...(viteHmrHost ? { host: viteHmrHost } : {}),
              clientPort: viteDevPort,
            },
          }
        : {}),
    },
    resolve: {
      dedupe: ['react', 'react-dom', 'react-router'],
    },
  };
});
