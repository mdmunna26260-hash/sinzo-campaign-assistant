import { unstable_rethrow } from 'next/navigation';
import type { Permission } from '@/lib/permissions';
import type { Download } from './exports';
import { requireUser, toFailure } from './guard';
import type { CurrentUser } from './session';

const escapeHtml = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** Every download goes through here: role check first, then the file or a readable message. */
export async function serveDownload(permission: Permission, work: (user: CurrentUser) => Promise<Download>): Promise<Response> {
  const user = await requireUser(permission);
  try {
    const file = await work(user);
    const plainName = file.name.replace(/[^\x20-\x7e]|["\\]/g, '_');
    return new Response(typeof file.body === 'string' ? file.body : new Uint8Array(file.body), {
      headers: {
        'Content-Type': file.type,
        'Content-Disposition': `attachment; filename="${plainName}"; filename*=UTF-8''${encodeURIComponent(file.name)}`,
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (error) {
    unstable_rethrow(error);
    const { message } = toFailure(error);
    const page = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Nothing to download</title>
<body style="font:1rem/1.5 system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1.25rem;color:#141414;background:#faf9f7">
<h1 style="font:1.5rem Georgia,serif">Nothing to download</h1><p>${escapeHtml(message)}</p><p>Go back in your browser to continue.</p></body></html>`;
    return new Response(page, { status: 409, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
  }
}
