/** A problem the person can understand and fix. The message is shown as is. */
export class UserError extends Error {
  constructor(
    message: string,
    /** Messages for single form fields, by field name. */
    readonly fields: Record<string, string> = {},
  ) {
    super(message);
    this.name = 'UserError';
  }
}
