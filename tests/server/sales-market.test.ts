// @vitest-environment node
import { randomBytes, randomUUID } from 'node:crypto';
import { createAppTest } from '@nocobase/app-testing/server';
import { expect, vi } from 'vitest';
import { createStandaloneServer } from '../../server/standalone.js';
import { beijingMinute } from '../../shared/sales-publication.js';
import { executionFixture } from '../helpers/execution.js';
import {
  capacityView,
  warehouseView,
} from '../../server/providers/sales-market.js';

const test = createAppTest({
  createServer: createStandaloneServer,
  config: {
    app: { publicOrigin: 'http://localhost' },
    secrets: { keys: [{ version: 1, key: randomBytes(32).toString('hex') }] },
    jobs: { default: 'memory' },
    queue: { default: 'memory' },
    logging: { console: { enabled: false }, file: { enabled: false } },
  },
});
test('capacity uses physical stock, never availability or in-transit masks', async () => {
  const cap = { unitId: 't', capacity: '100', warnPercent: 90 };
  expect(capacityView(0n, cap).warning).toBe('ok');
  expect(capacityView(100000000n, cap).warning).toBe('full');
  expect(capacityView(101000000n, cap)).toMatchObject({
    warning: 'over',
    remaining: '-1',
  });
  const row = {
    warehouseId: 'A',
    quantity: '70',
    baseUnitId: 't',
    skuId: 'sand',
    reservedQuantity: '60',
    quality: 'qualified',
  };
  const metals = ['iron', 'aluminium'];
  const separate = warehouseView(
    { id: 'A' },
    [
      { ...row, skuId: 'iron' },
      { ...row, skuId: 'aluminium', quantity: '6.5', reservedQuantity: '1.5' },
    ],
    metals.map((skuId) => ({ skuId, outputType: 'metal', role: 'product' })),
    cap,
    metals.map((id) => ({ id, name: id, code: id, unit: 't', active: true })),
    [],
  );
  expect(separate).toMatchObject({
    used: '76.5',
    products: [
      { id: 'iron', quantity: '70', available: '10' },
      { id: 'aluminium', quantity: '6.5', available: '5' },
    ],
  });
  const view = warehouseView(
    { id: 'A' },
    [
      row,
      { ...row, quantity: '21', reservedQuantity: '0', quality: 'frozen' },
      { ...row, warehouseId: null },
    ],
    [{ skuId: 'sand', outputType: 'sand', role: 'product' }],
    cap,
    [{ id: 'sand', name: 'sand', code: 'S', active: true, unit: 't' }],
    [],
  );
  expect(view).toMatchObject({
    warning: 'near',
    used: '91',
    remaining: '9',
    products: [{ available: '10', reserved: '60', kind: 'sand' }],
  });
  expect(
    warehouseView(
      { id: 'A' },
      [row, { ...row, baseUnitId: 'pcs' }],
      [],
      cap,
      [],
      [],
    ),
  ).toMatchObject({ mixed: true, remaining: null, warning: 'unset' });
  expect(warehouseView({ id: 'A' }, [], [], cap, [], [])).toMatchObject({
    unitId: 't',
    physicalUnitId: '',
    used: '0',
  });
  expect(
    warehouseView(
      { id: 'A' },
      [{ ...row, baseUnitId: 'pcs' }],
      [],
      cap,
      [],
      [],
    ),
  ).toMatchObject({
    unitId: 'pcs',
    physicalUnitId: 'pcs',
    mixed: false,
    warning: 'unset',
    capacity: '',
    remaining: null,
  });
});
test('company sales can publish one scoped lot, review the price and decide once', async ({
  testApp,
  database,
}) => {
  const f = await executionFixture(testApp, database),
    subjectId = String(f.a.id),
    warehouseId = String(f.warehouse.id),
    skuId = String(f.m.sku.id),
    unitId = String(f.m.each.id);
  for (const id of [f.a.id, f.b.id])
    await database
      .repository('orgSubjects')
      .updateOne({ filter: { id }, values: { type: 'company' } });
  const url = '/sales/market',
    q = url + '?subjectId=' + subjectId;
  expect(
    (await testApp.fetch(new Request('http://localhost/main/api' + q))).status,
  ).toBe(401);
  expect((await f.reviewer.session.fetch(q)).status).toBe(403);
  const unit = await f.create('/organization/units', {
    code: 'SALE-U',
    name: 'Line',
    type: 'department',
    subjectId,
  });
  await database.repository('prdUnitMaterials').createOne({
    values: {
      id: randomUUID(),
      subjectId,
      unitId: unit.id,
      skuId,
      role: 'product',
      outputType: 'metal',
      defaultWarehouseId: warehouseId,
      status: 'active',
      createdBy: 'test',
      updatedBy: 'test',
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  });
  await database.repository('stockBalances').createOne({
    values: {
      id: randomUUID(),
      subjectId,
      warehouseId,
      baseUnitId: unitId,
      skuId,
      dimensionKey: [
        subjectId,
        'warehouse',
        warehouseId,
        skuId,
        'qualified',
      ].join(':'),
      quantity: '92',
      reservedQuantity: '12',
      quality: 'qualified',
      revision: 1,
      nonce: randomUUID(),
      updatedAt: new Date(),
    },
  });
  const post = (value: unknown) => ({
    method: 'POST',
    headers: {
      'Idempotency-Key': Date.now() + '.' + randomUUID(),
      'Content-Type': 'application/json',
      origin: 'http://localhost',
    },
    body: JSON.stringify(value),
  });
  const check = async <T = unknown>(res: Response): Promise<{ data: T }> => {
    expect(res.ok, await res.clone().text()).toBe(true);
    return (await res.json()) as { data: T };
  };
  const warehousePath = '/materials/warehouses/' + warehouseId;
  const edit = (fields: object) =>
    f.admin.fetch(warehousePath, {
      ...post({
        ...fields,
        version: f.warehouse.version,
        reason: 'Set loading location',
      }),
      method: 'PATCH',
    });
  expect((await edit({ addressStreet: 'Gate 1' })).ok).toBe(false);
  const location = {
    addressProvince: 'Province',
    addressCity: 'City',
    addressArea: 'District',
    addressStreet: 'Gate 1',
  };
  const updated = (await check<{ version: number }>(await edit(location))).data;
  expect(updated).toMatchObject(location);
  expect((await check(await f.admin.fetch(warehousePath))).data).toMatchObject(
    location,
  );
  const cap = post({
    subjectId,
    warehouseId,
    unitId,
    capacity: '100',
    warnPercent: 90,
    version: 0,
  });
  await check(await f.admin.fetch(url + '/capacity', cap));
  await check(await f.admin.fetch(url + '/capacity', cap));
  const board = async () =>
    (
      await check<{
        warehouses: { products: { kind: string; name: string }[] }[];
        lots: {
          issue: string;
          snapshot: { inviteOpen?: boolean };
          order: { id: string };
        }[];
      }>(await f.admin.fetch(q))
    ).data;
  expect((await board()).warehouses[0]).toMatchObject({
    used: '92',
    remaining: '8',
    warning: 'near',
    products: [{ available: '80' }],
  });
  const inventoryUrl = url + '/inventory';
  expect((await f.reviewer.session.fetch(inventoryUrl)).status).toBe(403);
  const whB = await f.create('/materials/warehouses', {
    name: 'Warehouse B',
    subjectId: f.b.id,
  });
  const unitB = await f.create('/organization/units', {
    code: 'SALE-B',
    name: 'Line B',
    type: 'department',
    subjectId: f.b.id,
  });
  await database.repository('prdUnitMaterials').createOne({
    values: {
      id: randomUUID(),
      subjectId: f.b.id,
      unitId: unitB.id,
      skuId,
      role: 'product',
      outputType: 'metal',
      defaultWarehouseId: whB.id,
      status: 'active',
      createdBy: 'test',
      updatedBy: 'test',
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  });
  const all = (
    await check<{ subjectId: string }[]>(await f.admin.fetch(inventoryUrl))
  ).data;
  expect(all).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: warehouseId,
        subjectId,
        company: f.a.name,
        used: '92',
        capacity: '100',
        remaining: '8',
        percent: 92,
        warning: 'near',
        products: [expect.objectContaining({ id: skuId, quantity: '92' })],
      }),
      expect.objectContaining({
        id: whB.id,
        subjectId: f.b.id,
        company: f.b.name,
        warning: 'unset',
        percent: null,
        products: [expect.objectContaining({ id: skuId, quantity: '0' })],
      }),
    ]),
  );
  const staff = await f.person('Project A sales');
  await f.grant(staff.user.id, 'sales.orders', ['read']);
  const scoped = (
    await check<{ subjectId: string }[]>(
      await staff.session.fetch(inventoryUrl),
    )
  ).data;
  expect(scoped.map((w) => w.subjectId)).toEqual([subjectId]);
  const hiddenQuantity = 'stock-' + randomUUID().slice(0, 8);
  await f.authz.permissionSets.create({ key: hiddenQuantity, grants: [] });
  await f.authz.permissionSets.assign({
    permissionSet: hiddenQuantity,
    subject: { type: 'user', id: staff.user.id },
  });
  await check(
    await f.admin.fetch('/field-policies', {
      ...post({
        permissionSetKey: hiddenQuantity,
        requestKey: randomUUID(),
        policies: [
          {
            resource: 'execution.document.line',
            field: 'quantity',
            access: 'hidden',
          },
        ],
      }),
      method: 'PUT',
    }),
  );
  expect((await staff.session.fetch(inventoryUrl)).status).toBe(403);
  const actor = String(
    (
      await database
        .repository('salesWarehouseLimits')
        .findOne({ filter: { warehouseId } })
    )?.updatedBy,
  );
  const product = (await board()).warehouses[0].products[0].name as string;
  const requestKey = randomUUID(),
    payload = {
      requestKey,
      subjectId,
      warehouseId,
      skuId,
      quantity: '70',
      method: '0',
      info: 'metal · 70 t',
      media: [] as { path: string; signature: string }[],
      attachments: [] as { path: string; signature: string }[],
      label: 'steel,STEEL',
      warehouseRevision: updated.version,
      openBidTime: beijingMinute(Date.now() + 1800000),
      companyAddrId: 15,
      roleId: 10,
      addressMasked: true,
      companyMasked: true,
      minNumber: 1,
      invoice: '2',
      tax: 0,
      deposit: '0',
      quoteScope: '1',
    };
  vi.stubEnv(
    'SALES_QUOTE_BINDINGS',
    JSON.stringify({
      [subjectId]: {
        companyCode: 'B',
        addressId: 2,
        operators: { [actor]: 8 },
      },
    }),
  );
  vi.stubEnv('SALES_QUOTE_URL', 'https://market.invalid');
  vi.stubEnv('SALES_QUOTE_TOKEN', 'test-only');
  const snap = {
    reference: 'erp-sale-' + requestKey,
    goodsId: '42',
    status: '0',
    method: '0',
    decision: 'OPEN',
    price: '1250.75',
    commentId: '14',
    deadline: Date.now() + 600000,
  };
  let acceptingBidders = true;
  let invitationState = 'ok';
  let publishes = 0,
    supported = false,
    decisions = 0;
  const native = globalThis.fetch;
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    if (!String(path).startsWith('https://market.invalid/'))
      return native(path, init);
    if (path.endsWith('a.jpg')) {
      expect(init.redirect).toBe('error');
      return new Response(new Uint8Array([255, 216, 255]), {
        headers: { 'content-type': 'image/jpeg' },
      });
    }
    if (path.endsWith('/capabilities'))
      return Response.json({
        code: 200,
        salesContract: 'erp-sale-v1',
        formContract: supported ? 'erp-publish-v2' : 'old',
      });
    if (path.endsWith('/upload')) {
      const body = init.body as FormData;
      expect(body.get('operatorId')).toBe('8');
      expect(body.get('roleId')).toBe('10');
      return Response.json({
        code: 200,
        fileName: '/profile/upload/2026/12/a.mov',
        outputFileName: '/profile/upload/2026/12/a.mp4',
      });
    }
    const input: unknown = JSON.parse(String(init.body));
    if (
      path.endsWith('/address') ||
      path.endsWith('/removeAddress') ||
      path.endsWith('/excludeLabel')
    ) {
      expect(input).toMatchObject({
        operatorId: 8,
        companyCode: 'B',
        roleId: 10,
      });
      return Response.json({ code: 200, data: { id: 16 } });
    }
    if (path.endsWith('/options')) {
      expect(input).toMatchObject({ operatorId: 8, companyCode: 'B' });
      return Response.json({
        code: 200,
        data: {
          roles: [{ id: 10, name: 'sales' }],
          roleId: 10,
          forceAddressMasked: true,
          forceCompanyMasked: false,
          forceEnterpriseQuoteOnly: true,
          addresses: [{ id: 15, name: 'new location' }],
          labels: ['metal', 'steel'],
          history: [
            {
              id: '42',
              info: 'metal',
              label: 'metal,steel',
              addressMasked: false,
              companyMasked: false,
              companyAddrId: 15,
              method: '1',
              invoice: '2',
              quoteScope: '0',
              img: '/profile/upload/2026/12/a.jpg',
              fileUrl: '/profile/upload/2026/12/test.pdf',
            },
          ],
        },
      });
    }
    if (path.endsWith('/publish')) {
      publishes++;
      expect(input).toMatchObject({
        onBehalfOfUserId: 8,
        tenderDirection: '0',
        clientRequestId: snap.reference,
        name: payload.info,
        info: payload.info,
        companyAddrId: 15,
        inquiryBusinessRoleId: 10,
        addressMasked: '1',
        companyMasked: '1',
        quoteScope: '1',
        range: '0',
        label: product + ',steel',
        openBidTime: payload.openBidTime.replace('T', ' ') + ':00',
        img: '/profile/upload/2026/12/a.mp4,/profile/upload/2026/12/a.jpg',
        fileUrl: '/profile/upload/2026/12/test.pdf',
      });
      return Response.json({ code: 200, data: 42 });
    }
    if (path.endsWith('/invitation')) {
      expect(input).toEqual({
        operatorId: 8,
        companyCode: 'B',
        reference: snap.reference,
        roleId: 10,
        goodsId: '42',
      });
      if (invitationState === 'closed') return Response.json({ code: 500 });
      return Response.json({
        code: 200,
        data: {
          reference: snap.reference,
          goodsId: invitationState === 'other' ? '43' : '42',
          method: '0',
          region: 'Province City',
          scope: '1',
          close: payload.openBidTime.replace('T', ' ') + ':00',
          code:
            invitationState === 'no-code' ? null : 'data:image/png;base64,QUJD',
          price: 'PRIVATE',
          street: 'Gate 4',
        },
      });
    }
    if (path.endsWith('/decision')) {
      decisions++;
      snap.status = '2';
      snap.decision = 'ACCEPTED';
    }
    return Response.json({
      code: 200,
      data: acceptingBidders
        ? {
            reference: snap.reference,
            goodsId: '42',
            status: '0',
            method: '0',
            inviteOpen: true,
          }
        : snap,
    });
  });
  try {
    for (const fields of [
      {
        action: 'address',
        province: 'P',
        city: 'C',
        area: 'A',
        street: 'Gate 1',
        latitude: 28,
        longitude: 112,
      },
      { action: 'excludeLabel', label: 'metal' },
      { action: 'removeAddress', addressId: 16 },
    ]) {
      const change = post({ subjectId, roleId: 10, ...fields });
      expect(
        (await f.reviewer.session.fetch(url + '/options', change)).status,
      ).toBe(403);
      const result = await check(await f.admin.fetch(url + '/options', change));
      expect(result.data).toMatchObject(
        fields.action === 'address' ? { id: 16 } : { ok: true },
      );
    }
    const optionsUrl =
      url + '/options?subjectId=' + subjectId + '&warehouseId=';
    expect((await f.admin.fetch(optionsUrl + randomUUID())).status).toBe(403);
    const options = (
      await check<{
        warehouseAddress: unknown;
        warehouseRevision: number;
        history: {
          media: typeof payload.media;
          attachments: typeof payload.attachments;
        }[];
      }>(await f.admin.fetch(optionsUrl + warehouseId))
    ).data;
    expect(options.warehouseAddress).toEqual({
      province: 'Province',
      city: 'City',
      area: 'District',
      street: 'Gate 1',
    });
    expect(options.warehouseRevision).toBe(updated.version);
    expect(options.history[0]).toMatchObject({
      companyAddrId: 15,
      addressMasked: true,
      quoteScope: '1',
    });
    const form = new FormData();
    form.set('file', new File(['video'], 'a.mov', { type: 'video/quicktime' }));
    const video = (
      await check<(typeof payload.media)[number]>(
        await f.admin.fetch(
          url + '/upload?subjectId=' + subjectId + '&roleId=10&kind=media',
          {
            method: 'POST',
            body: form,
            headers: { origin: 'http://localhost' },
          },
        ),
      )
    ).data;
    payload.media = [...options.history[0].media, video];
    payload.attachments = options.history[0].attachments;
    for (const change of [
      { openBidTime: beijingMinute(Date.now() + 5 * 60000) },
      { openBidTime: '2031-02-30T10:00' },
      { attachments: Array(10).fill(video) },
      { media: Array(10).fill(video) },
      { roleId: 12 },
      { label: 'a'.repeat(100) },
      { warehouseRevision: updated.version - 1 },
      { attachments: [video] },
      { media: [{ ...video, path: '/profile/upload/2026/12/altered.jpg' }] },
    ]) {
      expect(
        (await f.admin.fetch(url + '/publish', post({ ...payload, ...change })))
          .ok,
      ).toBe(false);
    }
    const publish = post(payload);
    await check(await f.admin.fetch(url + '/publish', publish));
    expect(publishes).toBe(0);
    expect((await board()).lots[0].issue).toBe('CHECK_VERSION');
    supported = true;
    await check(await f.admin.fetch(url + '/publish', publish));
    await check(await f.admin.fetch(url + '/publish', publish));
    expect(publishes).toBe(1);
    const scopedHistory = async (productId: string) =>
      (
        await check<{ history: { id: string }[] }>(
          await f.admin.fetch(optionsUrl + warehouseId + '&skuId=' + productId),
        )
      ).data.history;
    expect(await scopedHistory(skuId)).toMatchObject([{ id: '42' }]);
    expect(await scopedHistory(randomUUID())).toEqual([]);
    expect((await board()).lots[0].snapshot.inviteOpen).toBe(true);
    const invitation = () =>
      f.admin.fetch(url + '/invitation', post({ subjectId, id: requestKey }));
    expect(
      (
        await f.reviewer.session.fetch(
          url + '/invitation',
          post({ subjectId, id: requestKey }),
        )
      ).status,
    ).toBe(403);
    const share = (await check(await invitation())).data;
    expect(share).toMatchObject({
      goodsId: '42',
      quantity: '70',
      product,
      region: 'Province City',
      scope: '1',
      code: 'data:image/png;base64,QUJD',
      photo: 'data:image/jpeg;base64,/9j/',
    });
    expect(share).not.toHaveProperty('price');
    expect(share).not.toHaveProperty('street');
    expect(share).not.toHaveProperty('actorId');
    invitationState = 'no-code';
    expect((await check(await invitation())).data).toMatchObject({
      code: null,
      photo: null,
      goodsId: '42',
    });
    for (const state of ['closed', 'other']) {
      invitationState = state;
      expect((await invitation()).ok).toBe(false);
    }
    invitationState = 'ok';
    acceptingBidders = false;
    await check(await f.admin.fetch(url + '/sync', post({ subjectId })));
    expect((await invitation()).ok).toBe(false);
    expect((await board()).lots[0].snapshot).toMatchObject(snap);
    expect((await board()).warehouses[0].products[0]).toMatchObject({
      offered: '70',
      publishable: '10',
    });
    expect(
      (
        await f.admin.fetch(
          url + '/publish',
          post({ ...payload, requestKey: randomUUID() }),
        )
      ).ok,
    ).toBe(false);
    const action = {
      subjectId,
      id: requestKey,
      price: snap.price,
      commentId: snap.commentId,
      deadline: snap.deadline,
      accept: true,
    };
    expect(
      (await f.admin.fetch(url + '/decision', post({ ...action, price: '1' })))
        .ok,
    ).toBe(false);
    expect(
      (
        await f.admin.fetch(
          url + '/decision',
          post({ ...action, subjectId: f.b.id }),
        )
      ).ok,
    ).toBe(false);
    await check(await f.admin.fetch(url + '/decision', post(action)));
    expect((await f.admin.fetch(url + '/decision', post(action))).ok).toBe(
      false,
    );
    expect(decisions).toBe(1);
    expect((await board()).lots[0]).toMatchObject({
      state: 'closed',
      snapshot: { price: '1250.75', status: '2' },
    });
    await database.repository('prdUnitMaterials').updateOne({
      filter: { subjectId, skuId },
      values: { outputType: 'sand' },
    });
    expect((await board()).warehouses[0].products[0].kind).toBe('sand');
    expect(
      (
        await f.admin.fetch(
          url + '/publish',
          post({ ...payload, requestKey: randomUUID() }),
        )
      ).ok,
    ).toBe(false);
    expect(publishes).toBe(1);
    const customer = await f.create('/sales/customers', {
      subjectId,
      code: 'SANDBUYER',
      name: 'Sand buyer',
      notes: '',
      requestKey: randomUUID(),
    });
    const pricePath = '/sales/price-lists',
      customerId = String(customer.partnerId);
    const {
      demandMode: _mode,
      temporaryReason: _reason,
      ...fields
    } = f.orderContent('70');
    const sale = (price = '1250.75', quantity = '70') =>
      post({
        requestKey: randomUUID(),
        content: {
          ...fields,
          partnerId: customerId,
          sourceRef: snap.reference,
          lines: [{ ...f.line(quantity), unitPrice: price }],
        },
      });
    expect((await f.admin.fetch('/sales/orders', sale('1'))).ok).toBe(false);
    expect(
      (await f.admin.fetch('/sales/orders', sale('1250.75', '69'))).ok,
    ).toBe(false);
    const order = await check<{ id: string }>(
      await f.admin.fetch('/sales/orders', sale()),
    );
    expect((await board()).lots[0].order.id).toEqual(order.data.id);
    expect((await f.admin.fetch('/sales/orders', sale())).ok).toBe(false);
    const created = await check<{ id: string; version: number }>(
      await f.admin.fetch(
        pricePath,
        post({
          customerId,
          subjectId,
          skuId,
          unitPrice: '35',
          currency: 'CNY',
          effectiveFrom: '2026-01-01',
          requestKey: randomUUID(),
        }),
      ),
    );
    await check(
      await f.admin.fetch(pricePath + '/' + created.data.id, {
        ...post({
          requestKey: randomUUID(),
          version: created.data.version,
          unitPrice: '32.5',
        }),
        method: 'PATCH',
      }),
    );
    const filter = '?subjectId=' + subjectId + '&skuId=';
    const current = await check<{ unitPrice: string }>(
      await f.admin.fetch(
        pricePath +
          '/resolve' +
          filter +
          skuId +
          '&customerId=' +
          customerId +
          '&date=2026-12-24',
      ),
    );
    expect(current.data.unitPrice).toBe('32.5');
    expect(
      (await check(await f.admin.fetch(pricePath + filter + randomUUID())))
        .data,
    ).toEqual([]);
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
