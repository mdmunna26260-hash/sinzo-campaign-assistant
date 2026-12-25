import type { NextRequest } from 'next/server';
import { readContactFilter } from '@/server/contacts';
import { serveDownload } from '@/server/download';
import { exportContacts } from '@/server/exports';

export const GET = (request: NextRequest) =>
  serveDownload('contacts.export', (user) => exportContacts(user, readContactFilter(Object.fromEntries(request.nextUrl.searchParams))));
