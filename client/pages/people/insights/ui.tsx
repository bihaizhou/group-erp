import { useState, type ReactNode } from 'react';
import { Button } from '#components/ui/button';
import {
  Card,
  CardHeader,
  CardTitle,
  CardContent,
  CardDescription,
} from '#components/ui/card';
import {
  Table,
  TableBody,
  TableHead,
  TableHeader,
  TableCell,
  TableRow,
} from '#components/ui/table';
import { PeopleSelect } from '../controls.js';
import { useTalent } from './use-talent.js';
import type { Choice } from '../../../../shared/talent.js';
export function Box({
  title,
  hint,
  action,
  children,
}: {
  title: string;
  hint?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Card>
      <CardHeader className='flex flex-wrap items-center justify-between gap-3'>
        <div className='min-w-0 space-y-1'>
          <CardTitle>{title}</CardTitle>
          {hint && <CardDescription>{hint}</CardDescription>}
        </div>
        {action}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}
export function Nav({
  keys,
  value,
  set,
}: {
  keys: string[];
  value: string;
  set: (v: string) => void;
}) {
  const { tr } = useTalent();
  return (
    <div className='flex flex-wrap items-center gap-1 rounded-lg border bg-card p-1'>
      {keys.map((k) => (
        <Button
          type='button'
          size='sm'
          variant={k === value ? 'secondary' : 'ghost'}
          key={k}
          aria-pressed={k === value}
          onClick={() => set(k)}
        >
          {tr(k)}
        </Button>
      ))}
    </div>
  );
}
export function Pick({
  value,
  set,
  items,
  label,
  empty,
}: {
  value: string;
  set: (v: string) => void;
  items: Choice[];
  label: string;
  empty?: string;
}) {
  return (
    <PeopleSelect
      value={value}
      onChange={set}
      label={label}
      items={[
        ...(empty ? [{ value: '', label: empty }] : []),
        ...items.map((i) => ({ label: i.name, value: i.id })),
      ]}
      selectedLabel={
        items.find((i) => i.id === value)?.name ?? (value ? '—' : empty)
      }
    />
  );
}
export type GridRow = [id: string, ...cells: ReactNode[]];

export function Grid({
  heads,
  rows,
  nums = [],
  keys = [],
  limit = 10,
}: {
  heads: (string | Choice)[];
  rows: GridRow[];
  nums?: number[];
  keys?: number[];
  limit?: number;
}) {
  const [all, setAll] = useState(false);
  const { tr } = useTalent();
  if (!rows.length)
    return (
      <p className='py-5 text-center text-sm text-muted-foreground'>
        {tr('none')}
      </p>
    );
  const columns = heads.map((head) =>
    typeof head === 'string' ? { id: head, name: tr(head) } : head,
  );
  return (
    <div className='min-w-0 space-y-2'>
      <div className='overflow-hidden rounded-lg border'>
        <Table>
          <TableHeader>
            <TableRow>
              {columns.map((h, i) => (
                <TableHead
                  key={h.id}
                  className={nums.includes(i) ? 'text-right' : ''}
                >
                  {h.name}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.slice(0, all ? rows.length : limit).map(([id, ...cells]) => (
              <TableRow key={id}>
                {columns.map((column, j) => (
                  <TableCell
                    key={column.id}
                    className={
                      nums.includes(j)
                        ? 'text-right tabular-nums'
                        : j === 0
                          ? 'font-medium'
                          : 'max-w-80 whitespace-normal'
                    }
                    data-figure={
                      keys.includes(j)
                        ? 'key'
                        : nums.includes(j)
                          ? 'value'
                          : undefined
                    }
                  >
                    {cells[j] ?? '—'}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {rows.length > limit && (
        <Button size='sm' variant='ghost' onClick={() => setAll(!all)}>
          {tr(all ? 'fold' : 'more')} · {rows.length}
        </Button>
      )}
    </div>
  );
}
export function Notice({ children }: { children: ReactNode }) {
  return (
    <div className='text-xs leading-5 text-muted-foreground'>{children}</div>
  );
}
