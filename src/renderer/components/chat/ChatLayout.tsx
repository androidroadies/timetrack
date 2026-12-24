import type { ReactNode } from 'react';

export function ChatLayout({
  sidebar,
  main,
  rightPanel,
  onDismissRightPanel,
  expanded,
  hasSelection = false,
}: {
  sidebar: ReactNode;
  main: ReactNode;
  rightPanel?: ReactNode;
  onDismissRightPanel?: () => void;
  expanded: boolean;
  hasSelection?: boolean;
}) {
  return (
    <div
      className={`relative flex min-h-0 w-full flex-1 overflow-hidden rounded-xl border ${
        expanded ? 'min-h-[440px]' : 'min-h-[360px]'
      }`}
      style={{ borderColor: 'var(--dt-border)', background: 'var(--dt-surface)' }}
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
        } h-full min-h-0 min-w-0 flex-1 flex-col`}
        style={{ background: 'var(--dt-bg)' }}
      >
        {main}
      </div>
      {rightPanel && (
        <>
          <div
            aria-hidden="true"
            onClick={onDismissRightPanel}
            className="absolute inset-0 z-10 bg-black/50 backdrop-blur-[1px] md:hidden"
          />
          <div className="absolute inset-y-0 right-0 z-20 flex max-w-[85%] shadow-2xl md:static md:z-auto md:max-w-none md:shadow-none">
            {rightPanel}
          </div>
        </>
      )}
    </div>
  );
}
