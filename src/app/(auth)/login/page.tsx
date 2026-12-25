import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { ActionForm, SubmitButton, TextField } from '@/components/form';
import { getUser } from '@/server/session';
import { signIn } from '../actions';

export const metadata: Metadata = { title: 'Sign in' };

export default async function LoginPage() {
  const user = await getUser();
  if (user) redirect(user.mustChangePassword ? '/new-password' : '/');
  return (
    <>
      <h1 className="mb-5 font-serif text-2xl">Sign in to Campaigns</h1>
      <ActionForm action={signIn} className="space-y-4">
        <TextField label="Email" name="email" type="email" autoComplete="username" required autoFocus />
        <TextField label="Password" name="password" type="password" autoComplete="current-password" required />
        <SubmitButton className="w-full" busy="Signing in…">Sign in</SubmitButton>
      </ActionForm>
      <p className="mt-6 text-muted">Forgot your password? An admin can reset it. If you are the only admin, see the setup guide.</p>
    </>
  );
}
