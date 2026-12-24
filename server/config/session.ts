import {
  defineAppConfig,
  envString,
  type AppConfigFactory,
} from '@nocobase/app-server/config';
import type { AppSessionConfigInput } from '@nocobase/app-server/session';
import {
  createAppCookieScope,
  normalizeBasePath,
} from '@nocobase/app-server/support';

const session: AppConfigFactory<AppSessionConfigInput> = defineAppConfig({
  env: {
    SESSION_SECRET: envString('secret', {
      description:
        'The legacy session signing secret; keys are derived from SECRETS_KEYS when it is set.',
      secret: true,
      generate: 'secret',
    }),
  },
  defaults: ({ paths, env, routing }) => {
    const storeName =
      env.SESSION_STORE === 'redis' || env.SESSION_STORE === 'fs'
        ? env.SESSION_STORE
        : 'memory';
    return {
      enabled: true,
      default: storeName,
      cookie: {
        name: `nocobase_session_${createAppCookieScope(routing.publicBasePath)}`,
        // A distinct name also keeps a child application from reading a parent's cookie sent under an overlapping path.
        path: normalizeBasePath(routing.publicBasePath) || '/',
        secure:
          env.NODE_ENV === 'production' &&
          env.SESSION_COOKIE_SECURE !== 'false',
        httpOnly: true,
        sameSite: 'lax' as const,
        partitioned: false,
        expireOnClose: false,
      },
      lifetime: {
        absolute: '2h',
        rolling: true,
      },
      previousSecrets: [],
      gcLottery: { hits: 2, total: 100 },
      stores: {
        memory: {
          driver: 'memory',
          base: 'nocobase:session:',
        },
        fs: {
          driver: 'fs',
          base: paths.storage('sessions'),
        },
        redis: {
          driver: 'redis',
          host: env.SESSION_REDIS_HOST || '127.0.0.1',
          port: Number(env.SESSION_REDIS_PORT || 6379),
          db: Number(env.SESSION_REDIS_DB || 0),
          ...(env.SESSION_REDIS_PASSWORD
            ? { password: env.SESSION_REDIS_PASSWORD }
            : {}),
          base: 'nocobase:session:',
          tls: env.SESSION_REDIS_TLS === 'true',
        },
        null: { driver: 'null' },
      },
    };
  },
});

export default session;
