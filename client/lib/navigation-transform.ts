import { groupFoundationNavigation } from '@nocobase/app-plugin-foundation/client';
import type { RouteNavigationItem } from '../routing/route-navigation.js';

/** Application-owned navigation customization, applied after permission filtering. */
export function transformNavigation(
  items: RouteNavigationItem[],
): RouteNavigationItem[] {
  return groupFoundationNavigation(
    collapseProductionShiftNavigation(collapsePermissionNavigation(items)),
  );
}

const shiftReportRouteNames = new Set([
  'production-report',
  'production-shift-reports',
]);

/**
 * Collapses the shift-report entry page (`production-report`) and audit/history
 * page (`production-shift-reports`) into a single "生产班报" sidebar item that
 * opens the first permitted tab while keeping both routes and page grants intact.
 */
export function collapseProductionShiftNavigation(
  items: RouteNavigationItem[],
): RouteNavigationItem[] {
  return items.map((item) => {
    const children = collapseProductionShiftNavigation([...item.children]);
    if (item.route.name !== 'production') {
      return { ...item, children };
    }
    const shiftItems = children.filter((child) =>
      shiftReportRouteNames.has(child.route.name ?? ''),
    );
    if (shiftItems.length === 0) {
      return { ...item, children };
    }
    const primary = shiftItems[0];
    const activeRouteKeys = shiftItems.flatMap((child) =>
      child.activeRouteKeys?.length
        ? child.activeRouteKeys
        : [
            `${child.route.packageName}:${child.route.path}:${child.route.id}`,
          ],
    );
    const merged: RouteNavigationItem = {
      route: {
        ...primary.route,
        navigation: {
          ...primary.route.navigation,
          title: 'production.shiftReportMenuTitle',
        },
      },
      children: [],
      activeRouteKeys,
    };
    let inserted = false;
    const nextChildren: RouteNavigationItem[] = [];
    for (const child of children) {
      if (shiftReportRouteNames.has(child.route.name ?? '')) {
        if (!inserted) {
          nextChildren.push(merged);
          inserted = true;
        }
        continue;
      }
      nextChildren.push(child);
    }
    return { ...item, children: nextChildren };
  });
}

/** One sidebar entry opens the first readable tab; original routes and guards remain unchanged. */
export function collapsePermissionNavigation(
  items: RouteNavigationItem[],
): RouteNavigationItem[] {
  return items.map((item) => {
    if (item.route.name !== 'permissionManagement')
      return {
        ...item,
        children: collapsePermissionNavigation([...item.children]),
      };
    const first = item.children[0];
    if (!first) return item;
    return {
      route: {
        ...first.route,
        name: item.route.name,
        navigation: item.route.navigation,
      },
      children: [],
      activeRouteKeys: item.children.map(
        (child) =>
          `${child.route.packageName}:${child.route.path}:${child.route.id}`,
      ),
    };
  });
}
