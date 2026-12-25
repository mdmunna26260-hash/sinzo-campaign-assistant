'use client';

import Link from 'next/link';
import { ActionButton } from '@/components/actions';
import { CampaignBadge, ProgressLine } from '@/components/campaign-bits';
import { Badge, ButtonLink, Table, Td, Th, cx } from '@/components/ui';
import type { SendMode } from '@/lib/message-checks';
import type { Progress } from '@/server/campaigns';
import { duplicate, move, removeDraft, start } from './actions';

type Row = {
  id: string;
  name: string;
  status: 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'COMPLETED' | 'CANCELLED';
  mode: SendMode;
  plannedOn: string;
  late: boolean;
  segment: string | null;
  owner: string | null;
  progress: Progress;
};

const MODE: Record<Row['mode'], string> = { ONE_BY_ONE: 'One by one', BROADCAST: 'Broadcast', AUTO: 'Auto-send' };

export function CampaignTable({ rows, mayManage }: { rows: Row[]; mayManage: boolean }) {
  return (
    <Table label="Campaigns" className="min-w-[46rem]">
      <thead>
        <tr>
          <Th>Campaign</Th>
          <Th>Planned</Th>
          <Th className="max-md:hidden">Status</Th>
          <Th>Sent</Th>
          <Th className="max-lg:hidden">In charge</Th>
          <Th className="w-px min-w-44"><span className="sr-only">Actions</span></Th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.id} className={cx(row.status === 'CANCELLED' && 'text-muted')}>
            <Td className="w-full md:w-auto">
              <Link href={`/campaigns/${row.id}`} className="font-medium underline decoration-line underline-offset-4 hover:decoration-ink">{row.name}</Link>
              <span className="mt-1 flex flex-wrap gap-1.5">
                <span className="md:hidden"><CampaignBadge status={row.status} /></span>
                <Badge tone="brass">{MODE[row.mode]}</Badge>
                {row.segment && <Badge>{row.segment}</Badge>}
              </span>
              {row.late && <span className="mt-1 block text-sm text-danger">Late — planned for {row.plannedOn}</span>}
            </Td>
            <Td className="whitespace-nowrap">{row.plannedOn}</Td>
            <Td className="max-md:hidden"><CampaignBadge status={row.status} /></Td>
            <Td className="min-w-56">
              {row.status === 'DRAFT' ? <span className="text-muted">Not started</span> : <ProgressLine progress={row.progress} />}
            </Td>
            <Td className="max-lg:hidden">{row.owner ?? <span className="text-muted">—</span>}</Td>
            <Td>
              <div className="flex flex-wrap justify-end gap-1">
                <RowActions row={row} mayManage={mayManage} />
              </div>
            </Td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

const SMALL = 'px-2.5 text-sm md:min-h-8';

function RowActions({ row, mayManage }: { row: Row; mayManage: boolean }) {
  if (!mayManage) return <ButtonLink look="quiet" className={SMALL} href={`/campaigns/${row.id}`}>Open</ButtonLink>;
  return (
    <>
      {(row.status === 'ACTIVE' || row.status === 'PAUSED') && (
        <ActionButton look="quiet" className={SMALL} action={() => move(row.id, row.status === 'ACTIVE' ? 'pause' : 'resume')}>
          {row.status === 'ACTIVE' ? 'Pause' : 'Resume'}
        </ActionButton>
      )}
      {row.status === 'DRAFT' && (
        <>
          <ActionButton
            className={SMALL}
            action={() => start(row.id)}
            confirm={{
              title: 'Make the send list?',
              body: 'Each person who may get a message gets their own finished text. Nothing is sent — you do that in WhatsApp.',
              button: 'Make the list',
            }}
          >
            Start
          </ActionButton>
          <ButtonLink look="quiet" className={SMALL} href={`/campaigns/${row.id}/edit`}>Edit</ButtonLink>
        </>
      )}
      <ActionButton look="quiet" className={SMALL} action={() => duplicate(row.id)}>Duplicate</ActionButton>
      {row.status === 'DRAFT' ? (
        <ActionButton
          look="danger"
          className={SMALL}
          action={() => removeDraft(row.id)}
          confirm={{ title: 'Delete this draft?', body: 'The draft goes for good. Nothing has been sent from it.', button: 'Delete' }}
        >
          Delete
        </ActionButton>
      ) : row.status !== 'COMPLETED' && row.status !== 'CANCELLED' ? (
        <ActionButton
          look="danger"
          className={SMALL}
          action={() => move(row.id, 'cancel')}
          confirm={{
            title: 'Cancel this campaign?',
            body: 'It stops appearing as open. Messages already sent stay in the counts, and no new sends can be recorded.',
            button: 'Cancel campaign',
          }}
        >
          Cancel
        </ActionButton>
      ) : null}
    </>
  );
}
