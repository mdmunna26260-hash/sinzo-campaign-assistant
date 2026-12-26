import { Queue, type ConnectionOptions } from 'bullmq';
import { env } from './env';
import { UserError } from './errors';
import { log } from './log';

/** Job data holds ids only. Customer details stay in Postgres. */
export type JobData = { 'feed-sync': { runId: string; startedById: string | null; startedByName: string }; 'feed-check': undefined; reminders: undefined; 'clean-up': undefined; 'auto-send': undefined; 'send-chat': { messageId: string } };
export type JobName = keyof JobData;

export const QUEUE_NAME = 'sinzo-jobs';

const store = globalThis as typeof globalThis & { sinzoQueue?: Queue };

/** For the web app: gives up quickly when Redis is down, so no page hangs. */
function webQueue(): Queue {
  if (!store.sinzoQueue) {
    const connection: ConnectionOptions = { url: env().REDIS_URL, maxRetriesPerRequest: 1, connectTimeout: 3000, enableOfflineQueue: false };
    store.sinzoQueue = new Queue(QUEUE_NAME, { connection, skipWaitingForReady: true });
    let reported = false;
    store.sinzoQueue.on('error', (error) => {
      // ioredis repeats this every few seconds while Redis is down.
      if (!reported) log.error('redis_unavailable', error);
      reported = true;
    });
  }
  return store.sinzoQueue;
}

function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Redis did not answer in time')), ms);
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

export async function addFeedSync(data: JobData['feed-sync']): Promise<void> {
  try {
    const queue = webQueue();
    await within(queue.waitUntilReady(), 3000);
    await within(queue.add('feed-sync' satisfies JobName, data, { removeOnComplete: true, removeOnFail: 50 }), 3000);
  } catch (error) {
    log.error('enqueue_failed', error);
    throw new UserError('The background service cannot be reached, so the update did not start. Check that Redis is running.');
  }
}

export type WorkerState = 'running' | 'stopped' | 'no-redis';

/** Whether something is there to run scheduled jobs. */
export async function workerState(): Promise<WorkerState> {
  try {
    const queue = webQueue();
    await within(queue.waitUntilReady(), 2000);
    return (await within(queue.getWorkersCount(), 2000)) > 0 ? 'running' : 'stopped';
  } catch {
    return 'no-redis';
  }
}

export async function addSendChat(data: JobData['send-chat']): Promise<void> {
  try {
    const queue = webQueue();
    await within(queue.waitUntilReady(), 3000);
    await within(queue.add('send-chat', data, { removeOnComplete: true, removeOnFail: 50 }), 3000);
  } catch (error) {
    log.error('enqueue_chat_failed', error);
    throw new UserError('Could not send message, background service is down.');
  }
}
