import { describe, expect, test } from 'vitest';
import { parseEnv } from '@/server/env';

const base = { DATABASE_URL: 'postgresql://u:p@localhost:5432/sinzo', APP_SECRET: 'x'.repeat(40) };

describe('environment', () => {
  test('production defaults keep cookies secure', () => {
    const env = parseEnv({ ...base, NODE_ENV: 'production' });
    expect(env.ALLOW_PLAIN_HTTP).toBeUndefined();
    expect(env.EMBED_ORIGINS).toBeUndefined();
  });

  test('ALLOW_PLAIN_HTTP passes through for an IP-only http deployment', () => {
    expect(parseEnv({ ...base, ALLOW_PLAIN_HTTP: 'true' }).ALLOW_PLAIN_HTTP).toBe('true');
    // Docker Compose passes unset variables as empty strings.
    expect(parseEnv({ ...base, ALLOW_PLAIN_HTTP: '' }).ALLOW_PLAIN_HTTP).toBeUndefined();
  });

  test('missing secrets are reported with their names', () => {
    expect(() => parseEnv({})).toThrow(/DATABASE_URL/);
    expect(() => parseEnv({})).toThrow(/APP_SECRET/);
  });
});
