import { describe, expect, test } from 'vitest';
import seed from '../../database/main/seeds/202612070001_production_role_boundary_cleanup.js';
import equipmentOpsSeed from '../../database/main/seeds/202612260001_production_lead_equipment_ops.js';

describe('production role boundary cleanup seed', () => {
  test('removes production-report from production-group-viewer and creates read-only production-project-viewer without workshop entry or setup pages', async () => {
    const rows = new Map<string, Record<string, unknown>>([
      [
        'production-group-viewer',
        {
          id: 'production-group-viewer',
          key: 'production-group-viewer',
          grants: [
            {
              resource: { type: 'page', id: 'production-overview' },
              actions: [{ action: 'access' }],
            },
            {
              resource: { type: 'page', id: 'production-report' },
              actions: [{ action: 'access' }],
            },
            {
              resource: { type: 'page', id: 'production-shift-reports' },
              actions: [{ action: 'access' }],
            },
            {
              resource: { type: 'settings', id: 'production' },
              actions: [{ action: 'read' }, { action: 'readAll' }],
            },
          ],
        },
      ],
    ]);

    const repository = () => ({
      async findOne({ filter }: { filter: { key: string } }) {
        return rows.get(filter.key) ?? null;
      },
      async exists({ filter }: { filter: { key: string } }) {
        return rows.has(filter.key);
      },
      async updateOne({
        filter,
        values,
      }: {
        filter: { key: string };
        values: Record<string, unknown>;
      }) {
        const cur = rows.get(filter.key);
        if (cur) rows.set(filter.key, { ...cur, ...values });
      },
      async createOne({ values }: { values: Record<string, unknown> }) {
        rows.set(String(values.key), values);
      },
    });

    await seed.run({ repository } as never);

    const gvGrants = rows.get('production-group-viewer')!.grants as {
      resource?: { type?: string; id?: string };
      actions?: { action: string }[];
    }[];
    const gvPages = gvGrants
      .filter((g) => g.resource?.type === 'page')
      .map((g) => g.resource?.id);
    expect(gvPages).not.toContain('production-report');
    expect(gvPages).toContain('production-overview');
    expect(gvPages).toContain('production-shift-reports');

    const pv = rows.get('production-project-viewer');
    expect(pv).toBeTruthy();
    const pvGrants = pv!.grants as {
      resource?: { type?: string; id?: string };
      actions?: { action: string }[];
    }[];
    const pvPages = pvGrants
      .filter((g) => g.resource?.type === 'page')
      .map((g) => g.resource?.id);
    expect(pvPages).toContain('production-overview');
    expect(pvPages).toContain('production-shift-reports');
    expect(pvPages).toContain('production-weighbills');
    expect(pvPages).not.toContain('production-report');
    expect(pvPages).not.toContain('production-setup');

    const pvSettings = pvGrants.find(
      (g) => g.resource?.type === 'settings' && g.resource?.id === 'production',
    );
    expect(pvSettings?.actions?.map((a) => a.action)).toEqual(['read']);
  });

  test('grants production-lead equipment and maintenance plan pages without approve action', async () => {
    const rows = new Map<string, Record<string, unknown>>([
      [
        'production-lead',
        {
          id: 'production-lead',
          key: 'production-lead',
          grants: [
            {
              resource: { type: 'page', id: 'production-report' },
              actions: [{ action: 'access' }],
            },
            {
              resource: { type: 'settings', id: 'production' },
              actions: [{ action: 'read' }, { action: 'manage' }],
            },
          ],
        },
      ],
    ]);

    const repository = () => ({
      async findOne({ filter }: { filter: { key: string } }) {
        return rows.get(filter.key) ?? null;
      },
      async updateOne({
        filter,
        values,
      }: {
        filter: { key: string };
        values: Record<string, unknown>;
      }) {
        const cur = rows.get(filter.key);
        if (cur) rows.set(filter.key, { ...cur, ...values });
      },
    });

    await equipmentOpsSeed.run({ repository } as never);

    const leadGrants = rows.get('production-lead')!.grants as {
      resource?: { type?: string; id?: string };
      actions?: { action: string }[];
    }[];
    const leadPages = leadGrants
      .filter((g) => g.resource?.type === 'page')
      .map((g) => g.resource?.id);
    expect(leadPages).toContain('production-report');
    expect(leadPages).toContain('production-equipment');
    expect(leadPages).toContain('production-maintenance-plans');
    const prodSettings = leadGrants.find(
      (g) => g.resource?.type === 'settings' && g.resource?.id === 'production',
    );
    expect(prodSettings?.actions?.map((a) => a.action)).toEqual([
      'read',
      'manage',
    ]);
  });
});
