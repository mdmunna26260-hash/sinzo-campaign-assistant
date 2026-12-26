'use server';

import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { db } from '@/server/db';
import { requireUser } from '@/server/guard';
import { addSendChat } from '@/server/queue';

export async function sendChatMessage(contactId: string, data: FormData) {
  await requireUser();
  const text = data.get('text') as string;
  const file = data.get('file') as File | null;
  
  let mediaUrl = null;
  if (file && file.size > 0) {
    const bytes = await file.arrayBuffer();
    const buffer = Buffer.from(bytes);
    const filename = Date.now() + '-' + file.name.replace(/[^a-zA-Z0-9.]/g, '_');
    const uploadDir = path.join(process.cwd(), 'public/uploads');
    await mkdir(uploadDir, { recursive: true });
    await writeFile(path.join(uploadDir, filename), buffer);
    mediaUrl = '/uploads/' + filename;
  }
  
  if (!text && !mediaUrl) {
    throw new Error('Message or file is required');
  }

  // Pick an account (use the last one they chatted with, or the first linked one)
  let accountId = null;
  const lastMsg = await db.chatMessage.findFirst({
    where: { contactId, accountId: { not: null } },
    orderBy: { createdAt: 'desc' },
  });
  if (lastMsg) {
    accountId = lastMsg.accountId;
  } else {
    const acc = await db.whatsAppAccount.findFirst({ where: { status: 'LINKED' } });
    if (!acc) throw new Error('No WhatsApp account linked');
    accountId = acc.id;
  }

  const msg = await db.chatMessage.create({
    data: {
      contactId,
      direction: 'OUTBOUND',
      text: text || null,
      mediaUrl,
      accountId,
      isRead: true,
    }
  });

  await addSendChat({ messageId: msg.id });

  return { success: true };
}
