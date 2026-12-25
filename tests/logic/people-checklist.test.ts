// @vitest-environment node
import { randomBytes, randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { createAppTest } from '@nocobase/app-testing/server';
import {
  DEFAULT_ADMIN_CREDENTIALS,
  signIn,
} from '@nocobase/app-plugin-authentication/testing';
import { createStandaloneServer } from '../../server/standalone.js';
import { businessDate } from '../../server/providers/business-date.js';

const test = createAppTest({
  createServer: createStandaloneServer,
  config: {
    app: { publicOrigin: 'http://localhost' },
    secrets: { keys: [{ version: 1, key: randomBytes(32).toString('hex') }] },
    jobs: { default: 'memory' },
    queue: { default: 'memory' },
    logging: { console: { enabled: false }, file: { enabled: false } },
  },
});

type Change = { id: string; lifecycleVersion: number; status: string };
type Checklist = {
  total: number;
  done: number;
  items: { id: string; key: string; done: boolean; note: string }[];
};

test('starts and tracks the change handout checklist', async ({ testApp }) => {
  const admin = await signIn(testApp, DEFAULT_ADMIN_CREDENTIALS);
  const request = (path: string, method = 'GET', body?: unknown) =>
    admin.fetch(path, {
      method,
      headers: {
        'content-type': 'application/json',
        origin: 'http://localhost',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const create = async (path: string, body: unknown) => {
    const response = await request(path, 'POST', body),
      payload = await response.json();
    if (response.status !== 201)
      throw new Error(
        `CREATE ${path} ${response.status} ${JSON.stringify(payload)}`,
      );
    return payload.data;
  };
  const detail = async (id: string) => {
    const response = await request(`/people/changes/${id}`),
      payload = await response.json();
    expect(response.status).toBe(200);
    return payload.data as Change & {
      checklist: Checklist;
      data: Record<string, unknown>;
    };
  };
  const fire = async (row: Change, transition: string) => {
    const response = await request(`/people/changes/${row.id}/fire`, 'POST', {
      transition,
      version: row.lifecycleVersion,
      requestId: randomUUID(),
      reason: `Checklist test ${transition}`,
    });
    const payload = await response.json();
    if (response.status !== 200)
      throw new Error(
        `FIRE ${transition} ${response.status} ${JSON.stringify(payload)}`,
      );
    return payload.data as Change;
  };
  const subject = await create('/organization/subjects', {
    code: 'CL-GROUP',
    name: 'Checklist group',
    type: 'group',
  });
  const unit = await create('/organization/units', {
    code: 'CL-UNIT',
    name: 'Checklist unit',
    type: 'department',
    subjectId: subject.id,
  });
  const position = await create('/organization/positions', {
    code: 'CL-JOB',
    name: 'Checklist role',
    unitId: unit.id,
  });
  const employee = await create('/people/employees', {
    code: 'CL-001',
    name: 'Checklist person',
    subjectId: subject.id,
    data: {},
  });
  // Blank optional dates used to fail request validation with a generic
  // "invalid value"; the API now normalizes them to null.
  const created = await create('/people/changes', {
    code: 'CL-RZ-001',
    name: 'Entry',
    personId: employee.id,
    data: {
      type: 'entry',
      effectiveDate: businessDate(),
      targetSubjectId: subject.id,
      targetPositionId: position.id,
      probationEnd: '',
      contractEnd: '',
      explanation: 'Checklist entry',
    },
  });
  expect(created.data.probationEnd).toBeNull();
  expect(created.data.contractEnd).toBeNull();
  const draft = await detail(created.id);
  expect(draft.checklist.total).toBe(0);
  await fire(created, 'submit');
  let change = await detail(created.id);
  expect(change.checklist.total).toBe(4);
  expect(change.checklist.done).toBe(0);
  expect(change.checklist.items.map((item) => item.key)).toEqual([
    'entry-pickup',
    'entry-accounts',
    'entry-onboarding',
    'entry-contract',
  ]);
  const tick = async (
    itemId: string,
    body: { done: boolean; note?: string },
  ) => {
    const response = await request(
      `/people/changes/${created.id}/checklist/${itemId}`,
      'POST',
      body,
    );
    const payload = await response.json();
    expect(response.status).toBe(200);
    return payload.data as Checklist;
  };
  let checklist = await tick(change.checklist.items[0].id, {
    done: true,
    note: 'Laptop and badge handed out',
  });
  expect(checklist.done).toBe(1);
  expect(checklist.items[0].note).toBe('Laptop and badge handed out');
  const audit = await (
    await admin.fetch('/people/history?recordId=' + created.id)
  ).json();
  expect(audit.data).toContainEqual(
    expect.objectContaining({
      operation: 'checklist',
      beforeValue: expect.objectContaining({
        checklistItem: expect.objectContaining({
          key: 'entry-pickup',
          done: false,
        }),
      }),
      afterValue: expect.objectContaining({
        checklistItem: expect.objectContaining({
          key: 'entry-pickup',
          done: true,
        }),
      }),
    }),
  );
  checklist = await tick(change.checklist.items[1].id, { done: true });
  expect(checklist.done).toBe(2);
  checklist = await tick(change.checklist.items[0].id, { done: false });
  expect(checklist.done).toBe(1);
  // Returning and resubmitting keeps the same checklist instead of duplicating it.
  await fire(change, 'return');
  change = await detail(created.id);
  expect(change.status).toBe('draft');
  await fire(change, 'submit');
  change = await detail(created.id);
  expect(change.checklist.total).toBe(4);
  expect(change.checklist.done).toBe(1);
  // An item from another change is not addressable.
  const missing = await request(
    `/people/changes/${created.id}/checklist/${randomUUID()}`,
    'POST',
    { done: true },
  );
  expect(missing.status).toBe(404);

  // A cancelled change keeps its handover history, even for stale open forms.
  await fire(change, 'cancel');
  const cancelled = await detail(created.id);
  expect(cancelled.status).toBe('cancelled');
  const stale = await request(
    `/people/changes/${created.id}/checklist/${change.checklist.items[0].id}`,
    'POST',
    { done: true, note: 'Late edit after cancellation' },
  );
  expect(stale.ok).toBe(false);
  expect((await stale.json()).error.reason).toBe('PEOPLE_INVALID_TRANSITION');
  expect((await detail(created.id)).checklist).toEqual(cancelled.checklist);

  // The checklist template is configurable; a custom entry list is used by the
  // next submission, and an asset-aware item without assets keeps one row.
  const settingsResponse = await request('/people/approval-settings'),
    settingsPayload = await settingsResponse.json();
  expect(settingsResponse.status).toBe(200);
  const settings = settingsPayload.data as {
    revision: number;
    values: { approvalChains: unknown; checklists: Record<string, unknown[]> };
  };
  const saved = await request('/people/approval-settings', 'PUT', {
    values: {
      approvalChains: settings.values.approvalChains,
      checklists: {
        ...settings.values.checklists,
        entry: [
          {
            key: 'custom-pass',
            title: 'Custom pass',
            owner: 'Admin',
            assets: false,
          },
          {
            key: 'custom-assets',
            title: 'Return assets',
            owner: 'Admin',
            assets: true,
          },
        ],
      },
    },
    version: settings.revision,
    requestId: randomUUID(),
  });
  expect(saved.status).toBe(200);
  const employee2 = await create('/people/employees', {
    code: 'CL-002',
    name: 'Checklist person 2',
    subjectId: subject.id,
    data: {},
  });
  const second = await create('/people/changes', {
    code: 'CL-RZ-002',
    name: 'Entry 2',
    personId: employee2.id,
    data: {
      type: 'entry',
      effectiveDate: businessDate(),
      targetSubjectId: subject.id,
      targetPositionId: position.id,
      explanation: 'Second checklist entry',
    },
  });
  await fire(second, 'submit');
  const secondDetail = await detail(second.id);
  expect(secondDetail.checklist.items.map((item) => item.title)).toEqual([
    'Custom pass',
    'Return assets',
  ]);
  // The first change keeps the four rows it was submitted with.
  expect((await detail(created.id)).checklist.total).toBe(4);
});
