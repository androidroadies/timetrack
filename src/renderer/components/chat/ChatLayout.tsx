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
  return (
    <div
      className={`flex min-h-0 w-full flex-1 overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950 ${
        expanded ? 'min-h-[480px]' : 'min-h-[380px]'
      }`}
    >
      <div
        className={`${
          hasSelection ? 'hidden md:block' : 'block'
        } h-full min-h-0 w-full shrink-0 md:w-64 lg:w-72`}
      >
        {sidebar}
      </div>
      <div
        className={`${
          hasSelection ? 'flex' : 'hidden md:flex'
        } h-full min-h-0 min-w-0 flex-1 flex-col bg-black`}
      >
        {main}
      </div>
      {rightPanel}
    </div>
  );
}
