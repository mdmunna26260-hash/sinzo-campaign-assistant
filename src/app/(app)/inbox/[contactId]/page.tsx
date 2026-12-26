import { notFound } from 'next/navigation';
import { PageHeader, ButtonLink } from '@/components/ui';
import { db } from '@/server/db';
import { requireUser } from '@/server/guard';
import { ChatUI } from './chat-ui';
import { AssignDropdown } from './assign-dropdown';
import { listActiveUsers } from '@/server/auth';

export default async function ChatPage({ params }: { params: { contactId: string } }) {
  await requireUser();

  const contact = await db.contact.findUnique({
    where: { id: params.contactId }
  });
  
  if (!contact) notFound();

  const users = await listActiveUsers();

  const messages = await db.chatMessage.findMany({
    where: { contactId: contact.id },
    orderBy: { createdAt: 'asc' },
  });

  return (
    <div className="flex flex-col gap-6">
      
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-4">
           
           <AssignDropdown contactId={contact.id} assignedToId={contact.assignedToId} users={users.map((u: any) => ({ id: u.id, name: u.name }))} />
        </div>
         <h1 className="text-2xl font-bold">{contact.name || contact.phone}</h1>
         <ButtonLink look="secondary" href={`/contacts/${contact.id}`}>View Profile</ButtonLink>
      </div>
      <ChatUI contactId={contact.id} messages={messages} contact={contact} />
    </div>
  );
}
