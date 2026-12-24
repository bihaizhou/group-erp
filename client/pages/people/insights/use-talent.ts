import { useTranslation } from '@nocobase/i18n/client';
import {
  metricKey,
  type Metric,
  type Company,
} from '../../../../shared/talent.js';
import { createContext } from 'react';
export const ProfileAccessContext = createContext(false);
export function useTalent() {
  const { t, i18n } = useTranslation();
  const tr = (k: string) => String(t(('talent.' + k) as never));
  const num = (v: number | null | undefined, d = 0) =>
    v == null
      ? '—'
      : v.toLocaleString(i18n.language, { maximumFractionDigits: d });
  const pct = (a: number | null, b: number | null) =>
    a === null || !b ? '—' : num((a / b) * 100, 1) + '%';
  function title(m: Metric) {
    if (m.name) return m.name;
    if (m.op === 'value' && m.factor === 1) return tr(m.left);
    const key = m.left + '_' + m.right;
    const known: Record<string, number> = {
      ready_critical: 100,
      onTime_due: 100,
      reviewed_staff: 100,
      qualified_reviewed: 100,
      left_average: 100,
      processed_average: 1,
      sales_average: 1,
      output_average: 1,
      profit_average: 1,
      labor_processed: 1,
      average_processed: 10000,
      processed_hours: 1,
      managers_staff: 100,
      early_newHires: 100,
    };
    if (m.op === '/' && known[key] === m.factor) return tr(key);
    return (
      tr(m.left) +
      (m.op === 'value' ? '' : ' ' + m.op + ' ' + tr(m.right)) +
      (m.factor === 1 ? '' : ' × ' + num(m.factor, 5))
    );
  }
  const fmt = (v: number | null | undefined, m: Metric) =>
    num(v, m.digits) + (v != null && m.unit ? ' ' + m.unit : '');
  return { tr, t, num, pct, title, fmt };
}
export function sameMetric(co: Company, m: Metric) {
  return co.layout.metrics.some(
    (v) => v.visible && metricKey(v) === metricKey(m) && v.unit === m.unit,
  );
}
