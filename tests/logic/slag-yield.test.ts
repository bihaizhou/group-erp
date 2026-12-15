import { expect, it } from 'vitest';
import {
  previewShift,
  computeShiftYieldMetrics,
} from '../../client/pages/production/yield.js';
import type { ProductionUnitMaterial } from '../../client/pages/production/model.js';

it('uses configured classification even for misleading names, then snapshots confirmed output', () => {
  const items = [
    { skuId: 'feed', role: 'feedstock' },
    {
      skuId: 'copper',
      role: 'byproduct',
      skuCode: 'COPPER-SAND',
      outputType: 'metal',
    },
    { skuId: 'iron', role: 'product', skuName: '砂' },
    { skuId: 'product', role: 'product', outputType: 'sand' },
    { skuId: 'drug', role: 'auxiliary' },
  ] as ProductionUnitMaterial[];
  const inputs = {
    feed: { quantity: '50' },
    copper: { quantity: '0.2' },
    iron: { quantity: '5.5' },
    product: { quantity: '36' },
    drug: { quantity: '0.1' },
  };
  const saved = {
    processedQuantity: '50',
    metalQuantity: '5.7',
    sandQuantity: '36',
  };
  const result = previewShift(items, inputs);
  expect(result).toEqual(computeShiftYieldMetrics(saved));
  expect(result.gap).toBe(8.3);
  expect(result.recoveryPct).toBeCloseTo(11.4);
  items[1].skuName = 'SAND';
  expect(previewShift(items, inputs)).toEqual(result);
  items[1].outputType = 'sand';
  expect(previewShift(items, inputs).metalTons).toBe(5.5);
  expect(computeShiftYieldMetrics(saved).metalTons).toBe(5.7);
  expect(previewShift(items, {}).recoveryPct).toBeNull();
});
