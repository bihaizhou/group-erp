import { supportsMobileTask } from '../../client/lib/mobile-tasks.js';
import { describe, expect, it } from 'vitest';
import {
  autoRuntime,
  isShiftQuantity,
  manualRuntime,
  markRemainingPresent,
  validShiftTime,
} from '../../client/pages/production/shift-entry.js';
import { previewShift } from '../../client/pages/production/yield.js';
import type {
  ProductionUnitMaterial,
  AttendanceStatus,
} from '../../client/pages/production/model.js';

describe('shift entry', () => {
  it('only fills the unmarked people and preserves recorded reasons', () => {
    const rows: { status: AttendanceStatus; absenceReason: string }[] = [
      { status: 'leave', absenceReason: 'medical' },
      { status: 'absent', absenceReason: 'missed bus' },
      { status: 'rest', absenceReason: '' },
      { status: 'unrecorded', absenceReason: '' },
    ];
    const marked = markRemainingPresent(rows);
    expect(marked.slice(0, 3)).toEqual(rows.slice(0, 3));
    expect(marked[3]?.status).toBe('present');
    expect(rows[3]?.status).toBe('unrecorded');
    expect(markRemainingPresent(marked)).toEqual(marked);
  });
  it('does not replace an explicitly saved zero runtime', () => {
    expect(manualRuntime({ runtimeMinutes: 0, downtimeMinutes: 20 })).toBe(
      true,
    );
    expect(manualRuntime({ runtimeMinutes: 690, downtimeMinutes: 30 })).toBe(
      false,
    );
    expect(autoRuntime(30)).toBe(690);
    expect(autoRuntime(880)).toBe(0);
  });
  it('accepts an overnight stop and a shift boundary but rejects reversed or wrong-shift stops', () => {
    expect(validShiftTime('night', '23:50', '00:20')).toBe(true);
    expect(validShiftTime('night', '20:00', '08:00')).toBe(true);
    expect(validShiftTime('night', '01:20', '23:00')).toBe(false);
    expect(validShiftTime('day', '08:00', '')).toBe(true);
    expect(validShiftTime('day', '10:00', '09:00')).toBe(false);
    expect(validShiftTime('day', '20:00', '')).toBe(false);
    expect(validShiftTime('day', '', '')).toBe(false);
  });
  it('applies the same decimal limits to inventory and output', () => {
    for (const s of ['', '0', '2.5', '0.000001', '123456789012345678'])
      expect(isShiftQuantity(s)).toBe(true);
    for (const s of [
      '-1',
      'abc',
      '00',
      '1e6',
      '1.0000001',
      '1234567890123456789',
    ])
      expect(isShiftQuantity(s)).toBe(false);
  });
  it('keeps auxiliaries outside the feed balance and uses the output mapping', () => {
    const mix = [
      ['s', 'feedstock', null],
      ['m', 'product', 'metal'],
      ['b', 'product', 'sand'],
      ['x', 'auxiliary', null],
    ].map(([skuId, role, outputType]) => ({
      skuId,
      role,
      outputType,
    })) as ProductionUnitMaterial[];
    expect(
      previewShift(mix, {
        s: { quantity: '120.5' },
        m: { quantity: '8.25' },
        b: { quantity: '112.25' },
        x: { quantity: '0.16' },
      }),
    ).toMatchObject({ gap: 0, metalTons: 8.25, sandTons: 112.25 });
  });
});

it('allows mobile entry into the material record without opening other maintenance paths', () => {
  const base = '/functions/warehouse/materials',
    id = '616c8ee0-5834-4c26-a8ab-2cd839e44977';
  for (const part of [
    '',
    '/new',
    '/newRequest',
    '/' + id,
    '/edit/' + id,
    '/' + id + '/actions/submit',
    '/requests',
  ])
    expect(supportsMobileTask(base + part)).toBe(true);
  for (const part of [
    '/names',
    '/references',
    '/unitRules',
    '/units',
    '/requests/' + id + '/newSku',
    '/overview',
  ])
    expect(supportsMobileTask(base + part)).toBe(false);
});
