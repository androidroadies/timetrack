import path from 'node:path';
import {
  CONSENT_VERSION,
  DEFAULT_GLOBAL_SETTINGS,
  DEFAULT_LOCAL_PREFERENCES,
  DRIVE_FILE_NAMES,
} from '@shared/constants';
import { globalSettingsSchema } from '@shared/schemas';
import type { GlobalSettingsConfig, LocalPreferences } from '@shared/types';
import type { GoogleDriveClient } from '../google-drive/driveClient';
import { atomicWriteJson, readJsonFile } from './atomicFs';

export interface AutoStartAdapter {
  setAutoStart(enabled: boolean): void;
}

export class SettingsStore {
  private readonly localPrefsPath: string;
  private readonly cachedGlobalPath: string;
  private readonly autoStart: AutoStartAdapter;
  private localPrefs: LocalPreferences = { ...DEFAULT_LOCAL_PREFERENCES };
  private globalSettings: GlobalSettingsConfig = {
    ...DEFAULT_GLOBAL_SETTINGS,
    working_days: [...DEFAULT_GLOBAL_SETTINGS.working_days],
    sensitive_app_exclusions: [...DEFAULT_GLOBAL_SETTINGS.sensitive_app_exclusions],
    updated_at: new Date().toISOString(),
  };

  constructor(
    userDataDir: string,
    autoStart: AutoStartAdapter = { setAutoStart: () => undefined },
    defaultAutoStart = DEFAULT_LOCAL_PREFERENCES.auto_start,
  ) {
    this.localPrefsPath = path.join(userDataDir, 'local_preferences.json');
    this.cachedGlobalPath = path.join(userDataDir, 'cached_global_settings.json');
    this.autoStart = autoStart;
    this.localPrefs.auto_start = defaultAutoStart;
  }

  async init(): Promise<void> {
    const savedLocal = await readJsonFile<Partial<LocalPreferences>>(this.localPrefsPath);
    if (savedLocal) {
      this.localPrefs = {
        ...this.localPrefs,
        ...savedLocal,
      };
    }

    const savedGlobal = await readJsonFile<unknown>(this.cachedGlobalPath);
    if (savedGlobal) {
      const parsed = globalSettingsSchema.safeParse(savedGlobal);
      if (parsed.success) {
        this.globalSettings = parsed.data;
      }
    }
  }

  getLocalPreferences(): LocalPreferences {
    return { ...this.localPrefs };
  }

  getGlobalSettings(): GlobalSettingsConfig {
    return {
      ...this.globalSettings,
      working_days: [...this.globalSettings.working_days],
      sensitive_app_exclusions: [...this.globalSettings.sensitive_app_exclusions],
    };
  }

  isConsentRequired(): boolean {
    return (
      !this.localPrefs.consent_accepted_at ||
      this.localPrefs.consent_version !== CONSENT_VERSION
    );
  }

  async acceptConsent(): Promise<LocalPreferences> {
    this.localPrefs = {
      ...this.localPrefs,
      consent_accepted_at: new Date().toISOString(),
      consent_version: CONSENT_VERSION,
    };
    await atomicWriteJson(this.localPrefsPath, this.localPrefs);
    return this.getLocalPreferences();
  }

  async updateLocalPreferences(
    patch: Partial<Pick<LocalPreferences, 'theme' | 'auto_start' | 'minimize_to_tray'>>,
  ): Promise<LocalPreferences> {
    const next: LocalPreferences = {
      ...this.localPrefs,
      ...patch,
    };
    if (typeof patch.auto_start === 'boolean') {
      this.autoStart.setAutoStart(patch.auto_start);
    }
    this.localPrefs = next;
    await atomicWriteJson(this.localPrefsPath, this.localPrefs);
    return this.getLocalPreferences();
  }

  async applyRemoteGlobalSettings(settings: GlobalSettingsConfig): Promise<void> {
    this.globalSettings = globalSettingsSchema.parse(settings);
    await atomicWriteJson(this.cachedGlobalPath, this.globalSettings);
  }

  async saveGlobalSettingsToDrive(params: {
    drive: GoogleDriveClient;
    configFolderId: string;
    existingSettingsFileId: string | null;
    patch: Partial<Omit<GlobalSettingsConfig, 'version' | 'updated_at'>>;
  }): Promise<{ settings: GlobalSettingsConfig; fileId: string }> {
    const next: GlobalSettingsConfig = globalSettingsSchema.parse({
      ...this.globalSettings,
      ...params.patch,
      version: this.globalSettings.version + 1,
      updated_at: new Date().toISOString(),
    });

    const uploaded = await params.drive.uploadJsonFile({
      parentId: params.configFolderId,
      name: DRIVE_FILE_NAMES.SETTINGS,
      data: next,
      existingFileId: params.existingSettingsFileId ?? undefined,
    });

    this.globalSettings = next;
    await atomicWriteJson(this.cachedGlobalPath, next);
    return { settings: this.getGlobalSettings(), fileId: uploaded.id };
  }
}
