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
      className={`flex w-full overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950 ${
        expanded ? 'h-[620px]' : 'h-[480px] md:h-[560px]'
      }`}
    >
      <div
        className={`${
          hasSelection ? 'hidden md:block' : 'block'
        } h-full w-full shrink-0 md:w-72`}
      >
        {sidebar}
      </div>
      <div
        className={`${
          hasSelection ? 'flex' : 'hidden md:flex'
        } h-full min-w-0 flex-1 flex-col bg-black`}
      >
        {main}
      </div>
      {rightPanel}
    </div>
  );
}
