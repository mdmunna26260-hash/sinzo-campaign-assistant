'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useRun } from '@/components/actions';
import { copyText } from '@/components/copy';
import { Badge, Bubble, Button, buttonClass, Card, Empty, Notice, Table, Td, Th } from '@/components/ui';
import { formatDay } from '@/lib/dates';
import { formatPhone } from '@/lib/phone-format';
import { count } from '@/lib/text';
import { copyTask, markTaskSent, setListSent, skipTask, undoList } from '../actions';

type Next = { id: string; messageText: string; contact: { id: string; name: string | null; phone: string; inPhone: boolean; savedOurNumber: string } };
type ListRow = { id: string; number: number; name: string; sentAt: string | null; people: number; waiting: number; notInPhone: number };

/** Copies a message and holds it for this person, so nobody sends it twice. */
function CopySendButton({ task }: { task: Next }) {
  const [copied, setCopied] = useState(false);
  const { pending, run } = useRun();
  return (
    <Button
      look="primary"
      disabled={pending}
      onClick={() =>
        run(() => copyTask(task.id), async (result) => {
          if (!result.data || !(await copyText(result.data.text))) return;
          setCopied(true);
          setTimeout(() => setCopied(false), 2500);
        })
      }
    >
      {pending ? 'Getting it…' : copied ? 'Copied' : 'Copy'}
    </Button>
  );
}

/** The one-by-one desk: copy, send in WhatsApp, then record it here. */
export function OneByOneDesk({ campaignId, tasks, openChatLinks, paused }: {
  campaignId: string;
  tasks: Next[];
  openChatLinks: boolean;
  paused: boolean;
}) {
  const { pending, run } = useRun();

  if (paused) {
    return <Notice tone="warn" title="This campaign is paused">Resume it to record more sends. Messages already sent stay as they are.</Notice>;
  }
  if (tasks.length === 0) {
    return (
      <Empty title="Nothing waiting">
        Everyone who may get a message has one recorded, or the people left opted out or cannot be messaged.
      </Empty>
    );
  }

  return (
    <div className="space-y-4">
      <p className="text-muted">Copy a message, send it to them in WhatsApp, then record it here. This app never sends anything.</p>
      {tasks.map((task) => (
        <Card key={task.id} className="p-4">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Link href={`/contacts/${task.contact.id}`} className="font-medium underline decoration-line underline-offset-4 hover:decoration-ink">
              {task.contact.name ?? formatPhone(task.contact.phone)}
            </Link>
            <span className="text-muted tabular-nums">{formatPhone(task.contact.phone)}</span>
            {!task.contact.inPhone && <Badge tone="warn">Not saved in your phone</Badge>}
            {task.contact.savedOurNumber === 'NO' && <Badge tone="warn">Has not saved your number</Badge>}
          </div>
          <Bubble className="mt-3">{task.messageText}</Bubble>
          <div className="mt-3 flex flex-wrap gap-2">
            <CopySendButton task={task} />
            {openChatLinks && (
              <a
                className={buttonClass()}
                href={`https://wa.me/${task.contact.phone.replace(/\D/g, '')}?text=${encodeURIComponent(task.messageText)}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                Open chat
              </a>
            )}
            <Button disabled={pending} onClick={() => run(() => markTaskSent(campaignId, task.id))}>Mark as sent</Button>
            <Button look="quiet" disabled={pending} onClick={() => run(() => skipTask(campaignId, task.id))}>Skip to the end</Button>
          </div>
        </Card>
      ))}
    </div>
  );
}

const STEPS = [
  'Open WhatsApp on the main phone. Linked devices cannot make broadcast lists.',
  'New list, then add the people from the worksheet. They must have saved your number, or the message will not reach them.',
  'Copy the message from the worksheet and send it to the list.',
  'Come back here and mark the list as sent, so the counts stay right.',
];

/** The broadcast desk: one identical message, sent as lists from the phone. */
export function BroadcastDesk({ lists, campaignId, worksheet }: { lists: ListRow[]; campaignId: string; worksheet: boolean }) {
  const { pending, run } = useRun();
  const unsent = lists.filter((list) => !list.sentAt);
  const notInPhone = unsent.reduce((sum, list) => sum + list.notInPhone, 0);

  if (lists.length === 0) {
    return <Empty title="No lists yet">Start the campaign to split the send list into broadcast lists.</Empty>;
  }

  return (
    <div className="space-y-5">
      <div>
        <h3 className="font-semibold">How this works</h3>
        <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-muted">
          {STEPS.map((step) => <li key={step}>{step}</li>)}
        </ol>
        <p className="mt-2 text-muted">The phone shows this month&apos;s limit under Settings &gt; Broadcasts. Check it before a big send.</p>
      </div>

      {notInPhone > 0 && (
        <Notice tone="warn" title={`${count(notInPhone, 'person', 'people')} on the waiting lists ${notInPhone === 1 ? 'is' : 'are'} not in your phone's contacts`}>
          Add them to the phone&apos;s contacts first, or skip them. Broadcasts only reach people who have saved your number.
        </Notice>
      )}

      <Table label="Broadcast lists" className="min-w-[40rem]">
        <thead>
          <tr>
            <Th>List</Th>
            <Th>People</Th>
            <Th>Waiting</Th>
            <Th className="max-md:hidden">Not in phone</Th>
            <Th>Sent</Th>
            <Th className="w-px min-w-40"><span className="sr-only">Actions</span></Th>
          </tr>
        </thead>
        <tbody>
          {lists.map((list) => (
            <tr key={list.id}>
              <Td>
                <span className="font-medium">{list.name}</span>
                <span className="block text-muted">List {list.number + 1}</span>
              </Td>
              <Td>{count(list.people, 'person', 'people')}</Td>
              <Td>{count(list.waiting, 'person', 'people')}</Td>
              <Td className="max-md:hidden">{list.notInPhone > 0 ? <span className="text-warn">{count(list.notInPhone, 'person', 'people')}</span> : '—'}</Td>
              <Td className="whitespace-nowrap">{list.sentAt ? formatDay(list.sentAt) : <span className="text-muted">Not yet</span>}</Td>
              <Td className="text-right">
                <div className="flex flex-wrap justify-end gap-1">
                  {list.sentAt ? (
                    <Button look="quiet" className="px-2.5 text-sm md:min-h-8" disabled={pending} onClick={() => run(() => undoList(list.id))}>
                      Undo
                    </Button>
                  ) : (
                    <Button
                      className="px-2.5 text-sm md:min-h-8"
                      disabled={pending}
                      onClick={() => run(() => setListSent(list.id))}
                    >
                      Mark as sent
                    </Button>
                  )}
                </div>
              </Td>
            </tr>
          ))}
        </tbody>
      </Table>

      {worksheet && (
        <p>
          <a href={`/download/campaigns/${campaignId}/lists`} className="underline decoration-line underline-offset-4 hover:decoration-ink">
            Download the worksheet (Excel, one sheet per list)
          </a>
        </p>
      )}
    </div>
  );
}
