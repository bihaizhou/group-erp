import {
  CalendarClock,
  CalendarDays,
  Clock3,
  ClipboardCheck,
  Factory,
  FileText,
  Scale,
  Settings2,
  TimerOff,
  Wrench,
  LayoutDashboard,
} from 'lucide-react';
import type { AppClientRouteDefinition } from '@nocobase/app-client/plugins';
import { declarePageDataResources } from '../../routing/page-data-resources.js';

declarePageDataResources('production-weighbills', []);

const pageAuthz = (id: string) =>
  ({ resource: { type: 'page', id }, action: 'access' }) as const;

export const productionRoutes: AppClientRouteDefinition[] = [
  {
    name: 'production',
    navigation: { title: 'production.title', icon: Factory, order: 55 },
    children: [
      {
        name: 'production-overview',
        path: '/functions/production/overview',
        auth: 'required',
        authz: pageAuthz('production-overview'),
        companyScope: 'production/companies',
        navigation: { title: 'dashboard.menu', icon: LayoutDashboard },
        componentLoader: () => import('./overview.js'),
      },
      {
        name: 'production-report',
        path: '/functions/production/report',
        auth: 'required',
        authz: pageAuthz('production-report'),
        companyScope: 'production/companies',
        lockCompany: true,
        navigation: { title: 'production.reportTitle', icon: ClipboardCheck },
        componentLoader: () => import('./report.js'),
      },
      {
        name: 'production-shift-reports',
        path: '/functions/production/shift-reports',
        auth: 'required',
        authz: pageAuthz('production-shift-reports'),
        companyScope: 'production/companies',
        navigation: { title: 'production.shiftReports', icon: FileText },
        componentLoader: () => import('./shift-reports.js'),
      },
      {
        name: 'production-weighbills',
        path: '/functions/production/weighbills',
        auth: 'required',
        authz: pageAuthz('production-weighbills'),
        companyScope: 'slag/companies',
        navigation: { title: 'production.weighbills', icon: Scale },
        componentLoader: () => import('./weighbills.js'),
      },
      {
        name: 'production-setup',
        path: '/functions/production/setup',
        auth: 'required',
        authz: pageAuthz('production-setup'),
        companyScope: 'production/companies',
        navigation: { title: 'production.setup', icon: Settings2 },
        componentLoader: () => import('./setup.js'),
      },
      {
        name: 'production-schedules',
        path: '/functions/production/schedules',
        auth: 'required',
        authz: pageAuthz('production-schedules'),
        companyScope: 'production/companies',
        navigation: { title: 'production.schedules', icon: CalendarDays },
        componentLoader: () => import('./schedules.js'),
      },
      {
        name: 'production-equipment',
        path: '/functions/production/equipment',
        auth: 'required',
        authz: pageAuthz('production-equipment'),
        companyScope: 'production/companies',
        navigation: { title: 'production.equipment', icon: Wrench },
        componentLoader: () => import('./equipment.js'),
      },
      {
        name: 'production-maintenance-plans',
        path: '/functions/production/maintenance-plans',
        auth: 'required',
        authz: pageAuthz('production-maintenance-plans'),
        companyScope: 'production/companies',
        navigation: {
          title: 'production.maintenancePlans',
          icon: CalendarClock,
        },
        componentLoader: () => import('./maintenance-plans.js'),
      },
      {
        name: 'production-downtime',
        path: '/functions/production/downtime',
        auth: 'required',
        authz: pageAuthz('production-downtime'),
        companyScope: 'production/companies',
        navigation: { title: 'production.downtimeTitle', icon: TimerOff },
        componentLoader: () => import('./downtime.js'),
      },
      {
        name: 'production-overtime',
        path: '/functions/production/overtime',
        auth: 'required',
        authz: pageAuthz('production-overtime'),
        companyScope: 'production/companies',
        navigation: { title: 'production.overtime', icon: Clock3 },
        componentLoader: () => import('./overtime.js'),
      },
    ],
  },
];
