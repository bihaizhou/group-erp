import { describe, expect, it } from 'vitest';
import { canEditPeopleRecord } from '../../client/pages/people/model.js';
import {
  canStartDocument,
  canCopyExecution,
  copiedLines,
  unchangedCopyQuantity,
  missingExecutionVersion,
  sourceIsExhausted,
  exactSourceQuantity,
  exceedsReleaseBalance,
  reservationQuantityError,
  recordDraft,
  requestContent,
  validateDraft,
  type ExecutionRecord,
  executionPages,
  executionDetailCovered,
  pageFor,
} from '../../client/pages/execution/model.js';

const posted = { status: 'posted', kind: 'purchaseReceipt' };
const approved = { status: 'approved' };
const operations = [
  'receipts',
  'shipments',
  'dispatch',
  'receive',
  'discrepancy',
  'returns',
  'reversal',
];

describe('document entry points', () => {
  it('saves a reversal without validating quantities on its read-only posting lines', () => {
    const page = pageFor('/functions/warehouse/inbounds');
    const row = {
      id: 'reversal',
      kind: 'reversal',
      status: 'draft',
      code: 'REV-001',
      warehouseId: 'warehouse',
      subjectId: 'plant',
      occurredOn: '2026-12-16',
      originalDocumentId: 'loss',
      originalPostingId: 'posting',
      evidence: 'Stock check',
      reason: 'Correct the posting',
      notes: '',
      lines: [
        { id: 'stored', selectionInput: { originalLineId: 'loss-line' } },
      ],
    } as ExecutionRecord;
    const draft = recordDraft(row);
    expect(row.lines).toHaveLength(1);
    expect(draft.lines).toEqual([]);
    expect(validateDraft(page, draft, 'Reviewed')).toEqual({});
    expect(requestContent(page, draft)).toMatchObject({
      originalDocumentId: 'loss',
      originalPostingId: 'posting',
    });
    expect(requestContent(page, draft)).not.toHaveProperty('lines');
    expect(
      validateDraft(page, { ...draft, evidence: '' }, 'Reviewed'),
    ).toMatchObject({
      evidence: 'required',
    });
  });

  it('keeps copied prices, leaves demand on the original order and reuses quantities only once', () => {
    const allocation = {
      requestId: 'r1',
      requestLineId: 'l1',
      requestVersionId: 'v1',
      baseQuantity: '10',
    };
    const line = {
      id: 'original',
      notes: 'liner',
      unitPrice: '1200',
      allocations: [allocation],
      selection: {
        kind: 'known' as const,
        subjectId: 'plant',
        skuId: 'liner',
        unitId: 'pc',
        quantity: '10',
      },
    };
    const copy = copiedLines(pageFor('/functions/procurement/orders'), [line]);
    expect(copy[0].id).not.toBe(line.id);
    expect(copy[0]).toMatchObject({
      unitPrice: '1200',
      allocations: [],
      selection: line.selection,
    });
    expect(line.allocations).toEqual([allocation]);
    expect(unchangedCopyQuantity(structuredClone(copy[0]), copy)).toBe(true);
    expect(
      unchangedCopyQuantity({ ...copy[0], allocations: [allocation] }, copy),
    ).toBe(false);
    expect(
      unchangedCopyQuantity(
        {
          ...copy[0],
          selection: { ...line.selection, quantity: '7' },
        },
        copy,
      ),
    ).toBe(false);
    expect(copiedLines(pageFor('/functions/warehouse/counts'), [line])).toEqual(
      [],
    );
  });
  it('defers covered detail queries without hiding the parent of an action dialog', () => {
    for (const page of executionPages) {
      const source = `${page.base}/order-1`;
      for (const path of [source, `${source}/documents/receipt-1`]) {
        for (const child of [
          'edit',
          'copy',
          'related/a',
          'versions/v1',
          'documents/d1',
          ...operations.map((op) => `${op}/new`),
        ]) {
          expect(executionDetailCovered(`${path}/${child}`, path)).toBe(true);
          expect(executionDetailCovered(`${path}/${child}/`, `${path}/`)).toBe(
            true,
          );
        }
        for (const child of [
          '',
          '/',
          '/actions/submit',
          '/reserve',
          '0/edit',
        ]) {
          expect(executionDetailCovered(path + child, path)).toBe(false);
        }
      }
    }
  });

  it('only suppresses a missing snapshot when the complete version list is known', () => {
    const page = {
      data: [{ id: 'v1' }],
      meta: { page: 1, pageSize: 20, total: 1 },
    };
    expect(missingExecutionVersion(undefined, 'v2')).toBe(false);
    expect(missingExecutionVersion(page, 'v1')).toBe(false);
    expect(missingExecutionVersion(page, 'v2')).toBe(true);
    expect(
      missingExecutionVersion(
        { ...page, meta: { ...page.meta, total: 22 } },
        'v2',
      ),
    ).toBe(false);
    expect(
      missingExecutionVersion(
        { data: [], meta: { ...page.meta, total: 0 } },
        'v1',
      ),
    ).toBe(true);
  });
  it('keeps a partially used source selectable and recognizes decimal zeros', () => {
    expect(sourceIsExhausted([])).toBe(false);
    expect(sourceIsExhausted([{ remainingQuantity: '0.000000' }])).toBe(true);
    expect(
      sourceIsExhausted([
        { remainingQuantity: '0' },
        { remainingQuantity: '0.000001' },
      ]),
    ).toBe(false);
  });
  it('restricts copies of stock counts and transfers to cancelled sources', () => {
    for (const page of executionPages) {
      expect(canCopyExecution(page, 'cancelled')).toBe(true);
      expect(canCopyExecution(page, 'approved')).toBe(
        page.kind !== 'stockCounts' && page.kind !== 'stockTransfers',
      );
    }
  });

  it('only opens editable personnel records from saved links', () => {
    expect(canEditPeopleRecord('employees', 'active')).toBe(true);
    expect(canEditPeopleRecord('assignments', 'active')).toBe(false);
    expect(canEditPeopleRecord('employments', 'draft')).toBe(false);
    expect(canEditPeopleRecord('changes', 'draft')).toBe(true);
    expect(canEditPeopleRecord('changes', 'pending')).toBe(false);
    expect(canEditPeopleRecord('workforcePlans', 'companyConfirmed')).toBe(
      false,
    );
  });

  it('prefills the positive remaining reservation and respects partial release', () => {
    expect(exactSourceQuantity('0.1')).toBe('0.1');
    expect(exactSourceQuantity('0')).toBeUndefined();
    expect(exceedsReleaseBalance('0.05', '0.1')).toBe(false);
    expect(exceedsReleaseBalance('0.100000', '0.1')).toBe(false);
    expect(exceedsReleaseBalance('0.100001', '0.1')).toBe(true);
    expect(
      exceedsReleaseBalance('999999999999999999.000001', '999999999999999999'),
    ).toBe(true);
  });

  it('checks the remaining source and reservation before confirming quantities', () => {
    expect(reservationQuantityError('1', '0', false)).toBe(
      'reserveOverBalance',
    );
    expect(reservationQuantityError('0.100001', '0.1', false)).toBe(
      'reserveOverBalance',
    );
    expect(reservationQuantityError('0.100000', '0.1', false)).toBeUndefined();
    expect(reservationQuantityError('1', '0.9', true)).toBe(
      'releaseOverBalance',
    );
    expect(reservationQuantityError('0.000000', '0.9', true)).toBe(
      'quantityInvalid',
    );
    expect(reservationQuantityError('0.0000001', '0.9', false)).toBe(
      'quantityInvalid',
    );
  });

  for (const page of executionPages) {
    it(`keeps the actions on ${page.kind} aligned with its document type`, () => {
      const allowed = {
        purchaseOrders: ['receipts'],
        salesOrders: ['shipments'],
        stockTransfers: ['dispatch', 'receive', 'discrepancy'],
        stockCounts: [],
        inbounds: ['returns', 'reversal'],
        outbounds: ['returns', 'reversal'],
      }[page.kind];
      const record =
        page.kind === 'inbounds'
          ? posted
          : page.kind === 'outbounds'
            ? { ...posted, kind: 'issue' }
            : approved;
      expect(
        operations.filter((op) => canStartDocument(page, op, record)),
      ).toEqual(allowed);
      expect(
        operations.some((op) =>
          canStartDocument(page, op, { ...record, status: 'draft' }),
        ),
      ).toBe(false);
    });
  }

  it('uses outbound document controls for a shipment opened from a sale', () => {
    const shipment = pageFor(
      '/functions/sales/orders/order/documents/shipment/edit',
    );
    expect(shipment.kind).toBe('outbounds');
    expect(
      pageFor('/functions/procurement/orders/order/documents/receipt').kind,
    ).toBe('inbounds');
    expect(
      canStartDocument(shipment, 'returns', {
        ...posted,
        kind: 'salesShipment',
      }),
    ).toBe(true);
  });

  it('does not offer a second return of a returned item, or a reversal of a reversal', () => {
    const page = pageFor('/functions/warehouse/inbounds');
    expect(
      canStartDocument(page, 'returns', { ...posted, kind: 'salesReturn' }),
    ).toBe(false);
    expect(
      canStartDocument(page, 'reversal', { ...posted, kind: 'reversal' }),
    ).toBe(false);
    expect(
      canStartDocument(page, 'returns', { ...posted, kind: 'transferReceipt' }),
    ).toBe(false);
  });
});
