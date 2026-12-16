import { desktopCapturer, screen, systemPreferences } from 'electron';
import type { ScreenPermissionStatus } from '@shared/types';

export interface CapturedDisplayFrame {
  monitor: number;
  displayId: string;
  width: number;
  height: number;
  jpegBuffer: Buffer;
}

export class ScreenshotCaptureService {
  getMacScreenPermissionStatus(): ScreenPermissionStatus {
    if (process.platform !== 'darwin') {
      return 'not-applicable';
    }
    return systemPreferences.getMediaAccessStatus('screen');
  }

  async requestMacScreenPermission(): Promise<void> {
    if (process.platform !== 'darwin' || this.getMacScreenPermissionStatus() !== 'not-determined') return;
    // macOS prompts for Screen Recording when an application first requests screen sources.
    try {
      await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
    } catch (error) {
      if (this.getMacScreenPermissionStatus() === 'granted') throw error;
      // The caller can open System Settings if the request was denied.
    }
  }

  async listVisibleWindowTitles(): Promise<string[]> {
    if (process.platform === 'darwin' && this.getMacScreenPermissionStatus() === 'denied') {
      return [];
    }
    const sources = await desktopCapturer.getSources({
      types: ['window'],
      thumbnailSize: { width: 1, height: 1 },
      fetchWindowIcons: false,
    });
    return sources.map((s) => s.name).filter((name) => Boolean(name && name.trim()));
  }

  async captureAllMonitors(params: {
    quality: number;
    maxWidth: number;
  }): Promise<CapturedDisplayFrame[]> {
    if (process.platform === 'darwin') {
      const status = this.getMacScreenPermissionStatus();
      if (status === 'denied' || status === 'restricted') {
        throw new Error(
          'macOS Screen Recording permission is denied. Enable Employee Monitor in System Settings -> Privacy & Security -> Screen Recording.',
        );
      }
    }

    const displays = screen.getAllDisplays();
    let targetW = params.maxWidth;
    let targetH = Math.round(params.maxWidth * 0.75);

    for (const display of displays) {
      const physW = Math.round(display.size.width * display.scaleFactor);
      const physH = Math.round(display.size.height * display.scaleFactor);
      const boundedW = Math.min(physW, params.maxWidth);
      const boundedH = Math.round((boundedW / Math.max(1, physW)) * physH);
      targetW = Math.max(targetW, boundedW);
      targetH = Math.max(targetH, boundedH);
    }

    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: targetW, height: targetH },
    });

    if (sources.length === 0) {
      throw new Error('No display screen sources returned by the operating system.');
    }

    const displayIndexMap = new Map<string, number>();
    displays.forEach((d, idx) => {
      displayIndexMap.set(String(d.id), idx + 1);
    });

    const frames: CapturedDisplayFrame[] = [];
    for (let i = 0; i < sources.length; i++) {
      const src = sources[i]!;
      let img = src.thumbnail;
      const size = img.getSize();
      if (size.width === 0 || size.height === 0) continue;

      if (size.width > params.maxWidth) {
        const resizedHeight = Math.max(1, Math.round((params.maxWidth / size.width) * size.height));
        img = img.resize({
          width: params.maxWidth,
          height: resizedHeight,
          quality: 'better',
        });
      }

      const finalSize = img.getSize();
      const jpegBuffer = img.toJPEG(Math.max(30, Math.min(100, params.quality)));
      const monitor = displayIndexMap.get(String(src.display_id)) ?? i + 1;

      frames.push({
        monitor,
        displayId: String(src.display_id || i + 1),
        width: finalSize.width,
        height: finalSize.height,
        jpegBuffer,
      });
    }

    if (frames.length === 0) {
      throw new Error(
        process.platform === 'darwin'
          ? 'Screen capture returned empty frames. Check macOS Screen Recording permission.'
          : 'Screen capture returned empty frames.',
      );
    }

    return frames.sort((a, b) => a.monitor - b.monitor);
  }
}
