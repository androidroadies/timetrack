import { DEFAULT_ROOT_FOLDER_ID } from '@shared/constants';
import type { OAuthClientConfigInput } from '@shared/types';
import type { CryptoService } from '../security/cryptoService';

declare const __BUILD_GOOGLE_OAUTH_CLIENT_ID__: string | undefined;
declare const __BUILD_GOOGLE_OAUTH_CLIENT_SECRET__: string | undefined;
declare const __BUILD_GOOGLE_DRIVE_ROOT_FOLDER_ID__: string | undefined;

const OAUTH_CONFIG_FILE = 'oauth_client.enc';

export interface ResolvedOAuthConfig {
  clientId: string;
  clientSecret: string;
  rootFolderId: string;
  source: 'env' | 'user_config' | 'none';
}

function getBuildDefine(value: string | undefined): string {
  return typeof value === 'string' ? value.trim() : '';
}

export class AppConfigService {
  private readonly crypto: CryptoService;

  constructor(crypto: CryptoService) {
    this.crypto = crypto;
  }

  private getEnvOAuthConfig(): { clientId: string; clientSecret: string; rootFolderId: string } {
    const buildClientId =
      typeof __BUILD_GOOGLE_OAUTH_CLIENT_ID__ !== 'undefined'
        ? getBuildDefine(__BUILD_GOOGLE_OAUTH_CLIENT_ID__)
        : '';
    const buildClientSecret =
      typeof __BUILD_GOOGLE_OAUTH_CLIENT_SECRET__ !== 'undefined'
        ? getBuildDefine(__BUILD_GOOGLE_OAUTH_CLIENT_SECRET__)
        : '';
    const buildRootId =
      typeof __BUILD_GOOGLE_DRIVE_ROOT_FOLDER_ID__ !== 'undefined'
        ? getBuildDefine(__BUILD_GOOGLE_DRIVE_ROOT_FOLDER_ID__)
        : '';

    const clientId = (process.env.GOOGLE_OAUTH_CLIENT_ID ?? buildClientId).trim();
    const clientSecret = (process.env.GOOGLE_OAUTH_CLIENT_SECRET ?? buildClientSecret).trim();
    const rootFolderId =
      (process.env.GOOGLE_DRIVE_ROOT_FOLDER_ID ?? buildRootId).trim() || DEFAULT_ROOT_FOLDER_ID;

    return { clientId, clientSecret, rootFolderId };
  }

  async resolveOAuthConfig(): Promise<ResolvedOAuthConfig> {
    const envCfg = this.getEnvOAuthConfig();
    const saved = await this.crypto.decryptSecretJson<OAuthClientConfigInput>(OAUTH_CONFIG_FILE);

    if (saved?.clientId) {
      return {
        clientId: saved.clientId.trim(),
        clientSecret: (saved.clientSecret ?? '').trim(),
        rootFolderId: saved.rootFolderId.trim() || envCfg.rootFolderId,
        source: 'user_config',
      };
    }

    if (envCfg.clientId) {
      return {
        clientId: envCfg.clientId,
        clientSecret: envCfg.clientSecret,
        rootFolderId: envCfg.rootFolderId,
        source: 'env',
      };
    }

    return {
      clientId: '',
      clientSecret: '',
      rootFolderId: envCfg.rootFolderId,
      source: 'none',
    };
  }

  async saveUserOAuthConfig(input: OAuthClientConfigInput): Promise<ResolvedOAuthConfig> {
    await this.crypto.encryptSecretJson(OAUTH_CONFIG_FILE, {
      clientId: input.clientId.trim(),
      clientSecret: (input.clientSecret ?? '').trim(),
      rootFolderId: input.rootFolderId.trim() || DEFAULT_ROOT_FOLDER_ID,
    });
    return this.resolveOAuthConfig();
  }
}
