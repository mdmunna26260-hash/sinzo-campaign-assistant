/** What every server action returns to its form. */
export type ActionResult<T = undefined> =
  | {
      ok: true;
      message?: string;
      data?: T;
      /** Where to go next. */
      href?: string;
      /** Broadcast lists on the phone that still hold someone who opted out. */
      phoneStep?: string[];
    }
  | { ok: false; message: string; fields?: Record<string, string> };
