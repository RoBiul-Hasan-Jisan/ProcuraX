import { startDb, stopDb, fixtures, as, ok, issuedPo, type Fx } from './harness';

let fx: Fx, po: any, grId: string;
beforeAll(async () => {
  await startDb('isolation'); fx = await fixtures();
  po = (await issuedPo(fx)).po;
  grId = ok(await as('inventory_officer').post('/goods-receipts').send({ purchaseOrderId: po.id, warehouseId: String(fx.wh1._id), lines: [{ materialId: String(fx.material._id), acceptedQty: '4' }] })).id;
});
afterAll(stopDb);

test('the owning department manager can see its order and receipt', async () => {
  expect(ok(await as('department_manager').get('/purchase-orders'))).toHaveLength(1);
  expect(ok(await as('department_manager').get('/goods-receipts'))).toHaveLength(1);
  expect((await as('department_manager').get(`/purchase-orders/${po.id}`)).status).toBe(200);
  expect((await as('department_manager').get(`/documents?entityType=purchase_order&entityId=${po.id}`)).status).toBe(200);
});
test('another department manager sees none of it', async () => {
  expect(ok(await as('deptB').get('/purchase-orders'))).toHaveLength(0);
  expect((await as('deptB').get(`/purchase-orders/${po.id}`)).status).toBe(404);
  expect(ok(await as('deptB').get('/goods-receipts'))).toHaveLength(0);
  expect(ok(await as('deptB').get(`/goods-receipts?purchaseOrder=${po.id}`))).toHaveLength(0);
  expect((await as('deptB').get(`/goods-receipts/${grId}`)).status).toBe(404);
  for (const [type, id] of [['purchase_order', po.id], ['goods_receipt', grId]]) {
    expect((await as('deptB').get(`/documents?entityType=${type}&entityId=${id}`)).status).toBe(404);
  }
});
test('the delayed-delivery report and its export are limited to the manager\'s department', async () => {
  const { PurchaseOrder } = require('../../src/models/PurchaseOrder');
  await PurchaseOrder.updateOne({ _id: po.id }, { expectedDeliveryDate: new Date(Date.now() - 5 * 86_400_000) });
  expect(ok(await as('department_manager').get('/reports/delayed-deliveries')).rows).toHaveLength(1);
  expect(ok(await as('deptB').get('/reports/delayed-deliveries')).rows).toHaveLength(0);
  const csv = await as('deptB').get('/reports/delayed-deliveries/export?format=csv');
  expect(csv.status).toBe(200);
  expect(csv.text).not.toContain(po.number);
});
test('a supplier cannot reach another supplier\'s order', async () => {
  expect(ok(await as('supplier2').get('/purchase-orders'))).toHaveLength(0);
  expect((await as('supplier2').get(`/purchase-orders/${po.id}`)).status).toBe(404);
  expect((await as('supplier2').get(`/documents?entityType=purchase_order&entityId=${po.id}`)).status).toBe(404);
});
