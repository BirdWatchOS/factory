/** Factory's wordmark: a plain square mark and the name. */
export function FactoryMark({ compact = false }: { compact?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2 font-semibold tracking-tight">
      <svg viewBox="0 0 24 24" className="size-5" aria-hidden="true">
        <rect x="2" y="2" width="20" height="20" rx="5" className="fill-primary" />
        <path
          d="M7 17V7h9M7 12h6"
          className="stroke-primary-foreground"
          strokeWidth="2.2"
          fill="none"
          strokeLinecap="round"
        />
      </svg>
      {compact ? null : <span>Factory</span>}
    </span>
  );
}
