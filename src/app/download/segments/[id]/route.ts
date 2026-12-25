import type { NextRequest } from 'next/server';
import { oneOf, param } from '@/server/form';
import { serveDownload } from '@/server/download';
import { exportSegment, SEGMENT_FORMATS, type SegmentFormat } from '@/server/exports';

export const GET = (request: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const query = Object.fromEntries(request.nextUrl.searchParams);
  const format = (oneOf(param(query.format), SEGMENT_FORMATS, 'numbers') ?? 'numbers') as SegmentFormat;
  const onlyUnsaved = param(query.onlyUnsaved) === '1';
  return serveDownload('contacts.export', async (user) => exportSegment(user, (await params).id, format, onlyUnsaved));
};
