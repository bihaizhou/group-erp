import { expect, it } from 'vitest';
import {
  resolveAppClientContributions,
  type AppClientRegisteredRoute,
} from '@nocobase/app-client/plugins';
import applicationRoutes from '../../client/routes.js';
import { pageFieldVisibilityPageKeys } from '../../client/pages/settings/page-field-visibility-pages.js';
import { canonicalPageKey } from '../../client/pages/settings/page-keys.js';

const application = resolveAppClientContributions([
  { packageName: 'inert', source: 'application', routes: applicationRoutes },
]);
const flatten = (
  routes: readonly AppClientRegisteredRoute[],
): AppClientRegisteredRoute[] =>
  routes.flatMap((route) => [route, ...flatten(route.children ?? [])]);
const isSettings = (r: AppClientRegisteredRoute) =>
  r.source === 'application' &&
  ['settings', 'systemManagement'].includes(r.name);
const pages = flatten(application.routes).filter(
  (r) =>
    r.componentLoader &&
    r.auth === 'required' &&
    typeof r.authz === 'object' &&
    r.authz.resource.type === 'page' &&
    !isSettings(r),
);

it('resolves canonical page keys and field visibility coverage without crashing', () => {
  const keys = [...new Set(pages.map((p) => canonicalPageKey(p.name)))];
  expect(keys.length).toBeGreaterThan(0);
  expect(pageFieldVisibilityPageKeys.size).toBeGreaterThan(0);
});
