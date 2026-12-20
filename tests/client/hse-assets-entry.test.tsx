import { answerApi } from '@nocobase/app-testing/client';
import { apiClientToken } from '@nocobase/app-client';
import {
  AuthorizationClient,
  authorizationClientToken,
} from '@nocobase/app-plugin-authorization/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';
import en from '../../client/locales/en-US.js';
import Assets from '../../client/pages/assets/index.js';
import Actions from '../../client/pages/hse/actions.js';
import Hazards from '../../client/pages/hse/hazards.js';
import Incidents from '../../client/pages/hse/incidents.js';
import packageMetadata from '../../package.json' with { type: 'json' };
import { renderSettingsClient } from '../helpers/settings-client.js';

const links = [
  { path: 'assets', query: 'fromReceiptId=receipt', Page: Assets },
  { path: 'hse/actions', query: 'sourceType=hazard', Page: Actions },
  { path: 'hse/hazards', query: 'source=inspection', Page: Hazards },
];

async function mount(
  { path, query, Page }: (typeof links)[number],
  manage: boolean,
  report = false,
  actionPage?: boolean,
  waitOptions?: Promise<void>,
) {
  const client = new QueryClient();
  const requested: string[] = [];
  const data = ['in_stock', 'assigned', 'scrapped', 'pending'].map((s) => ({
    id: s,
    name: s,
    code: s,
    subjectId: 'company',
    status: s === 'pending' ? 'assigned' : s,
    scrapPending: s === 'pending',
    version: 1,
  }));
  await renderSettingsClient(
    <QueryClientProvider client={client}>
      <Page />
    </QueryClientProvider>,
    {
      route: `/functions/${path}?subjectId=company&${query}`,
      namespace: packageMetadata.name,
      namespaces: { [packageMetadata.name]: en },
      services: (app) =>
        app.container.instance(
          authorizationClientToken,
          new AuthorizationClient(app.container.resolve(apiClientToken)),
        ),
      fetch: answerApi(async ({ path: url }) => {
        requested.push(url);
        if (url === 'authorization/permissions')
          return {
            data: {
              unrestricted: false,
              permissions: actionPage
                ? [
                    {
                      resource: { type: 'page', id: 'hse-actions' },
                      actions: ['access'],
                    },
                  ]
                : [],
            },
          };
        if (url === 'page-field-visibility/effective')
          return { data: { configured: false, fields: [], visible: [] } };
        if (url === 'assets/options' || url === 'hse/options') {
          await waitOptions;
          return {
            data: {
              subjects: [{ id: 'company', name: 'Plant' }],
              units: [],
              employees: [],
              categories: [],
              permissions: { manage, report, approve: false },
            },
          };
        }
        const rows =
          url === 'assets'
            ? data
            : url === path && actionPage !== undefined
              ? [
                  {
                    id: 'example',
                    status: Page === Hazards ? 'open' : 'reported',
                    subjectId: 'company',
                    version: 1,
                    description: 'Inspection follow-up',
                    incidentNo: 'IN-001',
                    type: 'fire',
                    severity: 'minor',
                    level: 'general',
                    occurredAt: '2026-12-16T00:00:00.000Z',
                    discoveredAt: '2026-12-16',
                    history: [],
                  },
                ]
              : [];
        return {
          data: rows,
          meta: { total: rows.length, page: 1, pageSize: 20 },
        };
      }),
    },
  );
  await waitFor(() => {
    expect(requested).toContain(path);
    expect(client.isFetching()).toBe(0);
  });
  return requested;
}

for (const link of links) {
  it(`keeps a linked ${link.path} form and its source picker closed for a reader`, async () => {
    const requests = await mount(link, false);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(requests).not.toContain('hse/inspections');
    if (link.path === 'hse/actions')
      expect(requests).not.toContain('hse/hazards');
  });
  it(`opens a linked ${link.path} form for an authorized creator`, async () => {
    await mount(link, link.path === 'assets', link.path !== 'assets');
    expect(await screen.findByRole('dialog')).toBeTruthy();
  });
}

it('defaults direct hazard entry to the employee report source and requires a reference for inspection findings', async () => {
  await mount({ path: 'hse/hazards', query: '', Page: Hazards }, false, true);
  fireEvent.click(
    await screen.findByRole('button', { name: en.hse.createHazard }),
  );
  const source = await screen.findByRole<HTMLSelectElement>('combobox', {
    name: en.hse.fields.source,
  });
  expect(source.value).toBe('report');
  fireEvent.change(source, { target: { value: 'inspection' } });
  expect(await screen.findByLabelText(en.hse.fields.sourceRef)).toBeTruthy();
  fireEvent.change(source, { target: { value: 'report' } });
  expect(screen.queryByLabelText(en.hse.fields.sourceRef)).toBeNull();
});

for (const [path, Page] of [
  ['hse/hazards', Hazards],
  ['hse/incidents', Incidents],
] as const) {
  for (const access of [false, true]) {
    it(`checks corrective action destination permission (${access}) from ${path}`, async () => {
      await mount({ path, Page, query: '' }, false, true, access);
      expect(
        await screen.findByText(
          Page === Hazards ? 'Inspection follow-up' : 'IN-001',
        ),
      ).toBeTruthy();
      if (access) {
        const label = await screen.findByText(en.hse.createActionLink);
        expect(label.closest('a')?.getAttribute('href')).toContain(
          '/hse/actions?',
        );
      } else {
        expect(screen.queryByText(en.hse.createActionLink)).toBeNull();
      }
    });
  }
}

it('selects only eligible assets and allows returns only for assigned assets', async () => {
  await mount({ path: 'assets', query: '', Page: Assets }, true);
  const check = (id: string) =>
    screen.getByRole<HTMLInputElement>('checkbox', { name: id });
  const bulkReturn = () =>
    screen.getByRole<HTMLButtonElement>('button', {
      name: en.assets.bulkReturn,
    });
  const all = await screen.findByRole('checkbox', {
    name: en.assets.selectAll,
  });
  fireEvent.click(all);
  expect(check('scrapped').disabled).toBe(true);
  expect(check('pending').disabled).toBe(true);
  expect(check('scrapped').checked).toBe(false);
  expect(check('pending').checked).toBe(false);
  expect(check('assigned').checked).toBe(true);
  expect(bulkReturn().disabled).toBe(true);
  fireEvent.click(check('in_stock'));
  expect(bulkReturn().disabled).toBe(false);
  fireEvent.click(bulkReturn());
  expect(await screen.findByRole('dialog')).toBeTruthy();
});

it.each(links)(
  'waits for real permissions before showing the read-only message on $path',
  async (link) => {
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const view = mount({ ...link, query: '' }, false, false, undefined, gate);
    try {
      await screen.findByRole('heading', { level: 1 });
      expect(screen.queryByText(en.common.readOnlyView)).toBeNull();
    } finally {
      finish();
      await view;
    }
    expect(screen.getByText(en.common.readOnlyView)).toBeVisible();
  },
);
