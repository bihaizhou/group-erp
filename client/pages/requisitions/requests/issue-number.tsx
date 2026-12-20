// Keep the full number available for verification. A suffix alone is not unique.
export function IssueNumber({
  code,
  compact,
}: {
  code: string;
  compact?: boolean;
}) {
  return (
    <span
      title={code}
      className={
        compact
          ? 'flex min-w-0 font-mono text-xs'
          : 'font-mono text-xs break-all'
      }
    >
      <span className={compact ? 'truncate' : undefined}>
        {code.slice(0, -8)}
      </span>
      <strong className='shrink-0 rounded bg-primary/10 text-primary'>
        {code.slice(-8)}
      </strong>
    </span>
  );
}
