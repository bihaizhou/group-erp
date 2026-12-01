import { defineMigration } from '@nocobase/db';

const LEGACY_UNIQUE_NAME =
  'idx_prd_shift_report_outputs_report_id_output_type';
const SKU_UNIQUE_NAME = 'prdShiftReportOutputs_report_sku_unique';

/**
 * Allows a single production shift report to record multiple SKUs under the
 * same outputType (e.g. crushed iron, iron powder, burnt aluminum, copper sand
 * all under `metal`) by replacing the unique constraint on
 * (reportId, outputType) with (reportId, skuId).
 */
export default defineMigration({
  name: '202612010001_production_multi_metal_outputs',
  async up({ builder }) {
    await builder.dropConstraint('prdShiftReportOutputs', LEGACY_UNIQUE_NAME);
    await builder.alterCollection('prdShiftReportOutputs', (c) => {
      c.unique(['reportId', 'skuId'], { name: SKU_UNIQUE_NAME });
    });
  },
  async down({ builder }) {
    await builder.dropConstraint('prdShiftReportOutputs', SKU_UNIQUE_NAME);
    await builder.alterCollection('prdShiftReportOutputs', (c) => {
      c.unique(['reportId', 'outputType'], { name: LEGACY_UNIQUE_NAME });
    });
  },
});
