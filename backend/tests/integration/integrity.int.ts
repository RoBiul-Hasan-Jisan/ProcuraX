import { startDb, stopDb, fixtures, as, ok, awardedRfq, draftRequisition, issuedPo, approve, app, type Fx } from './harness';
import request from 'supertest';
import { PurchaseOrder } from '../../src/models/PurchaseOrder';
import { PurchaseRequisition } from '../../src/models/PurchaseRequisition';
import { ApprovalRequest } from '../../src/models/ApprovalRequest';
import { ApprovalHistory } from '../../src/models/ApprovalHistory';
import { RFQ } from '../../src/models/RFQ';
import { SupplierQuotation } from '../../src/models/SupplierQuotation';
import { StockReservation } from '../../src/models/StockReservation';
import { StockLevel } from '../../src/models/StockLevel';
import { StockMovement } from '../../src/models/StockMovement';
import { AuditLog } from '../../src/models/AuditLog';
import { GoodsReceipt } from '../../src/models/GoodsReceipt';

let fx: Fx;
let indexFailures: string[];
beforeAll(async () => { indexFailures = await startDb('integrity'); fx = await fixtures(); });
afterAll(stopDb);
afterEach(() => jest.restoreAllMocks());

const statuses = (rs: request.Response[]) => rs.map((r) => r.status).sort();
const boom = (model: any, method: string) => jest.spyOn(model, method).mockImplementationOnce(() => { throw new Error('injected failure'); });
const mat = () => String(fx.material._id);

test('every declared index can be built on a real server', () => {
  expect(indexFailures).toEqual([]);
});

test('one RFQ can never have two live purchase orders, even under concurrent requests', async () => {
  const { rfq, quote } = await awardedRfq(fx);
  ok(await as('procurement_manager').post(`/quotation-comparisons/${rfq.id}/award`).send({ quotationId: quote.id }));
  const rs = await Promise.all([1, 2, 3, 4].map(() => as('procurement_manager').post('/purchase-orders').send({ rfqId: rfq.id })));
  expect(statuses(rs)).toEqual([201, 409, 409, 409]);
  expect(await PurchaseOrder.countDocuments({ rfq: rfq.id })).toBe(1);
});

test('concurrent reservations cannot reserve the same stock twice', async () => {
  ok(await as('inventory_officer').post('/stock/adjustments').send({ materialId: mat(), warehouseId: String(fx.wh1._id), direction: 'increase', quantity: '100', reason: 'opening stock' }));
  const rs = await Promise.all(Array.from({ length: 8 }, () => as('inventory_officer').post('/reservations').send({ materialId: mat(), quantity: '100', reason: 'race' })));
  expect(statuses(rs)).toEqual([201, 409, 409, 409, 409, 409, 409, 409]);
  expect(await StockReservation.countDocuments({ status: 'active' })).toBe(1);
});

test('concurrent issues never drive stock negative and the ledger matches', async () => {
  const rs = await Promise.all(Array.from({ length: 6 }, () => as('inventory_officer').post('/stock/issues').send({ materialId: mat(), warehouseId: String(fx.wh1._id), quantity: '40', reason: 'race' })));
  expect(statuses(rs)).toEqual([201, 201, 409, 409, 409, 409]);
  const level = await StockLevel.findOne({ material: fx.material._id, warehouse: fx.wh1._id }).lean();
  expect(Number(String(level!.quantity))).toBe(20);
  const moves = await StockMovement.find({ material: fx.material._id, warehouse: fx.wh1._id }).lean();
  expect(moves.reduce((a, m) => a + Number(String(m.delta)), 0)).toBe(20);
});

test('concurrent first receipts of a material into an empty warehouse all succeed', async () => {
  const rs = await Promise.all(Array.from({ length: 6 }, () => as('inventory_officer').post('/stock/adjustments').send({ materialId: mat(), warehouseId: String(fx.wh2._id), direction: 'increase', quantity: '0.1', reason: 'first stock' })));
  expect(statuses(rs)).toEqual([201, 201, 201, 201, 201, 201]);
  const level = await StockLevel.findOne({ material: fx.material._id, warehouse: fx.wh2._id }).lean();
  expect(String(level!.quantity)).toBe('0.6'); // exact decimal, not 0.6000000000000001
});

test('concurrent goods receipts cannot over-receive a purchase order', async () => {
  const { po } = await issuedPo(fx);
  const body = { purchaseOrderId: po.id, warehouseId: String(fx.wh1._id), lines: [{ materialId: mat(), acceptedQty: '10' }] };
  const rs = await Promise.all([1, 2, 3].map(() => as('inventory_officer').post('/goods-receipts').send(body)));
  expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
  expect(rs.some((r) => r.status >= 500)).toBe(false);
  expect(await GoodsReceipt.countDocuments({ purchaseOrder: po.id })).toBe(1);
});

describe('a failure part way through a workflow step leaves nothing half done', () => {
  test('submit', async () => {
    const pr = await draftRequisition(fx);
    boom(ApprovalHistory, 'create');
    expect((await as('inventory_officer').post(`/requisitions/${pr.id}/submit`)).status).toBe(500);
    expect((await PurchaseRequisition.findById(pr.id))!.status).toBe('Draft');
    expect(await ApprovalRequest.countDocuments({ requisition: pr.id })).toBe(0);
    ok(await as('inventory_officer').post(`/requisitions/${pr.id}/submit`));
  });
  test('approval decision', async () => {
    const pr = await draftRequisition(fx);
    ok(await as('inventory_officer').post(`/requisitions/${pr.id}/submit`));
    boom(PurchaseRequisition, 'updateOne');
    expect((await approve(pr.id, 'department_manager')).status).toBe(500);
    expect((await ApprovalRequest.findOne({ requisition: pr.id }))!.currentStep).toBe(1);
    ok(await approve(pr.id, 'department_manager'));
  });
  test('cancel requisition', async () => {
    const pr = await draftRequisition(fx);
    ok(await as('inventory_officer').post(`/requisitions/${pr.id}/submit`));
    boom(ApprovalHistory, 'create');
    expect((await as('inventory_officer').post(`/requisitions/${pr.id}/cancel`).send({ reason: 'not needed' })).status).toBe(500);
    expect((await PurchaseRequisition.findById(pr.id))!.status).toBe('Submitted');
    expect((await ApprovalRequest.findOne({ requisition: pr.id }))!.status).toBe('pending');
  });
  test('award', async () => {
    const { rfq, quote } = await awardedRfq(fx);
    boom(SupplierQuotation, 'updateMany');
    expect((await as('procurement_manager').post(`/quotation-comparisons/${rfq.id}/award`).send({ quotationId: quote.id })).status).toBe(500);
    expect((await RFQ.findById(rfq.id))!.status).toBe('closed');
    expect((await SupplierQuotation.findById(quote.id))!.status).toBe('submitted');
  });
  test('cancel RFQ', async () => {
    const { rfq, pr } = await awardedRfq(fx);
    boom(ApprovalHistory, 'create');
    expect((await as('procurement_manager').post(`/rfqs/${rfq.id}/cancel`).send({ reason: 'changed plan' })).status).toBe(500);
    expect((await RFQ.findById(rfq.id))!.status).toBe('closed');
    expect((await PurchaseRequisition.findById(pr.id))!.status).toBe('RFQ Created');
  });
  test('the audit entry commits together with the business change', async () => {
    const pr = await draftRequisition(fx);
    boom(AuditLog, 'create');
    expect((await as('inventory_officer').post(`/requisitions/${pr.id}/submit`)).status).toBe(500);
    expect((await PurchaseRequisition.findById(pr.id))!.status).toBe('Draft');
  });
});

test('malformed JSON is a 400, not a server error', async () => {
  const res = await request(app).post('/api/v1/requisitions').set('Content-Type', 'application/json').send('{"a":');
  expect(res.status).toBe(400);
});

test('simultaneous first sign-ins create one profile without errors', async () => {
  const rs = await Promise.all([1, 2, 3, 4].map(() => as('newcomer').post('/auth/session')));
  expect(rs.map((r) => r.status).filter((s) => s >= 400)).toEqual([]);
});
