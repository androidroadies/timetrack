import type { ReactNode } from 'react';

export function ChatLayout({
  sidebar,
  main,
  rightPanel,
  expanded,
  hasSelection = false,
}: {
  sidebar: ReactNode;
  main: ReactNode;
  rightPanel?: ReactNode;
  expanded: boolean;
  hasSelection?: boolean;
}) {
  if (!expanded) {
    return (
      <div className="flex h-[440px] w-full flex-col overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950">
        {!hasSelection ? (
          <div className="h-full w-full">{sidebar}</div>
        ) : (
          <div className="flex h-full w-full flex-col bg-black">{main}</div>
        )}
      </div>
    );
  }

  return (
    <div className="flex h-[620px] w-full max-w-5xl overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950">
      <div className="w-72 shrink-0">{sidebar}</div>
      <div className="flex min-w-0 flex-1 flex-col bg-black">{main}</div>
      {rightPanel}
    </div>
  );
}
