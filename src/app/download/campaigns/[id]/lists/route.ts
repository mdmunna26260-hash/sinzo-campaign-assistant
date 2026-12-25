import type { NextRequest } from 'next/server';
import { serveDownload } from '@/server/download';
import { exportCampaignLists } from '@/server/exports';

/** Whoever sends needs the worksheet, so the bar is the same as for sending. */
export const GET = (request: NextRequest, { params }: { params: Promise<{ id: string }> }) =>
  serveDownload('tasks.update', async (user) => exportCampaignLists(user, (await params).id));
