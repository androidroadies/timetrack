import { Download } from 'lucide-react';

export const LATEST_RELEASE_PAGE = 'https://github.com/androidroadies/timetrack/releases/latest';
export const LATEST_RELEASE_API = 'https://api.github.com/repos/androidroadies/timetrack/releases/latest';

export interface AppDownloadInfo {
  url: string;
  version: string | null;
  armUrl: string | null;
  intelUrl: string | null;
}

export function MacDownloadLinks({
  armUrl,
  intelUrl,
  large = true,
}: {
  armUrl: string | null;
  intelUrl: string | null;
  large?: boolean;
}) {
  const className = large ? 'btn btn-secondary btn-lg' : 'btn btn-secondary';
  const iconSize = large ? 16 : 14;
  return (
    <>
      <a className={className} href={armUrl ?? LATEST_RELEASE_PAGE} target="_blank" rel="noreferrer">
        <Download size={iconSize} />
        <span>Mac · Apple silicon</span>
      </a>
      <a className={className} href={intelUrl ?? LATEST_RELEASE_PAGE} target="_blank" rel="noreferrer">
        <Download size={iconSize} />
        <span>Mac · Intel</span>
      </a>
    </>
  );
}
