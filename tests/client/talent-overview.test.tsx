import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it } from 'vitest';
import en from '../../client/locales/en-US.js';
import { Matrix } from '../../client/pages/people/insights/analysis.js';
import { Grid } from '../../client/pages/people/insights/ui.js';
import { initialLayout, type Company } from '../../shared/talent.js';
import packageMetadata from '../../package.json' with { type: 'json' };
import { renderSettingsClient } from '../helpers/settings-client.js';

const options = {
  route: '/human-resources',
  namespace: packageMetadata.name,
  namespaces: { [packageMetadata.name]: en },
};

it('drills down to a reviewed cell and keeps unclassified staff in a separate list', async () => {
  const user = userEvent.setup();
  const c = {
    id: 'plant',
    name: 'Plant',
    layout: initialLayout(),
    summary: {
      jobs: [],
      members: ['Alice', 'Bob'].map((name, i) => ({
        name,
        id: name,
        cell: i ? 'unrated' : '22',
        performance: i ? null : 4.5,
        potential: i ? null : 4.8,
        skills: {},
        evidence: i ? '' : 'Qualified instructor',
        history: [],
        plans: [],
        profileId: '',
      })),
    },
  } as unknown as Company;
  await renderSettingsClient(<Matrix cs={[c]} dimensions={[]} />, options);
  expect(await screen.findByText(/Qualified instructor/)).toBeVisible();
  await user.click(screen.getByRole('button', { name: /Strong candidate.*1/ }));
  expect(screen.queryByRole('button', { name: 'Bob' })).toBeNull();
  await user.click(screen.getByRole('button', { name: /Unclassified.*1/ }));
  expect(screen.getByRole('button', { name: 'Bob' })).toBeVisible();
  expect(screen.queryByText(/Qualified instructor/)).toBeNull();
});

it('selects the correct company for a shared employee and resets the open history without granting profile access', async () => {
  const user = userEvent.setup();
  const companies = ['East', 'West'].map((id) => ({
    id,
    name: id,
    layout: initialLayout(),
    summary: {
      jobs: [],
      members: [
        {
          id: 'employee',
          name: 'Alex',
          cell: 'unrated',
          skills: {},
          evidence: id + ' review',
          history: [
            { period: '2026-10', ratings: '4' },
            { period: '2026-10', ratings: '4' },
          ],
          plans: [],
          profileId: 'profile',
        },
      ],
    },
  })) as unknown as Company[];
  await renderSettingsClient(
    <Matrix cs={companies} dimensions={[]} />,
    options,
  );
  expect(await screen.findByText(/East review/)).toBeVisible();
  await user.click(screen.getByRole('button', { name: /Past ratings/ }));
  expect(await screen.findAllByText('2026-10 · 4')).toHaveLength(2);
  await user.click(screen.getAllByRole('button', { name: 'Alex' })[1]);
  expect(screen.getByText(/West review/)).toBeVisible();
  expect(screen.queryByText(/East review/)).toBeNull();
  expect(screen.getByRole('button', { name: /Past ratings/ })).toHaveAttribute(
    'aria-expanded',
    'false',
  );
  expect(screen.queryByRole('link', { name: 'View profile' })).toBeNull();
});

it('keeps cells with their row and dimension when equal labels are reordered', async () => {
  const user = userEvent.setup();
  function Board() {
    const [reverse, setReverse] = useState(false);
    const rows = reverse ? ['west', 'east'] : ['east', 'west'];
    const columns = reverse ? ['quality', 'safety'] : ['safety', 'quality'];
    return (
      <>
        <button type='button' onClick={() => setReverse(true)}>
          Reorder
        </button>
        <Grid
          heads={columns.map((id) => ({ id, name: 'Score' }))}
          rows={rows.map((id) => [
            id,
            ...columns.map((column) => id + '-' + column),
          ])}
        />
      </>
    );
  }
  await renderSettingsClient(<Board />, options);
  const cell = await screen.findByRole('cell', { name: 'east-safety' });
  const header = screen.getAllByRole('columnheader', { name: 'Score' })[0];
  await user.click(screen.getByRole('button', { name: 'Reorder' }));
  expect(screen.getAllByRole('columnheader', { name: 'Score' })[1]).toBe(
    header,
  );
  expect(screen.getAllByRole('cell')[3]).toBe(cell);
  expect(cell).toHaveTextContent('east-safety');
});
