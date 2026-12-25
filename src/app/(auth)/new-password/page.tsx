import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { ActionForm, SubmitButton, TextField } from '@/components/form';
import { MIN_PASSWORD } from '@/server/auth';
import { getUser } from '@/server/session';
import { choosePassword } from '../actions';

export const metadata: Metadata = { title: 'Choose a password' };

export default async function NewPasswordPage() {
  const user = await getUser();
  if (!user) redirect('/login');
  if (!user.mustChangePassword) redirect('/');
  return (
    <>
      <h1 className="font-serif text-2xl">Choose your password</h1>
      <p className="mt-1 mb-5 text-muted">You signed in with a temporary one, {user.name}. Pick your own to continue.</p>
      <ActionForm action={choosePassword} className="space-y-4">
        {/* Tells password managers which account the new password belongs to. */}
        <input type="text" name="username" defaultValue={user.email} autoComplete="username" hidden readOnly />
        <TextField label="New password" name="password" type="password" autoComplete="new-password" hint={`At least ${MIN_PASSWORD} characters. A few unrelated words work well.`} required autoFocus />
        <SubmitButton className="w-full" busy="Saving…">Save and continue</SubmitButton>
      </ActionForm>
    </>
  );
}
