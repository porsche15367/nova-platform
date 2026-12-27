import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.string().default('development'),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().default('redis://localhost:6379'),
  PORT: z.coerce.number().default(4000),
  WEB_ORIGIN: z.string().default('http://localhost:3000'),
  RUN_WORKER: z
    .string()
    .default('false')
    .transform((v) => v === 'true' || v === '1'),
  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
  STORAGE_DIR: z.string().default('./storage'),
  /** Where backups go with local storage. */
  BACKUP_DIR: z.string().default('./storage-backup'),
  S3_ENDPOINT: z.string().optional(),
  S3_REGION: z.string().default('auto'),
  S3_BUCKET: z.string().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  /** A second bucket for backups, so losing the first doesn't lose both. Without it, contract pages get no second copy. */
  BACKUP_S3_ENDPOINT: z.string().optional(),
  BACKUP_S3_REGION: z.string().default('auto'),
  BACKUP_S3_BUCKET: z.string().optional(),
  BACKUP_S3_ACCESS_KEY_ID: z.string().optional(),
  BACKUP_S3_SECRET_ACCESS_KEY: z.string().optional(),
  APP_SECRET: z.string().min(16).default('dev-only-secret-change-me'),
  /** A sign-in lasts this long after it was last used. */
  SESSION_DAYS: z.coerce.number().default(7),
  /** And never longer than this in total: after it, the person signs in again. */
  SESSION_MAX_DAYS: z.coerce.number().default(30),
  /**
   * Requests a minute per sign-in (or per address before sign-in). Changes (POST, PUT, PATCH, DELETE) get a fifth of it.
   * 0 turns the limit off. Default: 600, and off in tests.
   */
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(0).optional(),
  /** Error tracking (Sentry). Off while empty. */
  SENTRY_DSN: z.string().optional(),
  /** Shown on each error, so the test site and production stay apart. Railway names its environments itself. */
  SENTRY_ENVIRONMENT: z.string().default(process.env.RAILWAY_ENVIRONMENT_NAME ?? process.env.NODE_ENV ?? 'development'),
  /** Nightly database backups by the worker. On in production builds, off in development and tests. */
  BACKUP_ENABLED: z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === '' ? process.env.NODE_ENV === 'production' : v === 'true' || v === '1')),
  BACKUP_KEEP_DAYS: z.coerce.number().int().min(7).default(30),
  /** Business time zone for "today" and "this week" in performance. */
  BUSINESS_TZ: z.string().default('Africa/Cairo'),
  /** Phone push notifications through Expo's push service. Off in tests. */
  PUSH_ENABLED: z
    .string()
    .optional()
    .transform((v) => (v === undefined ? process.env.NODE_ENV !== 'test' : v === 'true' || v === '1')),
  /** Only needed if "enhanced push security" is turned on for the Expo project. */
  EXPO_ACCESS_TOKEN: z.string().optional(),
});

export type Env = z.infer<typeof schema>;

let cached: Env | null = null;
export function env(): Env {
  if (!cached) {
    const parsed = schema.safeParse(process.env);
    if (!parsed.success) {
      throw new Error('Invalid environment: ' + parsed.error.issues.map((i) => i.path.join('.')).join(', '));
    }
    if (parsed.data.NODE_ENV === 'production' && parsed.data.APP_SECRET === 'dev-only-secret-change-me') {
      throw new Error('APP_SECRET must be set in production');
    }
    if (parsed.data.BACKUP_S3_BUCKET && parsed.data.BACKUP_S3_BUCKET === parsed.data.S3_BUCKET) {
      throw new Error('BACKUP_S3_BUCKET must be a different bucket from S3_BUCKET');
    }
    cached = parsed.data;
  }
  return cached;
}

export function resetEnvForTests() {
  cached = null;
}
