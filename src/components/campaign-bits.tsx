import type { CampaignStatus, TaskStatus } from '@/generated/prisma/enums';
import type { Progress } from '@/server/campaigns';
import { Badge, num, SplitBar, type BadgeTone, type BarPart } from './ui';

const CAMPAIGN: Record<CampaignStatus, { label: string; tone: BadgeTone }> = {
  DRAFT: { label: 'Draft', tone: 'plain' },
  ACTIVE: { label: 'Running', tone: 'dark' },
  PAUSED: { label: 'Paused', tone: 'warn' },
  COMPLETED: { label: 'Finished', tone: 'ok' },
  CANCELLED: { label: 'Cancelled', tone: 'plain' },
};
export const CampaignBadge = ({ status }: { status: CampaignStatus }) => <Badge tone={CAMPAIGN[status].tone}>{CAMPAIGN[status].label}</Badge>;

/** Order follows the life of a message, so bars always read left to right. */
export const TASK_STATUSES = ['ORDERED', 'REPLIED', 'DELIVERED', 'SENT', 'NOT_SENT', 'FAILED', 'OPTED_OUT'] as const satisfies readonly TaskStatus[];

export const TASK_LOOK: Record<TaskStatus, { label: string; tone: BadgeTone; bar: string }> = {
  ORDERED: { label: 'Ordered', tone: 'ok', bar: 'bg-ok' },
  REPLIED: { label: 'Replied', tone: 'brass', bar: 'bg-brass' },
  DELIVERED: { label: 'Delivered', tone: 'plain', bar: 'bg-ink/75' },
  SENT: { label: 'Sent', tone: 'plain', bar: 'bg-ink' },
  NOT_SENT: { label: 'Not sent', tone: 'plain', bar: 'bg-line' },
  FAILED: { label: 'Failed', tone: 'danger', bar: 'bg-danger' },
  OPTED_OUT: { label: 'Opted out', tone: 'danger', bar: 'bg-danger/45' },
};
export const TaskBadge = ({ status }: { status: TaskStatus }) => <Badge tone={TASK_LOOK[status].tone}>{TASK_LOOK[status].label}</Badge>;

const KEYS: Record<TaskStatus, keyof Progress> = { ORDERED: 'ordered', REPLIED: 'replied', DELIVERED: 'delivered', SENT: 'sent', NOT_SENT: 'notSent', FAILED: 'failed', OPTED_OUT: 'optedOut' };
export const statusCount = (progress: Progress, status: TaskStatus): number => progress[KEYS[status]];

export const progressParts = (progress: Progress): BarPart[] =>
  TASK_STATUSES.map((status) => ({ label: TASK_LOOK[status].label, value: statusCount(progress, status), color: TASK_LOOK[status].bar }));

/** People the campaign reached. */
export const sentCount = (progress: Progress) => progress.sent + progress.delivered + progress.replied + progress.ordered;
/** People it could still reach or did reach. Those who opted out no longer count. */
export const plannedCount = (progress: Progress) => progress.total - progress.optedOut;

export function ProgressLine({ progress }: { progress: Progress }) {
  const answered = progress.replied + progress.ordered;
  return (
    <div>
      <SplitBar parts={progressParts(progress)} total={progress.total} />
      <p className="mt-1.5 text-muted">
        {num(sentCount(progress))} of {num(plannedCount(progress))} sent
        {answered > 0 && `, ${num(answered)} answered`}
        {progress.ordered > 0 && `, ${num(progress.ordered)} ordered`}
        {progress.optedOut > 0 && `, ${num(progress.optedOut)} opted out`}
      </p>
    </div>
  );
}
