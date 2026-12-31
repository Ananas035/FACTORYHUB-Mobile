/**
 * User-facing application error. `key` is an i18n translation key; `params`
 * are interpolated by the translation helper. No secrets are ever placed here.
 */
export class AppError extends Error {
  readonly key: string;
  readonly params?: Record<string, string | number>;

  constructor(key: string, params?: Record<string, string | number>) {
    super(key);
    this.name = 'AppError';
    this.key = key;
    this.params = params;
  }
}

export function isAppError(error: unknown): error is AppError {
  return error instanceof AppError;
}

export function errorKey(error: unknown): string {
  if (isAppError(error)) {
    return error.key;
  }
  return 'err_generic';
}

export function errorParams(error: unknown): Record<string, string | number> | undefined {
  return isAppError(error) ? error.params : undefined;
}
