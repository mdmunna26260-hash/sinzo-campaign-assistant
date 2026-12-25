import type { ReactNode } from 'react';
import { Shell } from '@/components/shell';
import { ToastProvider } from '@/components/toast';
import { Notice } from '@/components/ui';
import { countOpenFollowUps } from '@/server/follow-ups';
import { requireUser } from '@/server/guard';
import { countUnread } from '@/server/reminders';
import { getSettings } from '@/server/settings';

export default async function AppLayout({ children }: { children: ReactNode }) {
  const user = await requireUser();
  const [unread, followUps, settings] = await Promise.all([countUnread(user.id), countOpenFollowUps(), getSettings()]);
  return (
    <ToastProvider>
      <Shell user={{ name: user.name, role: user.role }} unread={unread} followUps={followUps.overdue + followUps.dueToday}>
        {settings.demoData && (
          <Notice className="mb-6" title="This is demo data">
            The customers and products are made up. Their numbers start with 011, which no phone company uses today.
          </Notice>
        )}
        {children}
      </Shell>
    </ToastProvider>
  );
}
