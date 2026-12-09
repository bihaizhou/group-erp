import type { AppClientRegisteredRoute } from '@nocobase/app-client/plugins';
import { describe, expect, it } from 'vitest';
import {
  buildRouteNavigation,
  selectedNavigationId,
} from '../../client/routing/route-navigation.js';
import { collapseProductionShiftNavigation } from '../../client/lib/navigation-transform.js';

const page = (name: string, path: string): AppClientRegisteredRoute => ({
  name,
  id: name,
  path,
  auth: 'required',
  packageName: 'test',
  source: 'application',
  navigation: { title: name },
  componentLoader: async () => ({ default: () => null }),
});

describe('route navigation', () => {
  it('promotes visible descendants of hidden pages and removes denied subtrees and empty groups', () => {
    const routes = [
      {
        ...page('hidden', '/hidden'),
        navigation: undefined,
        children: [page('child', '/hidden/child')],
      },
      {
        ...page('denied', '/denied'),
        children: [page('secret', '/denied/secret')],
      },
      { ...page('empty', '/empty'), componentLoader: undefined, children: [] },
    ];
    expect(
      buildRouteNavigation(routes, new Set(['test:/denied:denied'])).map(
        ({ route }) => route.id,
      ),
    ).toEqual(['child']);
  });
  it('does not select an unrelated menu for a matched hidden root page', () => {
    const routes = [
      page('home', '/'),
      { ...page('hidden', '/hidden'), navigation: undefined },
    ];
    expect(selectedNavigationId(routes, '/hidden')).toBeUndefined();
  });

  it('selects the deepest menu page through hidden descendants and multiple groups', () => {
    const routes = [
      {
        ...page('group', '/'),
        componentLoader: undefined,
        children: [
          {
            ...page('orders', '/orders'),
            children: [
              { ...page('detail', '/orders/:orderId'), navigation: undefined },
            ],
          },
        ],
      },
    ];
    expect(selectedNavigationId(routes, '/orders/42')).toBe(
      'test:/orders:orders',
    );
  });

  it('collapses production-report and production-shift-reports into one sidebar entry while preserving activeRouteKeys', () => {
    const routes = [
      {
        ...page('production', '/functions/production'),
        componentLoader: undefined,
        children: [
          page('production-overview', '/functions/production/overview'),
          page('production-report', '/functions/production/report'),
          page(
            'production-shift-reports',
            '/functions/production/shift-reports',
          ),
          page('production-weighbills', '/functions/production/weighbills'),
        ],
      },
    ];
    // User with both entry and review permissions sees one "生产班报" item opening entry first
    const both = collapseProductionShiftNavigation(
      buildRouteNavigation(routes, new Set()),
    );
    expect(both[0].children.map((c) => c.route.name)).toEqual([
      'production-overview',
      'production-report',
      'production-weighbills',
    ]);
    expect(both[0].children[1].route.navigation?.title).toBe(
      'production.shiftReportMenuTitle',
    );
    expect(both[0].children[1].activeRouteKeys).toEqual([
      'test:/functions/production/report:production-report',
      'test:/functions/production/shift-reports:production-shift-reports',
    ]);

    // Read-only viewer without production-report opens shift-reports directly under the same menu title
    const viewerOnly = collapseProductionShiftNavigation(
      buildRouteNavigation(
        routes,
        new Set(['test:/functions/production/report:production-report']),
      ),
    );
    expect(viewerOnly[0].children.map((c) => c.route.name)).toEqual([
      'production-overview',
      'production-shift-reports',
      'production-weighbills',
    ]);
    expect(viewerOnly[0].children[1].route.navigation?.title).toBe(
      'production.shiftReportMenuTitle',
    );
  });
});
