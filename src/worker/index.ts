import { existsSync } from 'node:fs';
import { Queue, Worker, type ConnectionOptions, type Job } from 'bullmq';
import { SYSTEM } from '@/server/actor';
import { db } from '@/server/db';
import { env } from '@/server/env';
import { log } from '@/server/log';
import { isFeedDue, startFeedRun, syncFeed } from '@/server/product-feed';
import { QUEUE_NAME, type JobData, type JobName } from '@/server/queue';
import { createReminders } from '@/server/reminders';
import { cleanUp } from '@/server/retention';
import { getSettings } from '@/server/settings';
import { applyAck, autoSendTick } from '@/server/whatsapp/send';
import { createSessionManager } from '@/server/whatsapp/sessions';

/** Set once the sockets are up, so the auto-send job can hand messages over. */
let manager: ReturnType<typeof createSessionManager> | null = null;

/** Runs scheduled work and the linked WhatsApp accounts next to the web app. */
const jobs: { [Name in JobName]: (data: JobData[Name]) => Promise<Record<string, number | string> | void> } = {
  'feed-sync': async ({ runId, startedById, startedByName }) => syncFeed({ id: startedById, name: startedByName, role: 'ADMIN' }, runId, 'MANUAL'),
  'feed-check': async () => {
    if (await isFeedDue()) await syncFeed(SYSTEM, await startFeedRun(SYSTEM, 'SCHEDULED'), 'SCHEDULED');
  },
  reminders: async () => ({ created: await createReminders() }),
  'clean-up': async () => cleanUp(),
  // Sends what the auto-send campaigns are waiting to send, at the pace the
  // settings allow. A pass that finds nothing to do costs one query.
  'auto-send': async () => {
    const sockets = manager;
    if (!sockets) return;
    const result = await autoSendTick((accountId, message) => sockets.send(accountId, message));
    return { sent: result.sent, failed: result.failed, waiting: result.waiting, paused: result.paused ?? 'no' };
  },
};

const run = async (job: Job) => {
  const work = jobs[job.name as JobName] as ((data: unknown) => Promise<Record<string, number | string> | void>) | undefined;
  if (!work) throw new Error('Unknown job');
  const started = Date.now();
  const result = await work(job.data);
  log.info('job_done', { job: job.name, ms: Date.now() - started, ...result });
};

async function start() {
  // Docker passes the settings itself. Outside Docker they come from .env.
  if (existsSync('.env')) process.loadEnvFile('.env');
  const connection: ConnectionOptions = { url: env().REDIS_URL, maxRetriesPerRequest: null };
  const { timezone: tz } = await getSettings();

  const queue = new Queue(QUEUE_NAME, { connection });
  const worker = new Worker(QUEUE_NAME, run, { connection, concurrency: 1 });
  queue.on('error', (error) => log.error('redis_unavailable', error));
  worker.on('error', (error) => log.error('redis_unavailable', error));
  worker.on('failed', (job, error) => log.error('job_failed', error, { job: job?.name }));

  const again = { attempts: 3, backoff: { type: 'exponential', delay: 60_000 }, removeOnComplete: 20, removeOnFail: 50 } as const;
  await queue.upsertJobScheduler('reminders', { pattern: '0 8 * * *', tz }, { name: 'reminders', opts: again });
  await queue.upsertJobScheduler('clean-up', { pattern: '30 3 * * *', tz }, { name: 'clean-up', opts: again });
  await queue.upsertJobScheduler('feed-check', { every: 10 * 60_000 }, { name: 'feed-check', opts: { ...again, attempts: 1 } });
  // Every 30 seconds; the gap between two messages is the real limit.
  await queue.upsertJobScheduler('auto-send', { every: 30_000 }, { name: 'auto-send', opts: { ...again, attempts: 1 } });
  // The server may have been off this morning. Reminders repeat safely.
  await queue.add('reminders' satisfies JobName, undefined, again);
  manager = createSessionManager(undefined, {
    // Delivery and read reports come back on the socket that sent the message.
    onAck: (externalId, state) => applyAck(externalId, state).then(() => undefined),
  });
  manager.start();
  log.info('worker_started', { timezone: tz });

  const stop = async (signal: string) => {
    log.info('worker_stopping', { signal });
    await manager?.stop();
    // Lets a running job finish first.
    await worker.close();
    await queue.close();
    await db.$disconnect();
    process.exit(0);
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}

start().catch((error: unknown) => {
  log.error('worker_failed_to_start', error);
  // Setup problems are safe to show and need to be seen.
  if (error instanceof Error && error.message.startsWith('Check your .env')) console.error(error.message);
  process.exit(1);
});
