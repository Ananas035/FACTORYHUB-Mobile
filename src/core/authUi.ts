import { errorKey, errorParams } from '../domain/errors';
import type { TranslateFn } from '../i18n';

/** Resolves an AppError into a localized, interpolated message. */
export function authErrorText(error: unknown, t: TranslateFn): string {
  return t(errorKey(error), errorParams(error));
}

export { getBiometricCapability, authenticateWithBiometrics } from './deviceIo';
