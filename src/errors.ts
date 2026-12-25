/** Errors the user can meet in the editor, which words them in its own language. The message is for the AI client. */
export type ErrorCode =
  | 'notSubtitles'
  | 'tooLarge'
  | 'noSubtitles'
  | 'fileGone'
  | 'noAccess'
  | 'otherFile'
  | 'runInProgress'
  | 'noAssLines'
  | 'timeInvalid'
  | 'timeOrder'
  | 'noText'
  | 'timingChanged'
  | 'noFolder'
  | 'badName'
  | 'offline'
  | 'outdated';

export class UserError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
  }
}

const SYSTEM_CODES: Record<string, ErrorCode> = { ENOENT: 'fileGone', EACCES: 'noAccess', EPERM: 'noAccess' };

/** What the editor gets to know of an error. */
export function describeError(error: unknown): { error: string; code?: ErrorCode } {
  const message = error instanceof Error ? error.message : String(error);
  const code =
    error instanceof UserError ? error.code : SYSTEM_CODES[(error as NodeJS.ErrnoException | undefined)?.code ?? ''];
  return { error: message, ...(code && { code }) };
}
