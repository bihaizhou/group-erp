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
  kind,
}: {
  title: string;
  scope?: string;
  metrics: BannerMetric[];
  actions: ReactNode;
  kind: 'operations' | 'sales';
}) {
  return (
    <div className='board-banner' data-board-kind={kind}>
      <div className='board-heading'>
        <svg
          className='board-mark'
          aria-hidden
          viewBox='0 0 60 64'
          fill='none'
          strokeLinejoin='round'
          strokeWidth='1.4'
        >
          <path
            d='M3 44 30 29l27 15-27 15Z'
            fill='#1184de'
            fillOpacity='.42'
            stroke='#43a6ed'
          />
          <path
            d='M3 32 30 17l27 15-27 15Z'
            fill='#0b7dad'
            fillOpacity='.82'
            stroke='#39d7f6'
          />
          <path d='M3 20 30 5l27 15-27 15Z' fill='#147da5' stroke='#6fffe7' />
          <path d='M3 20 30 5v15Z' fill='#50efcf' />
          <path d='M3 20h27v15Z' fill='#21bad1' />
          <path d='m30 5 27 15H30Z' fill='#81faeb' />
        </svg>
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
