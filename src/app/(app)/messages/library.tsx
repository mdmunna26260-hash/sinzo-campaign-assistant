'use client';

import { ActionButton, DialogButton } from '@/components/actions';
import { Badge, Card, Empty } from '@/components/ui';
import { ReplyForm, TemplateForm } from './forms';
import { removeQuickReply, removeTemplate } from './actions';

type Row = { id: string; title: string; badge: string; body: string; note: string | null };

/** Cards for templates and quick replies, with edit and delete for managers. */
export function Library({ rows, kind, mayManage }: { rows: Row[]; kind: 'template' | 'reply'; mayManage: boolean }) {
  if (rows.length === 0) {
    return (
      <Empty title={kind === 'template' ? 'No templates yet' : 'No quick replies yet'}>
        {kind === 'template'
          ? 'Add the texts you send often, with {name} and product variables filled in per customer.'
          : 'Saved answers such as price, delivery time and stock. In WhatsApp you type the shortcut to open them.'}
      </Empty>
    );
  }
  const remove = kind === 'template' ? removeTemplate : removeQuickReply;
  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {rows.map((row) => (
        <Card key={row.id} className="flex flex-col p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium break-words">{row.title}</span>
            <Badge tone="brass">{row.badge}</Badge>
          </div>
          <p className="mt-2 flex-1 break-words whitespace-pre-wrap text-muted">{row.body}</p>
          {row.note && <p className="mt-2 text-sm text-muted">{row.note}</p>}
          {mayManage && (
            <div className="mt-3 flex flex-wrap gap-2 border-t border-line pt-3">
              <DialogButton
                title={kind === 'template' ? 'Edit template' : 'Edit quick reply'}
                content={(close) =>
                  kind === 'template' ? (
                    <TemplateForm id={row.id} initial={{ name: row.title, category: row.badge, body: row.body }} onDone={close} />
                  ) : (
                    <ReplyForm id={row.id} initial={{ shortcut: row.title.replace(/^\//, ''), topic: row.badge, body: row.body }} onDone={close} />
                  )
                }
              >
                Edit
              </DialogButton>
              <ActionButton
                look="danger"
                action={() => remove(row.id)}
                confirm={{
                  title: kind === 'template' ? 'Delete this template?' : 'Delete this quick reply?',
                  body: kind === 'template'
                    ? 'Campaigns that already used it keep their own copy.'
                    : 'It disappears from your saved answers.',
                  button: 'Delete',
                }}
              >
                Delete
              </ActionButton>
            </div>
          )}
        </Card>
      ))}
    </div>
  );
}
