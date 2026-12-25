import { expect, it } from 'vitest';
import {
  mobileTasks,
  supportsMobileTask,
  taskPath,
} from '../../client/lib/mobile-tasks.js';

it('keeps every published task and request entry reachable on mobile', () => {
  for (const [, path, resource] of mobileTasks) {
    expect(supportsMobileTask(taskPath(path))).toBe(true);
    if (resource)
      expect(supportsMobileTask(taskPath(path) + '/new')).toBe(true);
  }
});

it.each([
  '/',
  '/inbox?tab=approvals&view=initiated',
  '/inbox?tab=notifications',
  '/functions/requisitions/requests/new/lines/l/select',
  '/functions/procurement/requests/p/actions/approve',
  '/functions/sales/orders/o/documents/d/returns/new',
  '/functions/warehouse/overview',
  '/functions/warehouse/inventory',
  '/functions/warehouse/materials/requests/a/actions/return',
  '/functions/requisitions/requests/a/lines/b/governance/offer',
  '/human-resources/workforcePlans/w/edit',
])('retains the whole task for %s', (address) => {
  const [path, search] = address.split('?');
  expect(supportsMobileTask(path, search)).toBe(true);
});

it.each([
  '/settings/roles/create',
  '/settings/users/a/edit',
  '/users',
  '/roles',
  '/organization/positions/new',
  '/organization/history',
  '/inbox?tab=delegations',
  '/inbox/?tab=rules',
  '/inbox?tab=newAdminTool',
  '/human-resources/models/edit/x',
  '/functions/production/setup',
  '/functions/warehouse/settings/warehouses/edit/w',
  '/functions/warehouse/materials/requests/r/newSku',
  '/functions/warehouse/materials/requests/r/skus/s/edit',
  '/functions/procurement/requests-configuration',
  '/functions/procurement/settings/edit/price',
  '/functions/personnel/approval-settings',
  '/functions/requisitions/purposes/new',
  '/functions/sales/prices',
  '/functions/warehouse/materials/templates',
  '/functions/production/overview',
])('keeps %s on desktop including direct links', (address) => {
  const [path, search] = address.split('?');
  expect(supportsMobileTask(path, search)).toBe(false);
});
