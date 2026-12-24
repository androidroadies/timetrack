export function UnreadBadge({ count, inverted = false }: { count: number; inverted?: boolean }) {
  if (count <= 0) return null;
  return (
    <span
      className="inline-flex min-w-[18px] items-center justify-center rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none"
      style={
        inverted
          ? { background: '#ffffff', color: 'var(--dt-accent-hover)' }
          : { background: 'var(--dt-accent)', color: '#ffffff' }
      }
    >
      {count > 99 ? '99+' : count}
    </span>
  );
}
