import { useSearchParams } from 'react-router';
import { answerApi } from '@nocobase/app-testing/client';
import { apiClientToken } from '@nocobase/app-client';
import {
  AuthorizationClient,
  authorizationClientToken,
} from '@nocobase/app-plugin-authorization/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it } from 'vitest';
import { renderSettingsClient } from '../helpers/settings-client.js';
import en from '../../client/locales/en-US.js';
import meta from '../../package.json' with { type: 'json' };
import { SalesMarket } from '../../client/pages/execution/sales-market.js';

function ScopedMarket() {
  const [params] = useSearchParams();
  const active = params.get('subjectId') ?? 'A';
  return <SalesMarket subjectId={active} company={'Project ' + active} />;
}
async function mount(
  publish = false,
  client = new QueryClient(),
  offline: (path: string) => boolean = () => false,
  street = '',
  submissions: unknown[] = [],
  inviting = false,
  hideQuantity = false,
  otherMetals = false,
  history = 0,
) {
  const actions: string[] = [];
  const warehouse = {
    id: 'WH',
    name: 'Depot',
    unit: 't',
    unitId: 'ton',
    used: '98',
    capacity: '100',
    percent: 98,
    warning: 'near',
    remaining: '2',
    warnPercent: 90,
    version: 1,
    products: ['metal', 'sand'].map((kind) => ({
      id: kind,
      kind,
      name: kind === 'metal' ? 'Aluminium' : 'Fine sand',
      code: kind,
      unit: 't',
      quantity: '49',
      reserved: '10',
      available: '39',
      active: true,
    })),
  };
  const lot = {
    id: 'L',
    goodsId: '500',
    product: 'Aluminium',
    warehouseId: 'WH',
    skuId: 'metal',
    quantity: '4',
    unit: 't',
    state: 'active',
    method: '0',
    owner: true,
    snapshot: {
      status: '0',
      price: '1100',
      decision: inviting ? '' : 'OPEN',
      inviteOpen: inviting,
      deadline: Date.now() + 60000,
      commentId: '99',
    },
  };
  await renderSettingsClient(
    <QueryClientProvider client={client}>
      <ScopedMarket />
    </QueryClientProvider>,
    {
      route:
        '/functions/sales/overview?subjectId=A' +
        (publish
          ? '&skuId=metal&customerId=C&lotId=L&pressure=1&marketPublish=metal&warehouseId=WH'
          : ''),
      namespace: meta.name,
      namespaces: { [meta.name]: en },
      services: (app) => {
        app.container.instance(
          authorizationClientToken,
          new AuthorizationClient(app.container.resolve(apiClientToken)),
        );
      },
      fetch: answerApi(({ path, method, json }) => {
        if (path === 'authorization/permissions')
          return { data: { unrestricted: true, permissions: [] } };
        if (path === 'page-field-visibility/effective')
          return {
            data: {
              configured: hideQuantity,
              visible: [],
              writable: [],
              fields: hideQuantity
                ? [
                    {
                      resource: 'execution.document.line',
                      field: 'quantity',
                      visible: false,
                      writable: false,
                    },
                  ]
                : [],
            },
          };
        if (path === 'sales/market/options' && method === 'POST') {
          submissions.push(json);
          return { data: { id: 82 } };
        }
        if (path === 'sales/market/publish') {
          submissions.push(json);
          return { data: { id: 'lot' } };
        }
        if (path === 'sales/market/options')
          return {
            data: {
              roles: [{ id: 77, name: 'Sales' }],
              roleId: 77,
              addresses: [
                { id: 1, name: 'Warehouse Road', region: 'County' },
                { id: 2, name: 'PCD Gate 2', region: 'PCD' },
              ],
              warehouseAddress: street
                ? { province: 'P', city: 'C', area: 'D', street }
                : null,
              warehouseRevision: 3,
              defaultAddressId: 1,
              forceAddressMasked: false,
              forceCompanyMasked: true,
              forceEnterpriseQuoteOnly: false,
              labels: ['Scrap', 'Copper'],
              history: [
                {
                  id: '12',
                  info: 'Recycled aluminium',
                  companyAddrId: 81,
                  method: '1',
                  quoteScope: '2',
                  addressMasked: true,
                  companyMasked: true,
                  media: [
                    {
                      url: 'https://assets.invalid/a.jpg',
                      path: '/profile/upload/day/a.jpg',
                      signature: 'test-only',
                      name: 'a.jpg',
                    },
                  ],
                  attachments: [],
                  invoice: '1',
                  tax: 9,
                  deposit: '5',
                  minNumber: 3,
                  diPrice: '0.25',
                  addPrice: '0.05',
                  quoteNumber: 4,
                  openBidTime: '2020-12-12T18:00',
                  label: 'Aluminium,Copper',
                },
              ],
            },
          };
        if (path === 'sales/market/invitation') {
          submissions.push(json);
          return {
            data: {
              goodsId: '500',
              product: 'Aluminium',
              quantity: '4',
              unit: 't',
              method: '0',
              scope: '1',
              region: 'County',
              close: '2032-05-12 10:00:00',
              code: null,
              photo: null,
            },
          };
        }
        if (path === 'sales/market/inventory') {
          if (hideQuantity) actions.push('hidden inventory requested');
          if (offline(path)) return new Response(null, { status: 503 });
          return {
            data: [
              ...(otherMetals
                ? [
                    {
                      ...warehouse,
                      id: 'Annex',
                      name: 'Second depot',
                      subjectId: 'A',
                      company: 'Project A',
                      products: [
                        warehouse.products[0],
                        { ...warehouse.products[0], id: 'alloy', code: 'AL2' },
                      ],
                    },
                  ]
                : []),
              {
                ...warehouse,
                id: 'B-WH',
                subjectId: 'B',
                company: 'Project B',
                name: 'Depot B',
                warning: 'unset',
                percent: null,
                capacity: '',
                remaining: null,
                products: [{ ...warehouse.products[0], quantity: '0' }],
              },
              { ...warehouse, subjectId: 'A', company: 'Project A' },
            ],
          };
        }
        if (path === 'sales/market/deals' && hideQuantity)
          actions.push('hidden quantity requested');
        if (path === 'sales/market/deals')
          return {
            data: {
              rows: [],
              symbol: null,
              latest: null,
              futures: {},
              forecast: 'staleQuote',
            },
          };
        if (path === 'sales/market' && offline(path))
          return new Response(null, { status: 503 });
        if (path === 'sales/market')
          return {
            data: {
              connected: true,
              visible: true,
              warehouses: [
                warehouse,
                {
                  ...warehouse,
                  id: 'B-WH',
                  name: 'Depot B',
                  products: [
                    { ...warehouse.products[0], quantity: '0', available: '0' },
                  ],
                },
              ],
              lots: [
                ...Array.from({ length: history }, (_, i) => ({
                  ...lot,
                  id: 'past-' + i,
                  product: 'Archived ' + i,
                  state: 'closed',
                  snapshot: { status: '3' },
                  close: '2024-01-01 10:00:00',
                })),
                { ...lot, close: '2032-05-12 10:00:00' },
                ...(otherMetals
                  ? [
                      {
                        ...lot,
                        id: 'Fe',
                        skuId: 'Fe',
                        product: 'Iron',
                        goodsId: '501',
                      },
                      {
                        ...lot,
                        id: 'Al-2',
                        warehouseId: 'B-WH',
                        goodsId: '502',
                        product: 'Other aluminium',
                      },
                    ]
                  : []),
              ],
              units: [{ id: 'ton', name: 't' }],
            },
          };
        if (path === 'sales/market/decision') {
          actions.push(path);
          lot.snapshot.decision = 'ACCEPTED';
          lot.snapshot.status = '2';
          lot.state = 'closed';
        }
        return { data: {} };
      }),
    },
  );
  return actions;
}
it('keeps one row per project and one column per SKU, and transposes without treating a missing stock record as zero', async () => {
  const user = userEvent.setup();
  await mount();
  const table = within(
    await screen.findByRole('table', { name: 'Product stock by project' }),
  );
  const axis = (role: 'columnheader' | 'rowheader') =>
    table.getAllByRole(role).map((cell) => cell.textContent);
  expect(axis('rowheader')).toEqual(['Project A', 'Project B']);
  expect(axis('columnheader')).toEqual([
    'Project company',
    'Aluminium metal',
    'Fine sand sand',
  ]);
  const cells = within(table.getAllByRole('row')[2]).getAllByRole('cell');
  expect(
    within(cells[0]).getByRole('button', { name: /Aluminium · 0 t/ }),
  ).toBeTruthy();
  expect(cells[1].textContent).toBe('—');
  expect(within(cells[1]).queryByRole('button')).toBeNull();
  await user.click(screen.getByRole('button', { name: 'By product' }));
  expect(axis('rowheader')).toEqual(['Aluminium metal', 'Fine sand sand']);
  expect(axis('columnheader')).toEqual(['Product', 'Project A', 'Project B']);
  await user.click(
    table.getByRole('button', { name: /Project B · Depot B · Aluminium/ }),
  );
  await screen.findByRole('heading', {
    name: 'Project B · Sales prices and shipments',
  });
  expect(
    screen
      .getByRole('button', { name: 'By product' })
      .getAttribute('aria-pressed'),
  ).toBe('true');
  await user.click(screen.getByRole('button', { name: 'By project' }));
  expect(
    screen
      .getByRole('button', { name: /Project B · Depot B · Aluminium/ })
      .getAttribute('aria-pressed'),
  ).toBe('true');
});
it('moves publication to the chart, keeps sand pricing and confirms only after reviewing the offer', async () => {
  const user = userEvent.setup(),
    actions = await mount();
  const table = await screen.findByRole('table', {
    name: 'Product stock by project',
  });
  expect(screen.queryByText(/Sales prices and shipments/)).toBeNull();
  for (const entry of within(table).getAllByRole('button', {
    name: /Project A · Depot/,
  })) {
    expect(within(entry).getByText('Near capacity')).toBeTruthy();
    expect(within(entry).getByText('98%')).toBeTruthy();
    expect(within(entry).getByText('Free 2 t')).toBeTruthy();
  }
  expect(screen.getByRole('button', { name: /Alerts only 1/ })).toBeTruthy();
  await user.click(
    within(table).getByRole('button', {
      name: /Project A · Depot · Aluminium · 49 t/,
    }),
  );
  expect(
    await screen.findByRole('heading', {
      name: 'Project A · Sales prices and shipments',
    }),
  ).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Request quotes' })).toBeTruthy();

  await user.click(
    screen.getByRole('combobox', { name: 'Select product and location' }),
  );
  await user.click(await screen.findByRole('option', { name: /Fine sand/ }));
  expect(
    screen.getByRole('button', { name: 'Update price' }).getAttribute('href'),
  ).toContain('skuId=sand&warehouseId=WH');
  expect(screen.queryByRole('button', { name: 'Confirm sale' })).toBeNull();
  await user.click(
    screen.getByRole('button', {
      name: /Project A · Depot · Aluminium · 49 t/,
    }),
  );
  expect(
    screen
      .getAllByRole('button', { name: 'Price analysis' })
      .at(-1)
      ?.getAttribute('href'),
  ).toContain('skuId=metal&lotId=L');
  await user.click(await screen.findByRole('button', { name: 'Confirm sale' }));
  const dialog = await screen.findByRole('alertdialog');
  expect(dialog.textContent).toContain('1100');
  expect(actions).toHaveLength(0);
  await user.click(
    within(dialog).getByRole('button', { name: 'Confirm sale' }),
  );
  await waitFor(() => expect(actions).toHaveLength(1));
  expect(await screen.findByText('Final price')).toBeTruthy();
});
it('shows only auction terms for the auction method and keeps the publication scoped to the selected product', async () => {
  const user = userEvent.setup();
  await mount(true);
  expect(
    await screen.findByText(/Publish to mini program · Aluminium/),
  ).toBeTruthy();
  expect(screen.queryByText(/Starting price/)).toBeNull();
  await user.selectOptions(
    screen.getByRole('combobox', { name: /Method/ }),
    '1',
  );
  expect(screen.getByText(/Starting price/)).toBeTruthy();
  expect(screen.getByText(/Bid increment/)).toBeTruthy();
});
it('loads the role, respects forced masking and clears expired history values', async () => {
  const user = userEvent.setup();
  await mount(true);
  const address = (await screen.findByRole('combobox', {
    name: /Company address/,
  })) as HTMLSelectElement;
  expect(address.value).toBe('1');
  expect(screen.getByText('Address shown to bidders · County')).toBeTruthy();
  await user.click(screen.getByLabelText('Mask address'));
  expect(
    screen.getByText('Address shown to bidders · Warehouse Road'),
  ).toBeTruthy();
  await user.click(screen.getByLabelText('Mask address'));
  expect(
    (screen.getByLabelText('Mask address') as HTMLInputElement).checked,
  ).toBe(true);
  expect(
    (screen.getByLabelText('Mask company') as HTMLInputElement).disabled,
  ).toBe(true);
  await user.click(screen.getByRole('button', { name: 'Recycled aluminium' }));
  await user.click(
    within(await screen.findByRole('alertdialog')).getByRole('button', {
      name: 'Use listing',
    }),
  );
  expect(await screen.findByDisplayValue('Recycled aluminium')).toBeTruthy();
  expect(address.value).toBe('1');
  expect(screen.queryByRole('button', { name: 'Remove Aluminium' })).toBeNull();
  expect(screen.getByTitle(/product name is included/)).toBeTruthy();
  expect(
    (document.querySelector('input[name="openBidTime"]') as HTMLInputElement)
      .value,
  ).toBe('');
  expect(
    (document.querySelector('select[name="tax"]') as HTMLSelectElement).value,
  ).toBe('9');
  expect(screen.getByRole('link', { name: 'a.jpg' })).toBeTruthy();
  expect(screen.getByDisplayValue('0.25')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Remove Copper' })).toBeTruthy();
});
it('defaults to masked addresses and separates local tag changes from shared address removal', async () => {
  const user = userEvent.setup();
  await mount(true);
  const location = (await screen.findByRole('combobox', {
    name: /Company address/,
  })) as HTMLSelectElement;
  await user.click(screen.getByRole('button', { name: 'Add tag' }));
  await user.click(screen.getByRole('button', { name: 'Scrap' }));
  expect(screen.getByRole('button', { name: 'Remove Scrap' })).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Delete address' }));
  const dialog = await screen.findByRole('alertdialog');
  expect(dialog.textContent).toContain('Warehouse Road');
  expect(location.value).toBe('1');
  await user.click(
    within(dialog).getByRole('button', { name: 'Delete address' }),
  );
  await waitFor(() => expect(location.value).toBe(''));
});
it('uses the warehouse match, supports overrides and keeps the product locked while filtering tags', async () => {
  const user = userEvent.setup();
  await mount(true, new QueryClient(), () => false, 'Gate 2');
  const address = (await screen.findByRole('combobox', {
    name: /Company address/,
  })) as HTMLSelectElement;
  expect(address.value).toBe('2');
  expect(screen.queryByRole('button', { name: 'Delete address' })).toBeNull();
  await user.selectOptions(address, '1');
  await user.click(
    screen.getByRole('button', { name: 'Restore warehouse address' }),
  );
  expect(address.value).toBe('2');
  const info = screen.getByRole('textbox', {
    name: /Description/,
  }) as HTMLTextAreaElement;
  expect(info.tagName).toBe('TEXTAREA');
  expect(info.maxLength).toBe(80);
  await user.clear(info);
  await user.type(info, 'Inspect on site');
  await user.click(screen.getByRole('button', { name: /Use all/ }));
  expect(info.value).toBe('Inspect on site');
  await user.click(
    screen.getByRole('button', { name: 'Use product and quantity' }),
  );
  expect(info.value).toContain('39t');
  await user.click(screen.getByRole('button', { name: 'Add tag' }));
  const input = await screen.findByPlaceholderText('Search or enter a new tag');
  await user.type(input, 'aluMINIUM{Enter}');
  expect(screen.getByRole('alert').textContent).toContain('already');
  await user.clear(input);
  await user.type(input, 'scr');
  expect(screen.queryByRole('button', { name: 'Copper' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Scrap' })).toBeTruthy();
  await user.type(input, 'ap sort{Enter}');
  await user.click(
    await screen.findByRole('button', { name: 'Remove scrap sort' }),
  );
  expect(screen.queryByRole('button', { name: 'Remove Aluminium' })).toBeNull();
});
it('retains the current warehouse on template load and registers a missing address only on publication', async () => {
  const user = userEvent.setup();
  const calls: unknown[] = [];
  await mount(true, new QueryClient(), () => false, 'Gate 3', calls);
  const address = (await screen.findByRole('combobox', {
    name: /Company address/,
  })) as HTMLSelectElement;
  expect(address.selectedOptions[0].text).toBe('PCDGate 3');
  await user.click(screen.getByRole('button', { name: 'Recycled aluminium' }));
  await user.click(
    within(await screen.findByRole('alertdialog')).getByRole('button', {
      name: 'Use listing',
    }),
  );
  await screen.findByDisplayValue('Recycled aluminium');
  expect(address.selectedOptions[0].text).toBe('PCDGate 3');
  expect(calls).toHaveLength(0);
  await user.click(screen.getByRole('button', { name: /Use all/ }));
  const deadline = document.querySelector(
    'input[name="openBidTime"]',
  ) as HTMLInputElement;
  await user.type(deadline, '2032-01-01T10:00');
  await user.click(
    screen.getByRole('button', { name: 'Publish to mini program' }),
  );
  await waitFor(() => expect(calls).toHaveLength(2));
  expect(calls[0]).toMatchObject({
    action: 'address',
    province: 'P',
    city: 'C',
    area: 'D',
    street: 'Gate 3',
    roleId: 77,
  });
  expect(calls[1]).toMatchObject({
    companyAddrId: 82,
    warehouseRevision: 3,
    label: 'Aluminium,Copper',
    warehouseId: 'WH',
    quantity: '39',
  });
});
it('requests invitations for the selected live lot and preserves copy without a valid code', async () => {
  const user = userEvent.setup();
  const calls: unknown[] = [];
  await mount(false, new QueryClient(), () => false, '', calls, true);
  await user.click(
    await screen.findByRole('button', { name: 'Invite bidders' }),
  );
  const dialog = within(await screen.findByRole('dialog'));
  expect(
    await dialog.findByText(/The WeChat code is unavailable/),
  ).toBeTruthy();
  expect(calls).toEqual([{ subjectId: 'A', id: 'L' }]);
  const text = (dialog.getByRole('textbox') as HTMLTextAreaElement).value;
  expect(text).toContain('Aluminium 4 t');
  expect(text).toContain('County');
  expect(text).toContain('2032-05-12 10:00');
  expect(text).not.toContain('1100');
  expect(dialog.queryByRole('link')).toBeNull();
  expect(dialog.getByRole('button', { name: 'Copy invitation' })).toBeTruthy();
});
it('keeps the draft during a failed refresh and returns to the filtered overview', async () => {
  const user = userEvent.setup();
  const client = new QueryClient();
  let offline = false;
  await mount(true, client, () => offline);
  const draft = await screen.findByRole('textbox', { name: /Description/ });
  await user.clear(draft);
  await user.type(draft, 'Lot 7');
  const back = screen
    .getByRole('link', { name: /Back to sales dashboard/ })
    .getAttribute('href');
  expect(back).toContain(
    'subjectId=A&skuId=metal&customerId=C&lotId=L&pressure=1#sales-market',
  );
  const submit = screen.getByRole('button', {
    name: 'Publish to mini program',
  });
  offline = true;
  await act(async () => {
    await client.refetchQueries();
  });
  expect(await screen.findByText(/Showing previous data/)).toBeTruthy();
  expect(submit.hasAttribute('disabled')).toBe(true);
  expect(screen.getByDisplayValue('Lot 7')).toBe(draft);
  offline = false;
  await user.click(screen.getByRole('button', { name: 'Retry' }));
  await waitFor(() => expect(submit.hasAttribute('disabled')).toBe(false));
  expect(screen.getByDisplayValue('Lot 7')).toBe(draft);
});

it('keeps quote actions accessible without querying restricted sales quantities', async () => {
  const actions = await mount(
    false,
    new QueryClient(),
    () => false,
    '',
    [],
    false,
    true,
  );
  expect(
    await screen.findByRole('button', { name: 'Request quotes' }),
  ).toBeTruthy();
  expect(screen.queryByText('No approved sales orders yet')).toBeNull();
  expect(actions).toEqual([]);
});

it('only shows quotes for this metal and warehouse and restores the company list after closing', async () => {
  const user = userEvent.setup();
  await mount(
    false,
    new QueryClient(),
    () => false,
    '',
    [],
    false,
    false,
    true,
  );
  expect(await screen.findByText(/Iron · 4 t/)).toBeTruthy();
  const stock = within(
    await screen.findByRole('table', { name: 'Product stock by project' }),
  );
  expect(stock.getAllByRole('rowheader')).toHaveLength(2);
  expect(
    stock.getAllByRole('columnheader', { name: /Aluminium/ }),
  ).toHaveLength(2);
  const aluminium = stock.getByRole('columnheader', {
    name: /^Aluminium\s*metal$/,
  }) as HTMLTableCellElement;
  const warehouses = within(
    (stock.getAllByRole('row')[1] as HTMLTableRowElement).cells[
      aluminium.cellIndex
    ],
  );
  expect(
    warehouses
      .getAllByRole('button')
      .map((el) => el.getAttribute('aria-label')?.split(' · ')[1]),
  ).toEqual(['Depot', 'Second depot']);
  await user.click(
    await screen.findByRole('button', {
      name: /Project A · Depot · Aluminium · 49 t/,
    }),
  );
  expect(screen.queryByText(/Iron · 4 t/)).toBeNull();
  expect(screen.queryByText(/Other aluminium · 4 t/)).toBeNull();
  expect(screen.getAllByRole('button', { name: 'Confirm sale' })).toHaveLength(
    1,
  );
  await user.click(screen.getByRole('button', { name: 'Close chart' }));
  expect(screen.getAllByRole('button', { name: 'Confirm sale' })).toHaveLength(
    3,
  );
});

it('retries a failed project list without choosing a different product for the seller', async () => {
  const user = userEvent.setup();
  let failed = true;
  await mount(
    false,
    new QueryClient(),
    (path) => failed && path === 'sales/market/inventory',
  );
  expect(await screen.findByText('Could not load project stock')).toBeTruthy();
  expect(screen.queryByText(/Sales prices and shipments/)).toBeNull();
  failed = false;
  await user.click(screen.getByRole('button', { name: 'Retry' }));
  expect(
    await screen.findByRole('table', { name: 'Product stock by project' }),
  ).toBeTruthy();
  expect(screen.queryByText(/Sales prices and shipments/)).toBeNull();
});

it('filters the table by warehouse warnings and opens the exact company, warehouse, and SKU even when sold out', async () => {
  const user = userEvent.setup(),
    client = new QueryClient();
  await mount(false, client);
  expect(await screen.findByText('Capacity not set')).toBeTruthy();
  expect(
    client
      .getQueryCache()
      .findAll({ queryKey: ['execution', 'sales/market/deals'] }),
  ).toHaveLength(0);
  await user.click(screen.getByRole('button', { name: /Alerts only/ }));
  expect(screen.queryByText('Project B')).toBeNull();
  await user.click(screen.getByRole('button', { name: /All warehouses/ }));
  await user.click(
    await screen.findByRole('button', {
      name: /Project B · Depot B · Aluminium · 0 t/,
    }),
  );
  expect(
    await screen.findByRole('heading', {
      name: 'Project B · Sales prices and shipments',
    }),
  ).toBeTruthy();
  await waitFor(() =>
    expect(
      client.getQueryCache().findAll({
        queryKey: [
          'execution',
          'sales/market/deals',
          { subjectId: 'B', warehouseId: 'B-WH', skuId: 'metal' },
        ],
      }),
    ).toHaveLength(1),
  );
  expect(
    screen
      .getByRole('button', { name: 'Request quotes' })
      .hasAttribute('disabled'),
  ).toBe(true);
  await user.click(
    screen.getByRole('button', {
      name: /Project A · Depot · Aluminium · 49 t/,
    }),
  );
  expect(
    await screen.findByRole('heading', {
      name: 'Project A · Sales prices and shipments',
    }),
  ).toBeTruthy();
  expect(
    screen.queryByText('Project B · Sales prices and shipments'),
  ).toBeNull();
  expect(
    screen.getAllByRole('table', { name: 'Product stock by project' }),
  ).toHaveLength(1);
  await user.click(screen.getByRole('button', { name: 'Close chart' }));
  expect(screen.queryByText(/Sales prices and shipments/)).toBeNull();
  expect(
    screen.getByRole('table', { name: 'Product stock by project' }),
  ).toBeTruthy();
});
it('puts actionable offers before history and preserves access to all quotes', async () => {
  await mount(false, undefined, undefined, '', [], false, false, false, 5);
  const user = userEvent.setup();
  await screen.findByText('Needs action (1)');
  const ids = () =>
    Array.from(document.querySelectorAll('[id^="lot-"]')).map((row) => row.id);
  expect(ids()).toEqual(['lot-L', 'lot-past-0', 'lot-past-1']);
  await user.click(screen.getByRole('button', { name: 'Show all 6 quotes' }));
  expect(ids()).toHaveLength(6);
  await user.click(screen.getByRole('button', { name: 'Show fewer quotes' }));
  expect(ids()[0]).toBe('lot-L');
});
