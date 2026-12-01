/// <reference lib="dom" />
import { test, expect } from '@playwright/test';
import { DEFAULT_ADMIN_CREDENTIALS } from '@nocobase/app-plugin-authentication/testing';

test.use({ channel: 'chromium', viewport: { width: 1440, height: 1000 } });

const options = {
  data: {
    subjects: {
      rows: [
        {
          id: 'group-1',
          code: 'TEST-GROUP',
          name: '测试集团',
          type: 'group',
          status: 'active',
          parentId: null,
        },
        {
          id: 'company-1',
          code: 'TEST-COMPANY',
          name: '测试项目公司',
          type: 'company',
          status: 'active',
          parentId: 'group-1',
        },
      ],
      total: 2,
      truncated: false,
    },
    units: {
      rows: [
        {
          id: 'unit-1',
          code: 'TEST-UNIT',
          name: '一号生产单元',
          status: 'active',
          subjectId: 'company-1',
          parentId: null,
        },
      ],
      total: 1,
      truncated: false,
    },
    positions: { rows: [], total: 0, truncated: false },
  },
};

test('organization overview collapses project companies by default', async ({
  page,
  context,
}) => {
  const base = process.env.APP_URL;
  if (!base)
    throw new Error('Set APP_URL to the Local URL printed by pnpm dev.');
  const origin = new URL(base).origin;
  const response = await context.request.post(
    new URL('api/auth/sign-in/username', base).href,
    { headers: { Origin: origin }, data: DEFAULT_ADMIN_CREDENTIALS },
  );
  expect(response.status()).toBe(200);

  await page.route('**/api/organization/options', (route) =>
    route.fulfill({ json: options }),
  );
  await page.goto(new URL('organization', base).href);

  const group = page
    .getByText('测试集团', { exact: true })
    .locator('xpath=ancestor::details[1]');
  const company = page
    .getByText('测试项目公司', { exact: true })
    .locator('xpath=ancestor::details[1]');
  await expect(group).toHaveJSProperty('open', true);
  await expect(company).toHaveJSProperty('open', false);
  await expect(page.getByText('一号生产单元', { exact: true })).toBeHidden();

  await company.locator('summary').first().click();
  await expect(company).toHaveJSProperty('open', true);
  await expect(page.getByText('一号生产单元', { exact: true })).toBeVisible();
});
