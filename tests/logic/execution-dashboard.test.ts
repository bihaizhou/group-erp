// @vitest-environment node
import { randomBytes, randomUUID } from 'node:crypto';
import { expect, vi } from 'vitest';
import { createAppTest } from '@nocobase/app-testing/server';
import { createStandaloneServer } from '../../server/standalone.js';
import { executionRecordsToken } from '../../server/providers/execution.js';
import { executionFixture } from '../helpers/execution.js';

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

test('dashboard projections preserve scoped totals and chart fields without opening every document', async ({
  testApp,
  database,
}) => {
  const f = await executionFixture(testApp, database);
  const paths = [
    '/procurement/orders',
    '/sales/orders',
    '/warehouse/documents',
  ];
  await f.create('/sales/customerRoles', {
    partnerId: f.supplier.partnerId,
    subjectId: f.a.id,
    requestKey: randomUUID(),
  });
  for (const path of [...paths, '/warehouse/transfers']) {
    await f.grant(f.reviewer.user.id, path.slice(1).replace('/', '.'), [
      'read',
    ]);
  }
  for (const quantity of ['2', '3']) {
    const purchase = f.orderContent(quantity);
    purchase.lines[0].unitPrice = '19.90';
    await f.create('/procurement/orders', {
      content: purchase,
      requestKey: randomUUID(),
    });
    const sale: Partial<typeof purchase> = f.orderContent(quantity);
    delete sale.demandMode;
    delete sale.temporaryReason;
    sale.lines![0].unitPrice = '15.50';
    await f.create('/sales/orders', {
      content: sale,
      requestKey: randomUUID(),
    });
    await f.create('/warehouse/documents', {
      content: {
        subjectId: f.a.id,
        warehouseId: f.warehouse.id,
        occurredOn: '2026-10-19',
        reason: 'Dashboard verification',
        kind: 'initial',
        initializationReference: randomUUID(),
        lines: [
          {
            id: randomUUID(),
            selection: f.line(quantity).selection,
            quality: 'qualified',
            notes: '',
          },
        ],
      },
      requestKey: randomUUID(),
    });
  }
  const records = testApp.application.container.resolve(executionRecordsToken);
  for (const path of paths) {
    const direction =
      path === '/warehouse/documents' ? '&direction=inbound' : '';
    const list = async (params: string) => {
      const response = await f.reviewer.session.fetch(
        `${path}?subjectId=${f.a.id}&page=1${direction}${params}`,
      );
      expect(response.status).toBe(200);
      return response.json();
    };
    const full = await list('&pageSize=100');
    expect(full.meta.total).toBe(2);
    const view = vi.spyOn(records, 'view');
    try {
      const count = await list('&projection=links&pageSize=1');
      expect(count.data).toHaveLength(1);
      expect(count.meta.total).toBe(full.meta.total);
      expect(count.data[0]).not.toHaveProperty('lines');
      expect(
        (await list('&projection=links&pageSize=1&status=pending')).meta.total,
      ).toBe(0);
      const chart = await list('&projection=list&pageSize=100');
      expect(chart.meta).toEqual(full.meta);
      for (const i of [0, 1]) {
        const { id, code, status, occurredOn, display, totalAmount, kind } =
          full.data[i];
        expect(chart.data[i]).toMatchObject({ id, code, status, occurredOn });
        expect(chart.data[i]).not.toHaveProperty('review');
        if (direction) {
          expect(chart.data[i].kind).toBe(kind);
        } else {
          expect(display.partner.name).toBe('Shared counterparty identity');
          expect(Number(totalAmount)).toBeGreaterThan(0);
          expect(chart.data[i].display.partner.name).toBe(display.partner.name);
          expect(chart.data[i].totalAmount).toBe(totalAmount);
        }
      }
      expect(view).not.toHaveBeenCalled();
    } finally {
      view.mockRestore();
    }
    for (const projection of ['links', 'list']) {
      const denied = await f.reviewer.session.fetch(
        `${path}?subjectId=${f.b.id}&projection=${projection}`,
      );
      expect(denied.status).toBe(400);
      const body = await denied.json();
      expect(body.error.reason).toBe('STOCK_COMPANY_UNAVAILABLE');
      expect(body).not.toHaveProperty('data');
    }
  }
  const pending = await f.reviewer.session.fetch(
    `/warehouse/transfers?subjectId=${f.a.id}&status=pending&pageSize=1&projection=links`,
  );
  expect(pending.status).toBe(200);
  expect((await pending.json()).meta.total).toBe(0);
}, 210_000);
