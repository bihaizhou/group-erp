import { useState } from 'react';
import { useReadIdentity } from '#hooks/use-read-identity';
import {
  resolveCanvasColor,
  resolveChartTokens,
  useChartThemeVersion,
} from '#lib/chart-tokens';

export function usePriceColors() {
  useChartThemeVersion();
  const theme = resolveChartTokens();
  const mix = (a: string, b: string, pct: number) =>
    resolveCanvasColor(
      'color-mix(in srgb, ' + a + ' ' + pct + '%, ' + b + ')',
      a,
    );
  const ink = mix(theme.textColor, theme.cardBg, 74);
  const muted = mix(theme.mutedColor, theme.cardBg, 78);
  const blue = mix(theme.palette[0], theme.mutedColor, 42);
  return {
    theme,
    muted,
    colors: [blue, ink, ink, mix(blue, theme.cardBg, 73), blue, muted],
  };
}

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
