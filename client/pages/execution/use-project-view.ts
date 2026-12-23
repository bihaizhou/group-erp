import { useState } from 'react';
import { useReadIdentity } from '#hooks/use-read-identity';

export const metrics = ['price', 'amount', 'perTon', 'qty', 'futures'] as const;
export type Metric = (typeof metrics)[number];
export type ProjectView = {
  months: 3 | 6 | 12;
  metric: Metric;
  product: string;
  average: boolean;
  futures: boolean;
};
const defaults: ProjectView = {
  months: 6,
  metric: 'price',
  product: '',
  average: true,
  futures: true,
};

function read(key: string): ProjectView {
  try {
    const stored = JSON.parse(
      localStorage.getItem(key) ?? 'null',
    ) as Partial<ProjectView> | null;
    if (
      stored &&
      stored.metric &&
      metrics.includes(stored.metric) &&
      stored.months &&
      [3, 6, 12].includes(stored.months) &&
      typeof stored.product === 'string' &&
      typeof stored.average === 'boolean' &&
      typeof stored.futures === 'boolean'
    )
      return { ...defaults, ...stored };
  } catch {
    /* Browser storage can be disabled. */
  }
  return defaults;
}
export function useProjectView() {
  const { identity } = useReadIdentity();
  const key = 'sales-comparison-v1:' + String(identity[0]);
  const [session, setSession] = useState<{ key: string; view: ProjectView }>();
  const view = session?.key === key ? session.view : read(key);
  const change = (patch: Partial<ProjectView>) => {
    const next = { ...view, ...patch };
    setSession({ key, view: next });
    try {
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      /* Keep this session's selection. */
    }
  };
  return { view, change };
}
