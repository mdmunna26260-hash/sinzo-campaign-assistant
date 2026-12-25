import { z } from 'zod';

const optional = z
  .string()
  .trim()
  .transform((value) => value || undefined)
  .optional();

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  DATABASE_URL: z.string({ error: 'is missing' }).min(1, 'is missing'),
  REDIS_URL: z.string().min(1).default('redis://127.0.0.1:6379'),
  APP_SECRET: z.string({ error: 'is missing' }).min(32, 'needs at least 32 characters'),

  /** Sites allowed to show this app in a frame. Leave empty in production. */
  EMBED_ORIGINS: optional,

  /** Set to "true" only for plain http:// deployments (an IP address, no TLS). */
  ALLOW_PLAIN_HTTP: optional,

  WHATSAPP_PROVIDER: z.enum(['manual', 'cloud_api'], { error: 'must be "manual" or "cloud_api"' }).default('manual'),
  /** Only the sandbox exists. Anything else stops the app from starting. */
  WHATSAPP_CLOUD_MODE: z.enum(['sandbox'], { error: 'must be "sandbox". Live sending is not part of this build' }).default('sandbox'),
  WHATSAPP_CLOUD_PHONE_NUMBER_ID: optional,
  WHATSAPP_CLOUD_ACCESS_TOKEN: optional,
  /** Names of templates Meta approved, separated by commas. */
  WHATSAPP_CLOUD_APPROVED_TEMPLATES: optional,
  /** Where the worker keeps the keys of linked accounts. */
  WHATSAPP_DATA_DIR: optional,
});

export type Env = z.infer<typeof schema>;

export function parseEnv(source: Record<string, string | undefined>): Env {
  // Docker Compose passes unset variables as empty strings.
  const filled = Object.fromEntries(Object.entries(source).filter(([, value]) => value !== ''));
  const result = schema.safeParse(filled);
  if (result.success) return result.data;
  const problems = result.error.issues.map((issue) => `  ${issue.path.join('.')} ${issue.message}`);
  throw new Error(`Check your .env file:\n${problems.join('\n')}`);
}

let cached: Env | undefined;

/** Read on first use, so `next build` works without secrets. */
export function env(): Env {
  cached ??= parseEnv(process.env);
  return cached;
}
