/** The mobile workspace is opt-in. Its links and direct URL policy share one list.
 * This decides presentation only. Route authorization and server guards still apply. */
export const mobileTasks = [
  ['procurement-requests', 'procurement/requests', 'procurement.requests'],
  ['requisitions-requests', 'requisitions/requests', 'requisitions.requests'],
  ['warehouse-materials', 'warehouse/materials'],
  ['warehouse-material-requests', 'warehouse/materials/requests'],
  ['production-report', 'production/report'],
  ['production-overtime', 'production/overtime'],
  ['hse-hazards', 'hse/hazards'],
  ['hse-work-permits', 'hse/work-permits'],
  ['people-changes', 'personnel/changes'],
  ['production-weighbills', 'production/weighbills'],
  ['production-downtime', 'production/downtime'],
  ['hse-inspections', 'hse/inspections'],
  ['hse-incidents', 'hse/incidents'],
  ['hse-actions', 'hse/actions'],
  ['hse-training-records', 'hse/training-records'],
  ['operations-issues', 'operations/issues'],
  ['warehouse-inbounds', 'warehouse/inbounds', 'warehouse.documents'],
  ['warehouse-outbounds', 'warehouse/outbounds', 'warehouse.documents'],
  ['warehouse-transfers', 'warehouse/transfers', 'warehouse.transfers'],
  ['warehouse-counts', 'warehouse/counts', 'warehouse.counts'],
  ['procurement-orders', 'procurement/orders', 'procurement.orders'],
  ['sales-orders', 'sales/orders', 'sales.orders'],
  ['sales-receivables', 'sales/receivables'],
  ['people-assets', 'assets'],
  ['people-evaluations', '/human-resources/evaluations'],
  ['people-developmentPlans', '/human-resources/developmentPlans'],
  ['people-workforcePlans', '/human-resources/workforcePlans'],
  ['production-shift-reports', 'production/shift-reports'],
  ['people-approvals', 'personnel/approvals'],
] as const;

export const taskPath = (path: string) =>
  path.startsWith('/') ? path : '/functions/' + path;

const taskRoots = mobileTasks
  .filter(([id]) => id !== 'warehouse-materials')
  .map(([, path]) => taskPath(path));
export function supportsMobileTask(pathname: string, search = ''): boolean {
  const path = pathname.replace(/\/+$/, '') || '/';
  if (path === '/') return true;
  if (/^\/human-resources\/profiles\/[a-f0-9-]{36}$/.test(path)) return true;
  if (
    path === '/functions/warehouse/overview' ||
    path === '/functions/warehouse/inventory' ||
    /^\/functions\/warehouse\/inventory\/(reserve|release|facts)(\/|$)/.test(
      path,
    )
  )
    return true;
  if (path === '/inbox') {
    const tab = new URLSearchParams(search).get('tab');
    return !tab || tab === 'approvals' || tab === 'notifications';
  }
  // Only master records and their own operations. The root also contains desktop setup pages.
  if (
    /^\/functions\/warehouse\/materials(?:\/(?:new|newRequest|(?:edit\/)?[a-f0-9-]{36}(?:\/edit|\/actions\/[a-zA-Z]+)?))?$/.test(
      path,
    )
  )
    return true;
  // Material maintenance may also be opened from the request's detail layer.
  if (/\/(?:newSku|skus|settings|setup)(?:\/|$)/.test(path)) return false;
  return taskRoots.some((root) => path === root || path.startsWith(root + '/'));
}
