import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { PageHeader } from './page-header.js';
import './dashboard-banner.css';

export type BannerMetric = {
  label: string;
  value: ReactNode;
  to?: string;
  attention?: boolean;
};

export function DashboardBanner({
  title,
  scope,
  metrics,
  actions,
}: {
  title: string;
  scope?: string;
  metrics: BannerMetric[];
  actions: ReactNode;
}) {
  return (
    <div className='board-banner'>
      <div className='board-heading'>
        <PageHeader title={title} description={scope} />
      </div>
      {metrics.length > 0 && (
        <dl className='board-metrics'>
          {metrics.map(({ label, value, to, attention }) => (
            <div key={label} data-attention={attention || undefined}>
              <dt>{label}</dt>
              <dd>{to ? <Link to={to}>{value}</Link> : value}</dd>
            </div>
          ))}
        </dl>
      )}
      <div className='board-actions'>{actions}</div>
    </div>
  );
}
