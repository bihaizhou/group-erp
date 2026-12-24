import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import {
  DashboardMetric,
  DashboardMetricGrid,
} from '../../client/components/module-dashboard/dashboard.js';
import { PageContainer } from '../../client/components/page-container.js';
import { SupplyChainTable } from '../../client/components/supply-chain-table.js';
import { renderSettingsClient } from '../helpers/settings-client.js';

it('keeps zero, unknown and loading quantities distinct and links only the actionable measure', async () => {
  await renderSettingsClient(
    <PageContainer className='performance-board'>
      <DashboardMetricGrid>
        <DashboardMetric
          label='Received'
          value={0}
          unit='t'
          to='/receipts?state=open'
        />
        <DashboardMetric label='Used' value={null} unit='t' />
        <DashboardMetric label='Balance' value={123} unit='t' isLoading />
      </DashboardMetricGrid>
    </PageContainer>,
  );
  const link = await screen.findByRole('link', { name: /Received/ });
  expect(link).toHaveAttribute('href', '/receipts?state=open');
  expect(link).toHaveTextContent('0 t');
  expect(within(link).getByText('t').tagName).toBe('SMALL');
  const strip = link.closest('[data-metric-strip]');
  expect(strip?.querySelectorAll('a')).toHaveLength(1);
  expect(strip?.querySelectorAll('[data-metric-value]')).toHaveLength(2);
  expect(screen.getByText('—')).toBeVisible();
  expect(screen.getAllByText('t')).toHaveLength(1);
  expect(strip?.querySelector('[data-slot="skeleton"]')).toBeInTheDocument();
  expect(screen.queryByText('123')).toBeNull();
});

it('aligns numeric headings with their cells without losing the server sort action', async () => {
  const user = userEvent.setup();
  const onSorting = vi.fn();
  await renderSettingsClient(
    <PageContainer>
      <SupplyChainTable
        rows={[{ id: '1', name: 'Copper', amount: 125.75 }]}
        columns={[
          { accessorKey: 'name', header: 'Product' },
          { accessorKey: 'amount', header: 'Amount', meta: { numeric: true } },
        ]}
        total={1}
        page={1}
        pageSize={20}
        empty='No results'
        sorting={[]}
        onSorting={onSorting}
      />
    </PageContainer>,
  );
  const head = await screen.findByRole('columnheader', { name: 'Amount' });
  expect(head).toHaveClass('text-right');
  expect(head).toHaveAttribute('aria-sort', 'none');
  expect(screen.getByRole('cell', { name: '125.75' })).toHaveClass(
    'text-right',
    'tabular-nums',
  );
  expect(screen.getByRole('cell', { name: 'Copper' })).not.toHaveClass(
    'text-right',
  );
  await user.click(within(head).getByRole('button'));
  expect(onSorting).toHaveBeenCalledWith([{ id: 'amount', desc: true }]);
});
