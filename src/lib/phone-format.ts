/** Safe to import in the browser: no phone metadata. */

export function formatPhone(e164: string): string {
  const bangladesh = /^\+880(1\d{3})(\d{6})$/.exec(e164);
  return bangladesh ? `+880 ${bangladesh[1]}-${bangladesh[2]}` : e164;
}

/** For places that outlive the contact, such as the activity log. */
export function maskPhone(e164: string): string {
  return `${e164.slice(0, 6)}•••${e164.slice(-3)}`;
}

/** The number format WhatsApp's click-to-chat links expect: digits only. */
export function phoneDigits(e164: string): string {
  return e164.replace(/\D/g, '');
}
