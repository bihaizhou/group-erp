import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { resolveAppClientContributions } from '@nocobase/app-client/plugins';
import applicationRoutes from '../../client/routes.js';
import {
  fieldResourcesForPage,
  pageFieldResources,
} from '../../client/pages/settings/field-permission-pages.js';
import { pagePermissionResources } from '../../client/pages/settings/page-permissions.js';
import { pagePermissionTitles } from '../../client/pages/settings/page-permission-titles.js';
import { pageDataResourcesFor } from '../../client/routing/page-data-resources.js';
import {
  FIELD_CATALOG_RESOURCES,
  INTERNAL_FIELD_NAMES,
  fieldCatalog,
} from '../../server/providers/field-catalog.js';

const application = resolveAppClientContributions([
  {
    packageName: 'page-field-coverage-app',
    source: 'application',
    routes: applicationRoutes,
  },
]);
const pages = pagePermissionResources(
  application.routes,
  pagePermissionTitles,
  (path) => path,
);
const pageIds = new Set(pages.map((page) => page.id));
const fieldlessPageIds = new Set(
  pages
    .filter((page) => pageDataResourcesFor(page.id)?.length === 0)
    .map((page) => page.id),
);
const collection = (name: string) => {
  const file = `database/main/collections/${name}/collection.json`;
  return JSON.parse(readFileSync(file, 'utf8')).collection.fields as {
    name: string;
    type?: string;
    title?: string;
  }[];
};
const database = {
  collections: () => ({
    get: async (name: string) => ({ fields: collection(name) }),
  }),
} as never;

// The collection JSON under database/main/collections is a runtime artifact
// (gitignored, written by the collection manager when the app boots). CI never
// boots the app, so the schema files are absent there: the four schema-backed
// cases below are skipped, the mapping cases above still run.
const hasRuntimeCollections = existsSync('database/main/collections');

describe('every page and every field is reachable from permission management', () => {
  it('maps every page permission to at least one field resource', () => {
    const unmapped = pages
      .filter(
        (page) =>
          !fieldlessPageIds.has(page.id) &&
          fieldResourcesForPage(page.id).length === 0,
      )
      .map((page) => page.id);
    expect(
      unmapped,
      '新增页面必须在 field-permission-pages.ts 登记字段资源，否则页面权限里没有字段入口。',
    ).toEqual([]);
  });

  it('has no stale page or resource mapping', () => {
    const stalePages = Object.keys(pageFieldResources).filter(
      (pageId) => !pageIds.has(pageId),
    );
    const catalog = new Set(
      FIELD_CATALOG_RESOURCES.map(({ resource }) => resource),
    );
    const unknownResources = [
      ...new Set(Object.values(pageFieldResources).flat()),
    ].filter((resource) => !catalog.has(resource));
    const unusedResources = [...catalog].filter(
      (resource) =>
        !Object.values(pageFieldResources).some((resources) =>
          resources.includes(resource),
        ),
    );
    expect(stalePages, '字段映射里的页面已不存在，需删除。').toEqual([]);
    expect(unknownResources, '页面引用了不存在的字段目录资源。').toEqual([]);
    expect(
      unusedResources,
      '字段目录资源必须至少被一个页面引用，否则用户永远看不到它。',
    ).toEqual([]);
  });

  it('does not repeat a resource on one page', () => {
    const repeated = Object.entries(pageFieldResources)
      .filter(([, resources]) => new Set(resources).size !== resources.length)
      .map(([pageId]) => pageId);
    expect(repeated).toEqual([]);
  });

  it.skipIf(!hasRuntimeCollections)(
    'offers every collection column, including newly migrated untitled ones',
    async () => {
      const catalog = await fieldCatalog(database);
      const byResource = new Map(
        catalog.map((entry) => [entry.resource, entry]),
      );
      const missing: string[] = [];
      for (const resource of FIELD_CATALOG_RESOURCES) {
        const entry = byResource.get(resource.resource);
        expect(entry, `目录缺少资源 ${resource.resource}`).toBeDefined();
        const names = new Set(entry!.fields.map(({ field }) => field));
        expect(
          new Set(entry!.fields.map(({ field }) => field)).size,
          `${resource.resource} 有重复字段`,
        ).toBe(entry!.fields.length);
        if (resource.manual?.length) {
          for (const field of resource.manual) {
            if (!names.has(field.field))
              missing.push(`${resource.resource}.${field.field}`);
          }
          continue;
        }
        for (const field of resource.only ?? []) {
          if (!names.has(field)) missing.push(`${resource.resource}.${field}`);
        }
        if (resource.collection) {
          const excluded = new Set(resource.exclude ?? []);
          for (const field of collection(resource.collection)) {
            if (
              !/^(id|createdBy|updatedBy|createdAt|updatedAt|version|revision|deletedAt)$/.test(
                field.name,
              ) &&
              !excluded.has(field.name) &&
              !INTERNAL_FIELD_NAMES.has(field.name) &&
              !names.has(field.name)
            ) {
              missing.push(`${resource.resource}.${field.name}`);
            }
          }
        }
      }
      expect(
        missing,
        '字段目录必须自动覆盖集合里的每一个内容字段；仅结构/内部字段可加入 exclude。',
      ).toEqual([]);
    },
  );

  it.skipIf(!hasRuntimeCollections)(
    'adds a newly migrated untitled column without editing the catalogue',
    async () => {
      const catalog = await fieldCatalog(database);
      const supplier = catalog.find(
        (entry) => entry.resource === 'procurement.supplier.identity',
      );
      expect(
        supplier?.fields.some(({ field }) => field === 'registrationCode'),
        '未登记的新列也必须自动出现在字段目录里。',
      ).toBe(true);
    },
  );

  it.skipIf(!hasRuntimeCollections)(
    'keeps internal governance columns out of the catalogue',
    async () => {
      const catalog = await fieldCatalog(database);
      const leaked = catalog.flatMap((entry) =>
        entry.fields
          .filter(({ field }) => INTERNAL_FIELD_NAMES.has(field))
          .map(({ field }) => `${entry.resource}.${field}`),
      );
      expect(leaked).toEqual([]);
    },
  );

  it.skipIf(!hasRuntimeCollections)(
    'keeps every curated field pointing at a real collection column',
    () => {
      const bad: string[] = [];
      for (const resource of FIELD_CATALOG_RESOURCES) {
        if (!resource.collection) continue;
        const fields = new Set(
          collection(resource.collection).map(({ name }) => name),
        );
        for (const field of resource.only ?? []) {
          if (!fields.has(field)) bad.push(`${resource.resource}.${field}`);
        }
      }
      expect(bad).toEqual([]);
    },
  );
});
