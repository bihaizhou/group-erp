import {
  Settings,
  Users,
  ShieldCheck,
  KeyRound,
  ListFilter,
  Eye,
  MessageSquare,
  ScrollText,
} from 'lucide-react';
import {
  defineAppRoutes,
  type AppClientRouteContribution,
} from '@nocobase/app-client/plugins';

/** Register this contribution as business capabilities are developed; keep a bare Home-only application free of settings. */
const systemSettingsRoutes: AppClientRouteContribution = defineAppRoutes([
  {
    name: 'settings',
    path: '/settings',
    navigation: { title: 'settings.title', icon: Settings, order: 100 },
    children: [
      {
        name: 'settingsIndex',
        path: '',
        auth: 'required',
        // The hub is a static shell with no protected data of its own. Each
        // administration entry is filtered on the client by the signed-in
        // user's capability (overview.tsx checks useCan per entry), so the hub
        // route opts out of a page-level gate while every child page keeps its
        // own authz check.
        authz: 'skip',
        breadcrumb: { title: 'settingsHub.title' },
        componentLoader: () => import('./overview.js'),
      },
      {
        name: 'settingsUsers',
        path: '/users',
        auth: 'required',
        authz: { resource: { type: 'user', id: '*' }, action: 'read' },
        navigation: { title: 'settings.users', icon: Users },
        breadcrumb: { title: 'settings.users' },
        componentLoader: () => import('./users.js'),
        children: [
          {
            name: 'settingsUserCreate',
            path: 'create',
            authz: { resource: { type: 'user', id: '*' }, action: 'create' },
            componentLoader: () => import('./user-form.js'),
          },
          {
            name: 'settingsUser',
            path: ':userId',
            componentLoader: () => import('./user-detail.js'),
            children: [
              {
                name: 'settingsUserEdit',
                path: 'edit',
                componentLoader: () => import('./user-form.js'),
              },
            ],
          },
        ],
      },
      {
        name: 'permissionManagement',
        navigation: {
          title: 'settings.permissionManagement',
          icon: ShieldCheck,
        },
        breadcrumb: { title: 'settings.permissionManagement' },
        children: [
          {
            name: 'settingsRoles',
            path: '/roles',
            auth: 'required',
            authz: {
              resource: {
                type: 'settings',
                id: 'authorization.permission-sets',
              },
              action: 'read',
            },
            navigation: { title: 'settings.roles', icon: KeyRound },
            breadcrumb: { title: 'settings.roles' },
            componentLoader: () => import('./roles.js'),
            children: [
              {
                name: 'settingsRoleCreate',
                path: 'create',
                authz: {
                  resource: {
                    type: 'settings',
                    id: 'authorization.permission-sets',
                  },
                  action: 'create',
                },
                breadcrumb: { title: 'settings.newRole' },
                componentLoader: () => import('./role-form.js'),
              },
              {
                name: 'settingsRoleEdit',
                path: ':key/edit',
                breadcrumb: { title: 'settings.editRole' },
                componentLoader: () => import('./role-form.js'),
              },
            ],
          },
          {
            name: 'settingsDefaultAccess',
            path: '/default-access',
            auth: 'required',
            authz: {
              resource: {
                type: 'settings',
                id: 'authorization.default-access',
              },
              action: 'read',
            },
            navigation: {
              title: 'settings.defaultAccess.title',
              icon: ListFilter,
            },
            breadcrumb: { title: 'settings.defaultAccess.title' },
            componentLoader: () => import('./default-access.js'),
            children: [
              {
                name: 'settingsDefaultAccessCreate',
                path: 'create',
                authz: {
                  resource: {
                    type: 'settings',
                    id: 'authorization.default-access',
                  },
                  action: 'create',
                },
                breadcrumb: { title: 'settings.defaultAccess.new' },
                componentLoader: () => import('./default-access-form.js'),
              },
              // Read permission opens the full rule even when the viewer may not update it.
              {
                name: 'settingsDefaultAccessEdit',
                path: ':key/edit',
                breadcrumb: { title: 'settings.defaultAccess.edit' },
                componentLoader: () => import('./default-access-form.js'),
              },
            ],
          },
          {
            name: 'settingsIdentityPreview',
            path: '/identity-preview',
            auth: 'required',
            // The server only lets the super administrator start a preview;
            // this gate keeps the page out of every other role's navigation.
            authz: {
              resource: {
                type: 'settings',
                id: 'identity-preview',
              },
              action: 'manage',
            },
            navigation: { title: 'identityPreview.title', icon: Eye },
            breadcrumb: { title: 'identityPreview.title' },
            componentLoader: () => import('./identity-preview.js'),
          },
          {
            name: 'settingsDingtalk',
            path: '/dingtalk',
            auth: 'required',
            authz: {
              resource: {
                type: 'settings',
                id: 'authorization.permission-sets',
              },
              action: 'read',
            },
            navigation: {
              title: 'enterprise.dingtalk.title',
              icon: MessageSquare,
            },
            breadcrumb: { title: 'enterprise.dingtalk.title' },
            componentLoader: () => import('./dingtalk.js'),
          },
          {
            name: 'settingsAuditCenter',
            path: '/audit-logs',
            auth: 'required',
            authz: {
              resource: {
                type: 'settings',
                id: 'authorization.permission-sets',
              },
              action: 'read',
            },
            navigation: {
              title: 'enterprise.auditCenter.title',
              icon: ScrollText,
            },
            breadcrumb: { title: 'enterprise.auditCenter.title' },
            componentLoader: () => import('./audit-center.js'),
          },
        ],
      },
    ],
  },
  {
    name: 'legacyUsers',
    path: '/users',
    auth: 'required',
    // Redirect target is /settings/users; mirror its authorization so the
    // legacy path never out-grants the real page.
    authz: { resource: { type: 'user', id: '*' }, action: 'read' },
    componentLoader: () => import('./legacy-redirect.js'),
  },
  {
    name: 'legacyRoles',
    path: '/roles',
    auth: 'required',
    // Redirect target is /settings/roles; mirror its authorization.
    authz: {
      resource: { type: 'settings', id: 'authorization.permission-sets' },
      action: 'read',
    },
    componentLoader: () => import('./legacy-redirect.js'),
  },
]);
export default systemSettingsRoutes;
