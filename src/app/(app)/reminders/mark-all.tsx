'use client';

import { ActionButton } from '@/components/actions';
import { markAll } from './actions';

export function MarkAll() {
  return <ActionButton action={markAll}>Mark all as read</ActionButton>;
}
