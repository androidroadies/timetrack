import type { CryptoService } from '../security/cryptoService';

const SESSION_SECRET_FILE = 'oauth_session.enc';

export interface StoredAuthSession {
  access_token: string;
  refresh_token: string;
  expires_at: number;
  scope: string;
  token_type: string;
  user_sub: string;
  user_email: string;
  user_name: string;
  saved_at: string;
}

export class SessionStore {
  private readonly crypto: CryptoService;

  constructor(crypto: CryptoService) {
    this.crypto = crypto;
  }

  async save(session: StoredAuthSession): Promise<void> {
    await this.crypto.encryptSecretJson(SESSION_SECRET_FILE, session);
  }

  async load(): Promise<StoredAuthSession | null> {
    return this.crypto.decryptSecretJson<StoredAuthSession>(SESSION_SECRET_FILE);
  }

  async clear(): Promise<void> {
    await this.crypto.deleteSecretFile(SESSION_SECRET_FILE);
  }
}
