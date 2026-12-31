import { startDb, stopDb, fixtures, as, ok, awardedRfq, draftRequisition, issuedPo, type Fx } from './harness';
import router from '../../src/routes';

/** Drives a successful request through every route on real data, and fails if any route was never exercised. */
let fx: Fx;
const hit = new Set<string>();
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();

function patterns(r: any): { method: string; path: string }[] {
  return r.stack.flatMap((l: any) => (l.route ? Object.keys(l.route.methods).map((method) => ({ method, path: l.route.path })) : l.handle.stack ? patterns(l.handle) : []));
}
const all = patterns(router);

/** as(uid) that records which route answered successfully. */
const u = (uid: string) => {
  const c = as(uid);
  const wrap = (method: 'get' | 'post' | 'put' | 'patch' | 'delete') => (url: string) => {
    const t = c[method](url);
    t.on('response', (res) => {
      if (res.status >= 300) return;
      const p = url.split('?')[0]!;
      const match = all.filter((r) => r.method === method && new RegExp(`^${r.path.replace(/:[^/]+/g, '[^/]+')}$`).test(p))
        .sort((a, b) => a.path.split(':').length - b.path.split(':').length)[0];
      if (match) hit.add(`${method} ${match.path}`);
    });
    return t;
  };
  return { get: wrap('get'), post: wrap('post'), put: wrap('put'), patch: wrap('patch'), delete: wrap('delete') };
};

beforeAll(async () => { await startDb('workflows'); fx = await fixtures(); });
afterAll(stopDb);
const mat = () => String(fx.material._id);
const wh = () => String(fx.wh1._id);

test('administration', async () => {
  ok(await u('newbie').post('/auth/session'));
  ok(await u('system_admin').get('/auth/me'));
  ok(await u('system_admin').get('/dashboard/overview'));
  const users = ok(await u('system_admin').get('/users?limit=100'));
  const newbie = users.find((x: any) => x.email === 'newbie@example.com');
  ok(await u('system_admin').patch(`/users/${newbie.id}`).send({ role: 'management', status: 'active' }));
  ok(await u('system_admin').get('/roles'));
  const d = ok(await u('system_admin').post('/departments').send({ code: 'NEW', name: 'New dept' }));
  ok(await u('system_admin').patch(`/departments/${d._id}`).send({ active: false }));
  ok(await u('system_admin').get('/departments'));
});

test('catalogue and suppliers', async () => {
  ok(await u('inventory_officer').get('/material-categories'));
  const m = ok(await u('inventory_officer').post('/materials').send({ sku: 'MAT-2', name: 'Coil', category: String(fx.category._id), unit: 'MT' }));
  ok(await u('inventory_officer').patch(`/materials/${m.id}`).send({ reorderPoint: 5 }));
  ok(await u('inventory_officer').get('/materials'));
  ok(await u('inventory_officer').get(`/materials/${m.id}`));
  const s = ok(await u('procurement_manager').post('/suppliers').send({ companyName: 'New Co', contactPerson: 'Person', email: 'n@example.com', bankInfo: { accountNumber: '123456789' } }));
  ok(await u('procurement_manager').patch(`/suppliers/${s.id}`).send({ phone: '123' }));
  ok(await u('procurement_manager').get('/suppliers'));
  ok(await u('procurement_manager').get(`/suppliers/${s.id}`));
  ok(await u('supplier').get('/suppliers/me'));
  ok(await u('supplier').patch('/suppliers/me').send({ phone: '999' }));
  ok(await u('procurement_manager').get('/supplier-scoring'));
  const audits = ok(await u('system_admin').get('/audit-logs?action=supplier.created'));
  expect(JSON.stringify(audits)).not.toContain('123456789'); // bank details never reach the audit log
});

test('requisition, RFQ, quotation and award', async () => {
  const pr = await draftRequisition(fx);
  ok(await u('inventory_officer').patch(`/requisitions/${pr.id}`).send({ items: [{ materialId: mat(), quantity: '2', estimatedUnitPrice: '5' }], requiredDate: day(20), reason: 'edited reason' }));
  ok(await u('inventory_officer').post(`/requisitions/${pr.id}/submit`));
  ok(await u('department_manager').get('/approvals'));
  ok(await u('department_manager').post(`/approvals/${pr.id}/decision`).send({ action: 'approve' }));
  ok(await u('procurement_manager').post(`/approvals/${pr.id}/decision`).send({ action: 'approve' }));
  ok(await u('inventory_officer').get('/requisitions'));
  ok(await u('inventory_officer').get(`/requisitions/${pr.id}`));
  const created = ok(await u('inventory_officer').post('/requisitions').send({ items: [{ materialId: mat(), quantity: '1', estimatedUnitPrice: '1' }], requiredDate: day(20), reason: 'to be cancelled' }));
  ok(await u('inventory_officer').post(`/requisitions/${created.id}/cancel`).send({ reason: 'not needed' }));

  const rfq = ok(await u('procurement_manager').post('/rfqs').send({ requisitionId: pr.id, deliveryLocation: 'Plant', deadline: day(5), invitedSupplierIds: [String(fx.sup1._id), String(fx.sup2._id)] }));
  ok(await u('supplier').get('/rfqs'));
  ok(await u('supplier').get(`/rfqs/${rfq.id}`));
  const body = { lines: [{ materialId: mat(), unitPrice: '10.10' }], transportCost: '0.20', taxRatePercent: '7.5', deliveryDays: 3, paymentTerms: 'Net 30', validUntil: day(10) };
  const q = ok(await u('supplier').put(`/rfqs/${rfq.id}/quotation`).send(body));
  expect(q.totalLandedCost).toBe('21.92'); // 20.20 + 0.20 + 1.52 tax
  ok(await u('supplier2').put(`/rfqs/${rfq.id}/quotation`).send(body));
  ok(await u('supplier2').delete(`/rfqs/${rfq.id}/quotation`));
  ok(await u('supplier').get(`/rfqs/${rfq.id}/quotation`));
  expect((await u('procurement_manager').get(`/quotation-comparisons/${rfq.id}`)).status).toBe(409); // still sealed
  ok(await u('procurement_manager').post(`/rfqs/${rfq.id}/close`));
  ok(await u('procurement_manager').get(`/quotation-comparisons/${rfq.id}`));
  ok(await u('procurement_manager').post(`/quotation-comparisons/${rfq.id}/award`).send({ quotationId: q.id }));
  const other = await awardedRfq(fx);
  ok(await u('procurement_manager').post(`/rfqs/${other.rfq.id}/cancel`).send({ reason: 'plan changed' }));
  ok(await u('procurement_manager').get('/settings/scoring'));
  ok(await u('procurement_manager').put('/settings/scoring').send({ price: 40, delivery: 20, quality: 20, leadTime: 10, payment: 10 }));
  ok(await u('system_admin').get('/settings/approval'));
  ok(await u('system_admin').put('/settings/approval').send({ financeThreshold: '1000000', currency: 'BDT' }));

  const po = ok(await u('procurement_manager').post('/purchase-orders').send({ rfqId: rfq.id }));
  ok(await u('procurement_manager').post(`/purchase-orders/${po.id}/issue`));
  ok(await u('procurement_manager').get('/purchase-orders'));
  ok(await u('supplier').get(`/purchase-orders/${po.id}`));
  const gr = ok(await u('inventory_officer').post('/goods-receipts').send({ purchaseOrderId: po.id, warehouseId: wh(), lines: [{ materialId: mat(), acceptedQty: '1' }] }));
  ok(await u('inventory_officer').get('/goods-receipts'));
  ok(await u('inventory_officer').get(`/goods-receipts/${gr.id}`));
  const inv = ok(await u('finance_officer').post('/invoices').send({ purchaseOrderId: po.id, invoiceNumber: 'S-1', invoiceDate: day(0), lines: [{ materialId: mat(), quantity: '1', unitPrice: '10.10' }], transportCost: '0.20', taxRatePercent: '7.5' }));
  ok(await u('finance_officer').get('/invoices'));
  ok(await u('finance_officer').get(`/invoices/${inv.id}`));
  expect(ok(await u('finance_officer').post(`/invoices/${inv.id}/decision`).send({ action: 'verify' })).status).toBe('verified');
  const truck = { purchaseOrderId: po.id, materialId: mat(), vehicleNo: 'CTG-11', supplierWeight: '0.5', grossWeight: '10.5', tareWeight: '10', moisturePct: '2', dirtPct: '3' };
  const wb = ok(await u('inventory_officer').post('/weighbridge').send(truck));
  expect([Number(wb.netWeight), Number(wb.deductionWeight), Number(wb.acceptedWeight), wb.mismatch]).toEqual([0.5, 0.025, 0.475, false]);
  const tooMuch = ok(await u('inventory_officer').post('/weighbridge').send({ ...truck, supplierWeight: '50', grossWeight: '60' }));
  expect((await u('inventory_officer').post(`/weighbridge/${tooMuch.id}/receive`).send({ warehouseId: wh() })).status).toBe(400); // more than the order has left
  const twice = await Promise.all([1, 2].map(() => u('inventory_officer').post(`/weighbridge/${wb.id}/receive`).send({ warehouseId: wh() })));
  expect(twice.map((x) => x.status).sort()).toEqual([200, 409]);
  ok(await u('inventory_officer').get('/weighbridge'));
  expect(ok(await u('deptB').get('/weighbridge'))).toHaveLength(0);
  ok(await u('procurement_manager').post(`/purchase-orders/${po.id}/close`).send({ reason: 'no more deliveries' }));

  const third = await awardedRfq(fx);
  ok(await u('procurement_manager').post(`/quotation-comparisons/${third.rfq.id}/award`).send({ quotationId: third.quote.id }));
  const po3 = ok(await u('procurement_manager').post('/purchase-orders').send({ rfqId: third.rfq.id }));
  ok(await u('procurement_manager').post(`/purchase-orders/${po3.id}/cancel`).send({ reason: 'mistake' }));
  ok(await u('procurement_manager').post('/purchase-orders').send({ rfqId: third.rfq.id })); // a cancelled PO does not block a replacement
});

test('documents', async () => {
  const { po } = await issuedPo(fx);
  const doc = ok(await u('procurement_manager').post('/documents').field('entityType', 'purchase_order').field('entityId', po.id).attach('file', Buffer.from('%PDF-1.4 test'), 'a.pdf'));
  ok(await u('supplier').get(`/documents?entityType=purchase_order&entityId=${po.id}`));
  ok(await u('supplier').get(`/documents/${doc.id}/download`));
  expect((await u('supplier2').get(`/documents/${doc.id}/download`)).status).toBe(404);
  const bad = await u('procurement_manager').post('/documents').field('entityType', 'purchase_order').field('entityId', po.id).attach('file', Buffer.from('MZ\0\0\0binary'), 'a.pdf');
  expect(bad.status).toBe(400);
  ok(await u('procurement_manager').delete(`/documents/${doc.id}`));
});

test('stock and planning', async () => {
  ok(await u('system_admin').get('/warehouses'));
  const w = ok(await u('inventory_officer').post('/warehouses').send({ code: 'W9', name: 'Nine' }));
  ok(await u('inventory_officer').patch(`/warehouses/${w.id}`).send({ location: 'North' }));
  ok(await u('inventory_officer').post('/stock/adjustments').send({ materialId: mat(), warehouseId: wh(), direction: 'increase', quantity: '500', reason: 'opening stock' }));
  ok(await u('inventory_officer').post('/stock/issues').send({ materialId: mat(), warehouseId: wh(), quantity: '1', reason: 'production' }));
  ok(await u('inventory_officer').post('/stock/transfers').send({ materialId: mat(), fromWarehouseId: wh(), toWarehouseId: w.id, quantity: '2', reason: 'move' }));
  for (const p of ['/stock', '/stock/alerts', '/stock-movements']) ok(await u('inventory_officer').get(p));
  const prod = ok(await u('inventory_officer').post('/finished-products').send({ code: 'FP1', name: 'Rod' }));
  ok(await u('inventory_officer').patch(`/finished-products/${prod.id}`).send({ description: 'x' }));
  ok(await u('inventory_officer').get('/finished-products'));
  const bomBody = { productId: prod.id, effectiveFrom: day(-1), items: [{ materialId: mat(), quantity: '1.05', wastagePercent: '2' }] };
  const bom = ok(await u('inventory_officer').post('/boms').send(bomBody));
  ok(await u('inventory_officer').put(`/boms/${bom.id}`).send(bomBody));
  ok(await u('inventory_officer').post(`/boms/${bom.id}/activate`));
  const v2 = ok(await u('inventory_officer').post(`/boms/${bom.id}/new-version`));
  ok(await u('inventory_officer').post(`/boms/${v2.id}/activate`));
  ok(await u('inventory_officer').post(`/boms/${v2.id}/obsolete`));
  ok(await u('inventory_officer').get('/boms'));
  ok(await u('inventory_officer').get(`/boms/${bom.id}`));
  const planBody = { productId: prod.id, quantity: '1000', startDate: day(3), endDate: day(10) };
  const plan = ok(await u('inventory_officer').post('/production-plans').send(planBody));
  ok(await u('inventory_officer').put(`/production-plans/${plan.id}`).send(planBody));
  ok(await u('inventory_officer').post(`/production-plans/${plan.id}/status`).send({ status: 'confirmed' }));
  ok(await u('inventory_officer').get('/production-plans'));
  ok(await u('inventory_officer').get(`/production-plans/${plan.id}`));
  const res = ok(await u('inventory_officer').post('/reservations').send({ materialId: mat(), quantity: '1', reason: 'plan' }));
  ok(await u('inventory_officer').get('/reservations'));
  ok(await u('inventory_officer').post(`/reservations/${res.id}/release`));
  const run = ok(await u('procurement_manager').post('/mrp/run').send({ planIds: [plan.id], horizonDays: 30 }));
  ok(await u('procurement_manager').get('/mrp/runs'));
  ok(await u('procurement_manager').get(`/mrp/runs/${run.id}`));
  ok(await u('procurement_manager').get('/mrp/reorder-recommendations'));
  const settings = ok(await u('procurement_manager').get('/settings/mrp'));
  ok(await u('procurement_manager').put('/settings/mrp').send(settings));
});

test('intelligence, notifications, audit and reports', async () => {
  ok(await u('procurement_manager').post('/forecasting/demand').send({ materialId: mat() }));
  ok(await u('procurement_manager').post('/forecasting/prices').send({ materialId: mat() }));
  ok(await u('procurement_manager').get('/forecasting'));
  ok(await u('procurement_manager').get(`/forecasting/material/${mat()}`));
  const { po } = await issuedPo(fx);
  const { PurchaseOrder } = require('../../src/models/PurchaseOrder');
  await PurchaseOrder.updateOne({ _id: po.id }, { expectedDeliveryDate: new Date(Date.now() - 30 * 86_400_000) });
  ok(await u('procurement_manager').post('/risk-alerts/scan'));
  const alerts = ok(await u('procurement_manager').get('/risk-alerts'));
  expect(alerts.length).toBeGreaterThan(0);
  const a = String(alerts[0]._id ?? alerts[0].id);
  ok(await u('procurement_manager').get(`/risk-alerts/${a}`));
  ok(await u('procurement_manager').post(`/risk-alerts/${a}/review`).send({ status: 'acknowledged' }));
  const suggestions = ok(await u('procurement_manager').get('/assistant/suggestions'));
  for (const question of suggestions) ok(await u('procurement_manager').post('/assistant/query').send({ question: typeof question === 'string' ? question : question.question }));
  ok(await u('procurement_manager').get('/assistant/history'));
  const notes = ok(await u('procurement_manager').get('/notifications'));
  ok(await u('procurement_manager').get('/notifications/unread-count'));
  ok(await u('procurement_manager').post(`/notifications/${notes[0]._id ?? notes[0].id}/read`));
  ok(await u('procurement_manager').post('/notifications/read-all'));
  ok(await u('system_admin').get('/audit-logs/actions'));
  const logs = ok(await u('system_admin').get('/audit-logs'));
  ok(await u('system_admin').get(`/audit-logs/${logs[0]._id}`));
  const reports = ok(await u('system_admin').get('/reports'));
  ok(await u('system_admin').get('/reports/filter-options'));
  for (const r of reports) {
    ok(await u('system_admin').get(`/reports/${r.key}`));
    for (const format of ['csv', 'xlsx', 'pdf']) {
      const res = await u('system_admin').get(`/reports/${r.key}/export?format=${format}`);
      expect({ key: r.key, format, status: res.status }).toEqual({ key: r.key, format, status: 200 });
    }
  }
});

test('every route was exercised successfully', () => {
  expect(all.map((r) => `${r.method} ${r.path}`).filter((k) => !hit.has(k))).toEqual([]);
});
