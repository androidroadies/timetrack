import type { ReactNode } from 'react';

export function ChatLayout({
  sidebar,
  main,
  rightPanel,
  expanded,
}: {
  sidebar: ReactNode;
  main: ReactNode;
  rightPanel?: ReactNode;
  expanded: boolean;
}) {
  return (
    <div
      className={`flex overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950 ${
        expanded ? 'h-[620px] w-full max-w-5xl' : 'h-[480px] w-full'
      }`}
    >
      <div className={expanded ? 'w-72 shrink-0' : 'w-52 shrink-0'}>{sidebar}</div>
      <div className="flex min-w-0 flex-1 flex-col bg-black">{main}</div>
      {rightPanel}
    </div>
  );
}
