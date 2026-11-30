import { defineMigration } from '@nocobase/db';

const INDEXES: readonly (readonly [string, string, string[]])[] = [
  ['stockDocuments', 'idx_stock_docs_subject_kind_status', ['subjectId', 'kind', 'status']],
  ['stockDocuments', 'idx_stock_docs_po', ['purchaseOrderId']],
  ['stockDocuments', 'idx_stock_docs_so', ['salesOrderId']],
  ['stockDocuments', 'idx_stock_docs_issue', ['issueRequestId']],
  ['stockDocuments', 'idx_stock_docs_transfer', ['transferId']],
  ['stockDocuments', 'idx_stock_docs_count', ['countId']],
  ['stockDocuments', 'idx_stock_docs_orig', ['originalDocumentId']],
  ['stockReservations', 'idx_stock_res_balance', ['balanceId']],
  ['stockReservations', 'idx_stock_res_source_so_line', ['sourceKind', 'salesOrderLineId']],
  ['stockReservations', 'idx_stock_res_issue', ['issueRequestId']],
  ['stockReservations', 'idx_stock_res_so', ['salesOrderId']],
  ['stockDocumentLines', 'idx_stock_doc_lines_sku', ['skuId']],
  ['stockDocumentLines', 'idx_stock_doc_lines_po_line', ['purchaseOrderLineId']],
  ['stockDocumentLines', 'idx_stock_doc_lines_so_line', ['salesOrderLineId']],
  ['stockDocumentLines', 'idx_stock_doc_lines_issue_line', ['issueRequestLineId']],
  ['prdShiftReportInputs', 'idx_prd_inputs_stock_line', ['stockDocumentLineId']],
  ['stockMovements', 'idx_stock_mov_subject_created', ['subjectId', 'createdAt']],
  ['stockMovements', 'idx_stock_mov_doc', ['documentId']],
  ['stockMovements', 'idx_stock_mov_sku', ['skuId']],
  ['salesReceivables', 'idx_sales_recv_subject_cust_status', ['subjectId', 'customerId', 'status']],
  ['salesReceivables', 'idx_sales_recv_subject_created', ['subjectId', 'createdAt']],
  ['assets', 'idx_assets_custodian', ['custodianEmployeeId']],
  ['assets', 'idx_assets_subject_updated', ['subjectId', 'updatedAt']],
  ['assets', 'idx_assets_source_doc', ['sourceDocumentId']],
];

/**
 * Delivery hardening migration:
 * 1. Adds idempotency `requestKey` + unique constraint on `salesPayments` so
 *    payment retries cannot double-post.
 * 2. Adds high-frequency filter and foreign-key indexes across core inventory,
 *    production, sales-ledger and asset collections.
 */
export default defineMigration({
  name: '202611290001_erp_delivery_hardening',
  async up({ builder }) {
    await builder.alterCollection('salesPayments', (c) => {
      c.string('requestKey', { length: 98, nullable: true });
      c.unique(['requestKey'], { name: 'salesPayments_requestKey_unique' });
    });
    for (const [collection, name, fields] of INDEXES) {
      await builder.alterCollection(collection, (c) => {
        c.index(fields, { name });
      });
    }
  },
  async down({ builder }) {
    for (const [collection, name] of [...INDEXES].reverse()) {
      await builder.dropIndex(collection, name);
    }
    await builder.dropConstraint('salesPayments', 'salesPayments_requestKey_unique');
    await builder.alterCollection('salesPayments', (c) => {
      c.dropField('requestKey');
    });
  },
});
