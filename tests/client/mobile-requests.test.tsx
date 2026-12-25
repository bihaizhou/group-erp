import { apiClientToken } from '@nocobase/app-client';
import {
  AuthenticationProvider,
  authenticationClientToken,
} from '@nocobase/app-plugin-authentication/client';
import {
  AuthorizationClient,
  authorizationClientToken,
} from '@nocobase/app-plugin-authorization/client';
import {
  ClientFileRepositoryManager,
  clientFileRepositoryManagerToken,
} from '@nocobase/app-plugin-file/client';
import { answerApi, renderWithApp } from '@nocobase/app-testing/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router';
import { afterEach, expect, it, vi } from 'vitest';
import packageMetadata from '../../package.json' with { type: 'json' };
import { CompanyScopeContext } from '../../client/company/use-company-scope.js';
import en from '../../client/locales/en-US.js';
import PurchaseForm from '../../client/pages/procurement/requests/request-form.js';
import { currentReturn } from '../../client/pages/procurement/requests/current-return.js';
import IssueForm from '../../client/pages/requisitions/requests/request-form.js';

const originalScroll = HTMLElement.prototype.scrollIntoView;
afterEach(() => {
  vi.unstubAllGlobals();
  HTMLElement.prototype.scrollIntoView = originalScroll;
});

const company = { id: 'co', code: 'C1', name: 'Example company' };
const employee = { id: 'emp', code: 'E1', name: 'Example employee' };
const unit = { id: 'department', code: 'U1', name: 'Office', primary: true };
const purpose = { id: 'purpose', code: 'P1', name: 'Repairs' };
const material = {
  id: 'sku',
  code: 'CLIP',
  name: 'Cable clip',
  baseUnitId: 'pack',
  baseUnitName: 'Pack',
};
const selectionInput = {
  id: 'old-line',
  usage: '',
  notes: 'Keep this line note',
  originalName: '',
  originalSpecification: '',
  supplierId: null,
  selection: {
    kind: 'unknown',
    subjectId: company.id,
    originalName: 'Bolt',
    originalSpecification: 'M5',
    requestedUnitText: 'box',
    quantity: '1.5',
  },
};
const draft = {
  id: 'doc',
  status: 'draft',
  code: 'REQ-1',
  revision: 1,
  lifecycleVersion: 2,
  subjectId: company.id,
  requesterEmployeeId: employee.id,
  recipientEmployeeId: employee.id,
  requestingUnitId: unit.id,
  purposeId: purpose.id,
  notes: 'Keep this note',
  sourceRef: 'PO-1',
  usage: 'Repair',
  businessDate: '2026-12-18',
  neededOn: '2026-12-20',
  lines: [{ id: selectionInput.id, status: 'active', selectionInput }],
  attachments: [],
  display: { company, requester: employee, recipient: employee, unit, purpose },
};

const domains = ['procurement', 'requisitions'] as const;
async function mount(
  domain: (typeof domains)[number],
  mode: 'new' | 'edit' | 'copy',
  width = 390,
  hidden: string[] = [],
  record: typeof draft = draft,
) {
  vi.stubGlobal('innerWidth', width);
  vi.stubGlobal('matchMedia', (media: string) => ({
    media,
    matches: width < 768 && media.includes('max-width'),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  HTMLElement.prototype.scrollIntoView = vi.fn();
  const writes: { method: string; path: string; json: unknown }[] = [];
  const previews: unknown[] = [];
  const prefix = domain === 'procurement' ? 'purchase' : 'issue';
  const root = `/functions/${domain}/requests`;
  const form = domain === 'procurement' ? <PurchaseForm /> : <IssueForm />;
  const view = await renderWithApp(
    <AuthenticationProvider>
      <QueryClientProvider client={new QueryClient()}>
        <CompanyScopeContext.Provider value={company}>
          <Routes>
            <Route path={root}>
              <Route index element={<p>Request list</p>} />
              <Route path='new' element={form} />
              <Route path=':requestId' element={<p>Check materials</p>} />
              <Route path=':requestId/edit' element={form} />
              <Route path=':requestId/copy' element={form} />
            </Route>
          </Routes>
        </CompanyScopeContext.Provider>
      </QueryClientProvider>
    </AuthenticationProvider>,
    {
      route: mode === 'new' ? `${root}/new` : `${root}/doc/${mode}`,
      namespace: packageMetadata.name,
      namespaces: { [packageMetadata.name]: en },
      services: (app) => {
        app.container.instance(authenticationClientToken, {
          getSession: async () => ({ data: null }),
        });
        app.container.singleton(
          authorizationClientToken,
          (resolver) =>
            new AuthorizationClient(resolver.resolve(apiClientToken)),
        );
        app.container.singleton(
          clientFileRepositoryManagerToken,
          (resolver) =>
            new ClientFileRepositoryManager(resolver.resolve(apiClientToken)),
        );
      },
      fetch: answerApi(({ method, path, json }) => {
        if (path === 'authorization/permissions')
          return { data: { unrestricted: true, permissions: [] } };
        if (path === 'page-field-visibility/effective')
          return {
            data: {
              configured: hidden.length > 0,
              visible: [],
              writable: [],
              fields: hidden.map((field) => ({
                resource: prefix + '.request',
                field,
                visible: false,
                writable: false,
              })),
            },
          };
        if (path === 'procurement/requestMaterialOptions')
          return { data: [material], meta: { total: 1 } };
        if (path === 'procurement/requestMaterialOptions/sku')
          return { data: material };
        if (
          path === domain + '/requestMaterialSelections' &&
          method === 'POST'
        ) {
          previews.push(json);
          const { quantity } = json as { quantity: string };
          return {
            data: {
              identificationStatus: 'identified',
              requestedQuantity: quantity,
              baseQuantity: quantity,
            },
          };
        }
        if (path === 'procurement/requestIdentity')
          return {
            data: {
              employee,
              companies: [{ ...company, units: [unit] }],
              default: { subjectId: company.id },
            },
          };
        if (path.endsWith('/requestPurposeOptions'))
          return { data: [purpose], meta: { total: 1 } };
        if (path.endsWith('/capabilities'))
          return {
            data: {
              actions: {
                copy: { enabled: true, visible: true },
                update: { enabled: true, visible: true },
              },
            },
          };
        if (path.endsWith('/requests/doc') && method === 'GET')
          return {
            data:
              domain === 'requisitions'
                ? {
                    ...record,
                    lines: record.lines.map((line) => ({
                      ...line,
                      selectionInput: {
                        ...line.selectionInput,
                        selection: {
                          kind: 'known',
                          subjectId: company.id,
                          skuId: material.id,
                          unitId: material.baseUnitId,
                          quantity: '1.5',
                        },
                      },
                    })),
                  }
                : record,
          };
        if (path === 'supplyChainFiles/findMany') return { data: [] };
        if (method === 'PATCH' || method === 'POST') {
          writes.push({ method, path, json });
          return { data: draft };
        }
        return { data: [], meta: { total: 0 } };
      }),
    },
  );
  const ui = en[domain].requestUi;
  await screen.findByRole('heading', {
    name:
      mode === 'new'
        ? ui.createTitle
        : mode === 'copy'
          ? ui.copyTitle
          : ui.editTitle,
  });
  return { ui, prefix, view, writes, previews };
}

it('keeps hidden fields out of the expanded purchase section and reopens an invalid header note', async () => {
  const { view, writes } = await mount('procurement', 'new', 390, [
    'sourceRef',
    'sourceDoc',
    'businessDate',
  ]);
  const ui = en.procurement.requestUi;
  try {
    const toggle = await screen.findByRole('button', {
      name: ui.additionalFields,
    });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(toggle);
    expect(await screen.findByLabelText(ui.period)).toBeVisible();
    for (const name of ['sourceRef', 'sourceDoc', 'businessDate'])
      expect(document.getElementById('purchase-' + name)).toBeNull();
    const note = screen.getByLabelText(ui.notes);
    fireEvent.change(note, { target: { value: 'x'.repeat(6001) } });
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(screen.getByRole('button', { name: ui.saveDraft }));
    await waitFor(() => expect(screen.getByLabelText(ui.notes)).toHaveFocus());
    expect(screen.getByText(ui.tooLarge)).toBeVisible();
    expect(writes).toHaveLength(0);
  } finally {
    view.unmount();
  }
});

it('chooses a purchase suggestion on mobile and keeps the material base unit', async () => {
  const { view, writes, previews } = await mount('procurement', 'new');
  const ui = en.procurement.requestUi;
  try {
    await userEvent.click(
      await screen.findByRole('button', { name: ui.addLine }),
    );
    const line = document.querySelector('fieldset[id^="purchase-line-"]');
    await waitFor(() => expect(line).toHaveFocus());
    await userEvent.type(
      screen.getByPlaceholderText(ui.materialSearch),
      'clip',
    );
    await userEvent.click(
      await screen.findByRole('button', { name: /Cable clip/ }),
    );
    expect(screen.getByText(/CLIP · Cable clip/)).toBeVisible();
    const quantity = line!.querySelector('input[id$="-quantity"]')!;
    expect(quantity).toHaveAttribute('inputmode', 'decimal');
    fireEvent.change(quantity, { target: { value: '1.25' } });
    await waitFor(() =>
      expect(previews).toContainEqual(
        expect.objectContaining({ skuId: material.id, quantity: '1.25' }),
      ),
    );
    expect(writes).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: ui.saveDraft }));
    await screen.findByText('Request list');
    expect(writes).toHaveLength(1);
    expect(writes[0].path).toBe('procurement/requests');
    expect(writes[0].json).toMatchObject({
      content: {
        lines: [
          {
            selection: {
              kind: 'known',
              skuId: material.id,
              unitId: material.baseUnitId,
              quantity: '1.25',
            },
          },
        ],
      },
    });
  } finally {
    view.unmount();
  }
});

it.each(domains)(
  '%s mobile draft keeps automatic identity and rejects an incomplete submission',
  async (domain) => {
    const { ui, prefix, view, writes } = await mount(domain, 'new');
    try {
      const submit = await screen.findByRole('button', { name: ui.submit });
      if (domain === 'requisitions') await screen.findByText(/Repairs/);
      expect(document.getElementById(prefix + '-notes')).toBeNull();
      await userEvent.click(submit);
      await waitFor(() =>
        expect(document.getElementById(prefix + '-usage')).toHaveFocus(),
      );
      expect(screen.getByText(ui.linesRequired)).toBeVisible();
      expect(writes).toHaveLength(0);
      const save = screen.getByRole('button', { name: ui.saveDraft });
      fireEvent.click(save);
      fireEvent.click(save);
      await screen.findByText('Request list');
      expect(writes).toHaveLength(1);
      expect(writes[0]).toMatchObject({
        method: 'POST',
        path: domain + '/requests',
        json: {
          requestKey: expect.any(String),
          content: {
            subjectId: company.id,
            requesterEmployeeId: employee.id,
            requestingUnitId: unit.id,
            ...(domain === 'requisitions'
              ? { recipientEmployeeId: employee.id, purposeId: purpose.id }
              : {}),
          },
        },
      });
    } finally {
      view.unmount();
    }
  },
);

it.each(domains)(
  '%s reveals the first failed field on a newly added line',
  async (domain) => {
    const { ui, prefix, view, writes } = await mount(domain, 'new', 767);
    try {
      await screen.findByRole('button', { name: ui.submit });
      await userEvent.click(screen.getByRole('button', { name: ui.addLine }));
      const line = document.querySelector(
        'fieldset[id^="' + prefix + '-line-"]',
      );
      await waitFor(() => expect(line).toHaveFocus());
      expect(line?.querySelector('[id$="-detail-notes"]')).toBeNull();
      expect(line?.querySelector('[id$="-supplier"]')).toBeNull();
      await userEvent.click(
        screen.getByRole('button', {
          name:
            domain === 'procurement'
              ? en.materials.flow.checkFirst
              : ui.saveDraft,
        }),
      );
      await waitFor(() =>
        expect(
          line?.querySelector(
            domain === 'procurement'
              ? '[id$="-materialName"]'
              : '[id$="-selection"]',
          ),
        ).toHaveFocus(),
      );
      expect(writes).toHaveLength(0);
    } finally {
      view.unmount();
    }
  },
);

it.each(domains)(
  '%s opens populated mobile fields and reopens a hidden invalid note before submitting an edit',
  async (domain) => {
    const { ui, prefix, view, writes } = await mount(domain, 'edit');
    try {
      const submit = await screen.findByRole('button', { name: ui.submit });
      expect(await screen.findByDisplayValue(draft.notes)).toBeVisible();
      const note = await screen.findByDisplayValue(selectionInput.notes);
      if (domain === 'procurement')
        expect(screen.getByDisplayValue(draft.sourceRef)).toBeVisible();
      fireEvent.change(document.getElementById(prefix + '-reason')!, {
        target: { value: 'Correction' },
      });
      fireEvent.change(note, { target: { value: 'x'.repeat(6001) } });
      const label =
        domain === 'procurement'
          ? en.procurement.requestUi.lineExtras
          : ui.lineDetails;
      const toggle = screen.getByRole('button', { name: label });
      await userEvent.click(toggle);
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await userEvent.click(submit);
      await waitFor(() =>
        expect(
          document.getElementById('line-old-line-detail-notes'),
        ).toHaveFocus(),
      );
      expect(screen.getByText(ui.tooLarge)).toBeVisible();
      expect(writes).toHaveLength(0);
      fireEvent.change(document.getElementById('line-old-line-detail-notes')!, {
        target: { value: 'Corrected' },
      });
      fireEvent.click(submit);
      fireEvent.click(submit);
      await screen.findByText('Request list');
      expect(writes.map(({ method, path }) => [method, path])).toEqual([
        ['PATCH', domain + '/requests/doc'],
        ['POST', domain + '/requests/doc/submit'],
      ]);
      expect(writes[0].json).toMatchObject({
        reason: 'Correction',
        content: { notes: draft.notes, lines: [{ notes: 'Corrected' }] },
      });
    } finally {
      view.unmount();
    }
  },
);

it.each(domains)(
  '%s copy requires a reason and saves a separate draft without submitting',
  async (domain) => {
    const { ui, prefix, view, writes } = await mount(domain, 'copy');
    try {
      await screen.findByDisplayValue(draft.notes);
      expect(screen.queryByRole('button', { name: ui.submit })).toBeNull();
      expect(
        screen.queryByRole('button', { name: ui.saveAndSubmit }),
      ).toBeNull();
      const save = screen.getByRole('button', {
        name: domain === 'procurement' ? en.materials.flow.checkFirst : ui.save,
      });
      await userEvent.click(save);
      await waitFor(() =>
        expect(document.getElementById(prefix + '-reason')).toHaveFocus(),
      );
      expect(writes).toHaveLength(0);
      fireEvent.change(document.getElementById(prefix + '-reason')!, {
        target: { value: 'New order' },
      });
      await userEvent.click(save);
      await screen.findByText(
        domain === 'procurement' ? 'Check materials' : 'Request list',
      );
      expect(writes).toHaveLength(1);
      expect(writes[0]).toMatchObject({
        method: 'POST',
        path: domain + '/requests/doc/copy',
        json: {
          reason: 'New order',
          content: {
            attachments: [],
            lines: [
              {
                id: expect.not.stringMatching(/^old-line$/),
                notes: selectionInput.notes,
              },
            ],
          },
        },
      });
    } finally {
      view.unmount();
    }
  },
);

it('keeps a required purchase date when the same day is confirmed twice', async () => {
  const { view } = await mount('procurement', 'new');
  try {
    const picker = await waitFor(() => {
      const button = document.getElementById('purchase-neededOn');
      expect(button).toBeEnabled();
      return button!;
    });
    await userEvent.click(picker);
    const grid = await screen.findByRole('grid');
    await userEvent.click(grid.querySelectorAll('button')[15]!);
    const date = picker.textContent;
    await waitFor(() => expect(screen.queryByRole('grid')).toBeNull());
    await userEvent.click(picker);
    const reopened = await screen.findByRole('grid');
    await userEvent.click(
      reopened.querySelector('button[data-selected-single="true"]')!,
    );
    await waitFor(() => expect(screen.queryByRole('grid')).toBeNull());
    expect(picker.textContent).toBe(date);
  } finally {
    view.unmount();
  }
});

it.each(domains)('%s retains desktop fields at 768px', async (domain) => {
  const { ui, prefix, view } = await mount(domain, 'new', 768);
  try {
    expect(
      await screen.findByRole('button', { name: ui.saveAndSubmit }),
    ).toBeEnabled();
    expect(document.getElementById(prefix + '-notes')).toBeVisible();
    expect(screen.getByText(ui.saveOrSubmitHint)).toBeVisible();
  } finally {
    view.unmount();
  }
});

const returnedDraft = {
  ...draft,
  reviewRound: 2,
  reviewTasks: [
    { round: 1, status: 'returned', reason: 'Old feedback' },
    {
      round: 2,
      status: 'returned',
      reason: 'Specify shift and collection time',
    },
  ],
};

it('does not show historical return feedback after a new round, withdrawal or approval', () => {
  expect(currentReturn({ ...returnedDraft, reviewRound: 3 })).toBeUndefined();
  expect(
    currentReturn({ ...returnedDraft, status: 'approved' }),
  ).toBeUndefined();
  expect(
    currentReturn({ ...returnedDraft, status: 'pending' }),
  ).toBeUndefined();
  expect(currentReturn({ ...returnedDraft, reviewTasks: [] })).toBeUndefined();
});

it.each(domains)(
  '%s shows the current return note on edit, never on a new copy',
  async (domain) => {
    const edit = await mount(domain, 'edit', 375, [], returnedDraft);
    try {
      expect(screen.getByText(en.reviewAudit.states.returned)).toBeVisible();
      expect(screen.getByText(en.enterprise.inbox.returnReason)).toBeVisible();
      expect(
        screen.getByText(returnedDraft.reviewTasks[1].reason),
      ).toBeVisible();
      expect(
        screen.queryByText(returnedDraft.reviewTasks[0].reason),
      ).toBeNull();
      expect(edit.writes).toHaveLength(0);
    } finally {
      edit.view.unmount();
    }
    const copy = await mount(domain, 'copy', 375, [], returnedDraft);
    try {
      expect(screen.queryByText(en.enterprise.inbox.returnReason)).toBeNull();
      expect(
        screen.queryByText(returnedDraft.reviewTasks[1].reason),
      ).toBeNull();
      expect(copy.writes).toHaveLength(0);
    } finally {
      copy.view.unmount();
    }
  },
);
