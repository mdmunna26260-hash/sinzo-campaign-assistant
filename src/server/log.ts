type Fields = Record<string, string | number | boolean | null | undefined>;

function write(level: 'info' | 'warn' | 'error', event: string, fields: Fields) {
  const line = JSON.stringify({ at: new Date().toISOString(), level, event, ...fields });
  if (level === 'error') console.error(line);
  else console.log(line);
}

/**
 * What is safe to log about an error. Error messages can quote customer data
 * (Postgres prints the failing row), so only the type, code and location go in.
 */
export function describeError(error: unknown): Fields {
  if (!(error instanceof Error)) return { error: typeof error };
  const code = 'code' in error && typeof error.code === 'string' ? error.code : undefined;
  const frames = (error.stack ?? '')
    .split('\n')
    .map((line) => /\(?([^()\s]+:\d+:\d+)\)?$/.exec(line.trim())?.[1])
    .filter((frame): frame is string => Boolean(frame) && !frame!.includes('node_modules'))
    .slice(0, 3);
  return { error: error.name, code, where: frames.join(' < ') || undefined };
}

/**
 * JSON lines. Log ids and counts, never names, numbers, notes or message text.
 */
export const log = {
  info: (event: string, fields: Fields = {}) => write('info', event, fields),
  warn: (event: string, fields: Fields = {}) => write('warn', event, fields),
  error: (event: string, error: unknown, fields: Fields = {}) => write('error', event, { ...fields, ...describeError(error) }),
};
