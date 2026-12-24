import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import en from '../../client/locales/en-US.js';
import { Matrix } from '../../client/pages/people/insights/analysis.js';
import { initialLayout, type Company } from '../../shared/talent.js';
import packageMetadata from '../../package.json' with { type: 'json' };
import { renderSettingsClient } from '../helpers/settings-client.js';

it('drills down to a reviewed cell and keeps unclassified staff in a separate list', async () => {
  const user = userEvent.setup();
  const c = {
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
  await renderSettingsClient(<Matrix cs={[c]} dimensions={[]} />, {
    route: '/human-resources',
    namespace: packageMetadata.name,
    namespaces: { [packageMetadata.name]: en },
  });
  expect(await screen.findByText(/Qualified instructor/)).toBeVisible();
  await user.click(screen.getByRole('button', { name: /Strong candidate.*1/ }));
  expect(screen.queryByRole('button', { name: 'Bob' })).toBeNull();
  await user.click(screen.getByRole('button', { name: /Unclassified.*1/ }));
  expect(screen.getByRole('button', { name: 'Bob' })).toBeVisible();
  expect(screen.queryByText(/Qualified instructor/)).toBeNull();
});
