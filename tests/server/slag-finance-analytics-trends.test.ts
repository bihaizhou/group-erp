// @vitest-environment node
import { randomBytes } from 'node:crypto';
import { expect } from 'vitest';
import { createAppTest } from '@nocobase/app-testing/server';
import { createStandaloneServer } from '../../server/standalone.js';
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

test('GET /slag/trends and GET /finance/analytics enforce auth + authz and return valid series', async ({
  testApp,
  database,
}) => {
  const f = await executionFixture(testApp, database);

  // 1. Unauthenticated callers must receive 401 (never 500 from missing authz middleware)
  const guestTrends = await testApp.fetch(
    new Request('http://localhost/main/api/slag/trends?days=14'),
  );
  expect(guestTrends.status).toBe(401);
  const guestFinance = await testApp.fetch(
    new Request('http://localhost/main/api/finance/analytics?months=6'),
  );
  expect(guestFinance.status).toBe(401);

  // 2. Authorized admin receives 200 with expected series structure
  const adminTrends = await f.admin.fetch(
    `/slag/trends?subjectId=${f.a.id}&days=14&date=2026-03-01`,
  );
  expect(adminTrends.status).toBe(200);
  const trendsData = (await adminTrends.json()).data;
  expect(trendsData.days).toBe(14);
  expect(Array.isArray(trendsData.series)).toBe(true);
  expect(trendsData.series).toHaveLength(14);
  expect(trendsData.series[0].date).toBe('2026-02-16');
  expect(trendsData.series.at(-1).date).toBe('2026-03-01');

  const adminFinance = await f.admin.fetch(
    `/finance/analytics?subjectId=${f.a.id}&months=6`,
  );
  expect(adminFinance.status).toBe(200);
  const financeData = (await adminFinance.json()).data;
  expect(Array.isArray(financeData.monthlyTrend)).toBe(true);
  expect(financeData.monthlyTrend).toHaveLength(6);
  expect(financeData.aging).toHaveProperty('receivable');
  expect(financeData.aging).toHaveProperty('payable');
  expect(Array.isArray(financeData.costBreakdown)).toBe(true);
  expect(Array.isArray(financeData.companyConsolidation)).toBe(true);

  // 3. Authenticated user without operations/production/finance grants receives 403
  const restricted = await f.person('No slag or finance grants');
  const deniedTrends = await restricted.session.fetch('/slag/trends?days=14');
  expect(deniedTrends.status).toBe(403);
  const deniedFinance = await restricted.session.fetch(
    '/finance/analytics?months=6',
  );
  expect(deniedFinance.status).toBe(403);
});
