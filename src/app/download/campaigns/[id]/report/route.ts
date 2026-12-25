import type { NextRequest } from 'next/server';
import { serveDownload } from '@/server/download';
import { exportCampaignReport } from '@/server/exports';

export const GET = (request: NextRequest, { params }: { params: Promise<{ id: string }> }) =>
  serveDownload('campaigns.manage', async (user) => exportCampaignReport(user, (await params).id));
