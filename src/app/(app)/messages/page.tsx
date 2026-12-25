import type { Metadata } from 'next';
import { PageHeader, Section } from '@/components/ui';
import { CATEGORY_NAMES, TOPIC_NAMES } from '@/lib/labels';
import { can } from '@/lib/permissions';
import { count } from '@/lib/text';
import { requireUser } from '@/server/guard';
import { listQuickReplies, listTemplates, MAX_QUICK_REPLIES } from '@/server/templates';
import { Library } from './library';
import { NewButtons } from './new-buttons';

export const metadata: Metadata = { title: 'Messages' };

export default async function MessagesPage() {
  const user = await requireUser();
  const [templates, replies] = await Promise.all([listTemplates(), listQuickReplies()]);
  const mayManage = can(user.role, 'templates.manage');

  return (
    <>
      <PageHeader
        title="Messages"
        actions={mayManage && <NewButtons />}
      >
        Templates start campaigns. Quick replies are the saved answers you type in WhatsApp.
      </PageHeader>

      <Section
        title={`Templates (${templates.length})`}
        about="Changing a template never changes a campaign that already used it — each campaign keeps its own copy."
        className="mb-10"
      >
        <Library
          mayManage={mayManage}
          kind="template"
          rows={templates.map((template) => ({
            id: template.id, title: template.name, badge: CATEGORY_NAMES[template.category], body: template.body,
            note: template._count.campaigns > 0 ? `Used by ${count(template._count.campaigns, 'campaign')}` : 'Not used yet',
          }))}
        />
      </Section>

      <Section
        title={`Quick replies (${replies.length} of ${MAX_QUICK_REPLIES})`}
        about="Type the shortcut in WhatsApp, for example /price. The text is copied for you to send."
      >
        <Library
          mayManage={mayManage}
          kind="reply"
          rows={replies.map((reply) => ({
            id: reply.id, title: reply.shortcut, badge: TOPIC_NAMES[reply.topic], body: reply.body, note: null,
          }))}
        />
      </Section>
    </>
  );
}
