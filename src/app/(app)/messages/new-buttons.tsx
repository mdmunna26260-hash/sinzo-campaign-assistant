'use client';

import { DialogButton } from '@/components/actions';
import { ReplyForm, TemplateForm } from './forms';

/** The two "new" buttons, kept here so their forms stay on the client. */
export function NewButtons() {
  return (
    <>
      <DialogButton title="New template" content={(close) => <TemplateForm onDone={close} />}>New template</DialogButton>
      <DialogButton title="New quick reply" content={(close) => <ReplyForm onDone={close} />}>New quick reply</DialogButton>
    </>
  );
}
