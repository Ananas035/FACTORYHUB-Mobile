import type { SqlDb } from '../db/types';
import { AppError } from '../domain/errors';
import type { FactoryProfile, FactoryProfileInput } from '../domain/types';
import { insertAttachment, prepareImage, type PreparedImage } from './attachments';
import type { CryptoPort } from './ports';
import { logAudit } from './settings';

export const FACTORY_LOGO_MAX_BYTES = 3 * 1024 * 1024;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface ProfileRow {
  singleton: string;
  factory_name: string;
  manager_name: string;
  phone: string;
  address: string;
  email: string;
  logo_attachment_id: number | null;
  created_at: number;
  updated_at: number;
}

function mapProfile(row: ProfileRow): FactoryProfile {
  return {
    factoryName: row.factory_name,
    managerName: row.manager_name,
    phone: row.phone,
    address: row.address,
    email: row.email,
    logoAttachmentId: row.logo_attachment_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class FactoryProfileService {
  constructor(
    private readonly db: SqlDb,
    private readonly crypto: CryptoPort,
    private readonly now: () => number = Date.now
  ) {}

  async getProfile(): Promise<FactoryProfile | null> {
    const row = await this.db.get<ProfileRow>("SELECT * FROM factory_profile WHERE singleton = 'factory'");
    return row ? mapProfile(row) : null;
  }

  private validate(input: FactoryProfileInput): {
    factoryName: string;
    managerName: string;
    phone: string;
    address: string;
    email: string;
  } {
    const factoryName = String(input.factoryName ?? '').trim();
    const managerName = String(input.managerName ?? '').trim();
    const phone = String(input.phone ?? '').trim();
    const address = String(input.address ?? '').trim();
    const email = String(input.email ?? '').trim().toLowerCase();
    if (!factoryName) throw new AppError('fac_error_required');
    if (factoryName.length > 150) throw new AppError('fac_error_too_long');
    if (managerName.length > 150) throw new AppError('fac_error_too_long');
    if (!phone) throw new AppError('fac_error_required');
    if (phone.length > 11) throw new AppError('fac_error_phone_long');
    if (address.length > 200) throw new AppError('fac_error_too_long');
    if (email) {
      if (email.length > 150) throw new AppError('fac_error_too_long');
      if (!EMAIL_PATTERN.test(email)) throw new AppError('fac_error_invalid_email');
    }
    return { factoryName, managerName, phone, address, email };
  }

  private async prepareLogo(logo: FactoryProfileInput['logo']): Promise<PreparedImage | null> {
    if (!logo) return null;
    return prepareImage(this.crypto, logo, FACTORY_LOGO_MAX_BYTES, 'fac_error_logo_size');
  }

  async saveProfile(input: FactoryProfileInput): Promise<FactoryProfile> {
    const clean = this.validate(input);
    const preparedLogo = await this.prepareLogo(input.logo);
    const removeLogo = input.removeLogo === true;
    const nowMs = this.now();
    await this.db.transaction(async (tx) => {
      const existing = await tx.get<ProfileRow>("SELECT * FROM factory_profile WHERE singleton = 'factory'");
      let logoAttachmentId = existing?.logo_attachment_id ?? null;
      if (preparedLogo) {
        logoAttachmentId = await insertAttachment(tx, 'FACTORY_LOGO', 'factory', preparedLogo, nowMs);
      } else if (removeLogo) {
        logoAttachmentId = null;
      }
      if (existing) {
        await tx.run(
          `UPDATE factory_profile SET
             factory_name = ?, manager_name = ?, phone = ?, address = ?, email = ?,
             logo_attachment_id = ?, updated_at = ?
           WHERE singleton = 'factory'`,
          [
            clean.factoryName,
            clean.managerName,
            clean.phone,
            clean.address,
            clean.email,
            logoAttachmentId,
            nowMs,
          ]
        );
      } else {
        await tx.run(
          `INSERT INTO factory_profile
            (singleton, factory_name, manager_name, phone, address, email, logo_attachment_id, created_at, updated_at)
           VALUES ('factory', ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            clean.factoryName,
            clean.managerName,
            clean.phone,
            clean.address,
            clean.email,
            logoAttachmentId,
            nowMs,
            nowMs,
          ]
        );
      }
      if (existing?.logo_attachment_id && existing.logo_attachment_id !== logoAttachmentId) {
        await tx.run('DELETE FROM attachments WHERE id = ?', [existing.logo_attachment_id]);
      }
      await logAudit(tx, existing ? 'FACTORY_PROFILE_UPDATED' : 'FACTORY_PROFILE_CREATED', 'FACTORY_PROFILE', 'factory', {
        factoryName: clean.factoryName,
        hasLogo: Boolean(logoAttachmentId),
      }, nowMs);
    });
    const saved = await this.getProfile();
    if (!saved) throw new AppError('err_generic');
    return saved;
  }
}
