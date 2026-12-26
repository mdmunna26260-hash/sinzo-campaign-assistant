import { PageHeader } from '@/components/ui';
import { db } from '@/server/db';
import { requireUser } from '@/server/guard';

export default async function InboxPage() {
  await requireUser();

  // Group messages by contact to show conversations
  
  const user = await requireUser();

  const allMessages = await db.chatMessage.findMany({
    orderBy: { createdAt: 'desc' },
    include: { contact: { include: { assignedTo: true } } },
    take: 500,
  });

  const uniqueConversations: any[] = [];
  const seenContacts = new Set();
  
  for (const msg of allMessages) {
    if (!seenContacts.has(msg.contactId)) {
      seenContacts.add(msg.contactId);
      uniqueConversations.push(msg);
    }
  }

  // Filter for 'my chats' vs 'all' could be done via URL param, for now just show all but highlight ours

  // const messages = await db.chatMessage.findMany({
    // take: 100,
  // });

  return (
    <div className="flex flex-col gap-6 p-6">
      <PageHeader title="Inbox">Recent incoming messages</PageHeader>
      <div className="bg-white rounded shadow p-4">
        {uniqueConversations.length === 0 ? (
          <p className="text-gray-500">No messages yet.</p>
        ) : (
          <ul className="divide-y">
            {uniqueConversations.map((msg: any) => (
              <li key={msg.id} className="py-4 cursor-pointer hover:bg-gray-50 px-2 transition"><a href={`/inbox/${msg.contactId}`} className="block">
                <div className="flex justify-between items-center">
                  <div className="font-semibold">{msg.contact?.name || msg.contact?.phone}</div>
                  {msg.contact?.assignedTo && (
                    <span className="text-xs bg-gray-100 text-gray-700 px-2 py-1 rounded-full border border-gray-200">
                      Assigned: {msg.contact.assignedTo.name}
                    </span>
                  )}
                </div>
                <div className="text-sm text-gray-500">{new Date(msg.createdAt).toLocaleString()}</div>
                <div className="mt-2 text-gray-800">{msg.text}</div>
              </a></li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
