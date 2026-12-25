process.env.APP_SECRET ??= 'test-secret-that-is-long-enough-to-pass-0123456789';
process.env.REDIS_URL ??= 'redis://127.0.0.1:6379/15';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:5432/sinzo_test';
