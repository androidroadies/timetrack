import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { atomicWriteFile, atomicWriteJson, ensureDir, readJsonFile } from '../storage/atomicFs';

export interface SafeStorageAdapter {
  isEncryptionAvailable(): boolean;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

const AES_ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;

export class CryptoService {
  private readonly securityDir: string;
  private readonly dekFilePath: string;
  private readonly safeStorage: SafeStorageAdapter;
  private cachedDek: Buffer | null = null;

  constructor(userDataDir: string, safeStorage: SafeStorageAdapter) {
    this.securityDir = path.join(userDataDir, 'security');
    this.dekFilePath = path.join(this.securityDir, 'dek.enc');
    this.safeStorage = safeStorage;
  }

  assertSecureStorageAvailable(): void {
    if (!this.safeStorage.isEncryptionAvailable()) {
      throw new Error(
        'OS-level credential encryption (Electron safeStorage / DPAPI / Keychain) is unavailable. Refusing plain-text secret storage.',
      );
    }
  }

  async encryptSecretJson(fileName: string, payload: unknown): Promise<void> {
    this.assertSecureStorageAvailable();
    await ensureDir(this.securityDir);
    const json = JSON.stringify(payload);
    const encrypted = this.safeStorage.encryptString(json);
    const targetPath = path.join(this.securityDir, fileName);
    await atomicWriteFile(targetPath, encrypted);
  }

  async decryptSecretJson<T>(fileName: string): Promise<T | null> {
    const targetPath = path.join(this.securityDir, fileName);
    let raw: Buffer;
    try {
      raw = await fs.promises.readFile(targetPath);
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return null;
      throw err;
    }
    this.assertSecureStorageAvailable();
    const decrypted = this.safeStorage.decryptString(raw);
    return JSON.parse(decrypted) as T;
  }

  async deleteSecretFile(fileName: string): Promise<void> {
    const targetPath = path.join(this.securityDir, fileName);
    await fs.promises.unlink(targetPath).catch((err) => {
      if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err;
    });
  }

  private async getOrCreateDek(): Promise<Buffer> {
    if (this.cachedDek) return this.cachedDek;
    this.assertSecureStorageAvailable();
    await ensureDir(this.securityDir);

    const existing = await readJsonFile<{ wrappedHex: string }>(this.dekFilePath);
    if (existing?.wrappedHex) {
      const wrapped = Buffer.from(existing.wrappedHex, 'hex');
      const dekHex = this.safeStorage.decryptString(wrapped);
      const dek = Buffer.from(dekHex, 'hex');
      if (dek.length !== 32) {
        throw new Error('Corrupted data encryption key length');
      }
      this.cachedDek = dek;
      return dek;
    }

    const dek = crypto.randomBytes(32);
    const wrapped = this.safeStorage.encryptString(dek.toString('hex'));
    await atomicWriteJson(this.dekFilePath, { wrappedHex: wrapped.toString('hex') });
    this.cachedDek = dek;
    return dek;
  }

  async encryptBuffer(plaintext: Buffer): Promise<Buffer> {
    const dek = await this.getOrCreateDek();
    const iv = crypto.randomBytes(IV_LENGTH);
    const cipher = crypto.createCipheriv(AES_ALGORITHM, dek, iv);
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const authTag = cipher.getAuthTag();
    // Format: [12-byte IV][16-byte GCM authTag][ciphertext]
    return Buffer.concat([iv, authTag, ciphertext]);
  }

  async decryptBuffer(blob: Buffer): Promise<Buffer> {
    if (blob.length < IV_LENGTH + AUTH_TAG_LENGTH + 1) {
      throw new Error('Encrypted payload is truncated or invalid');
    }
    const dek = await this.getOrCreateDek();
    const iv = blob.subarray(0, IV_LENGTH);
    const authTag = blob.subarray(IV_LENGTH, IV_LENGTH + AUTH_TAG_LENGTH);
    const ciphertext = blob.subarray(IV_LENGTH + AUTH_TAG_LENGTH);
    const decipher = crypto.createDecipheriv(AES_ALGORITHM, dek, iv);
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  }

  static sha256Hex(buffer: Buffer): string {
    return crypto.createHash('sha256').update(buffer).digest('hex');
  }
}
