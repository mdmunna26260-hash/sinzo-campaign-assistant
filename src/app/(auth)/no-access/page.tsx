import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { ButtonLink } from '@/components/ui';
import { getUser } from '@/server/session';

export const metadata: Metadata = { title: 'No access' };

export default async function NoAccessPage() {
  if (!(await getUser())) redirect('/login');
  return (
    <>
      <h1 className="font-serif text-2xl">Your role does not include this page</h1>
      <p className="mt-1 mb-6 text-muted">Ask an admin if you need it.</p>
      <ButtonLink look="primary" href="/">Back to Today</ButtonLink>
    </>
  );
}
