import mongoose from 'mongoose';
import request from 'supertest';
import { readdirSync } from 'node:fs';
import path from 'node:path';

jest.mock('../../src/config/firebase', () => ({
  verifyIdToken: async (t: string) => {
    if (!t.startsWith('uid:')) throw new Error('bad token');
    const uid = t.slice(4);
    return { uid, email: `${uid}@example.com`, emailVerified: true };
  },
}));

import { createApp } from '../../src/app';
import { ensureDefaultRoles } from '../../src/models/Role';
import { User } from '../../src/models/User';
import { Department } from '../../src/models/Department';
import { Supplier } from '../../src/models/Supplier';
import { MaterialCategory } from '../../src/models/MaterialCategory';
import { Material } from '../../src/models/Material';
import { Warehouse } from '../../src/models/Warehouse';
import { ROLES } from '../../src/utils/permissions';

export const app = createApp();
export const MISSING = 'a'.repeat(24);

/** A throwaway database per test file; it is dropped before and after. Never point this at real data. */
export async function startDb(name: string) {
  const host = process.env.MONGODB_TEST_URI ?? 'mongodb://127.0.0.1:27017/?replicaSet=rs0';
  mongoose.set('autoIndex', false);
  mongoose.set('autoCreate', false);
  await mongoose.connect(host, { dbName: `procurax_test_${name}_${Date.now()}` });
  await mongoose.connection.db!.dropDatabase();
  const dir = path.resolve(__dirname, '../../src/models');
  for (const f of readdirSync(dir)) require(path.join(dir, f));
  const failed: string[] = [];
  for (const n of mongoose.modelNames()) {
    await mongoose.model(n).createCollection();
    await mongoose.model(n).createIndexes().catch((e) => failed.push(`${n}: ${e.message}`));
  }
  return failed;
}
export async function stopDb() {
  await mongoose.connection.db!.dropDatabase();
  await mongoose.disconnect();
}

export const as = (uid: string) => {
  const call = (m: 'get' | 'post' | 'put' | 'patch' | 'delete') => (url: string) =>
    request(app)[m](`/api/v1${url}`).set('Authorization', `Bearer uid:${uid}`);
  return { get: call('get'), post: call('post'), put: call('put'), patch: call('patch'), delete: call('delete') };
};

export async function fixtures() {
  await ensureDefaultRoles();
  const [deptA, deptB] = await (Department as any).create([{ code: 'AAA', name: 'Dept A' }, { code: 'BBB', name: 'Dept B' }]);
  const [sup1, sup2] = await (Supplier as any).create(['1', '2'].map((n) => ({
    supplierCode: `SUP-000${n}`, companyName: `Supplier ${n}`, contactPerson: 'Contact', email: `s${n}@example.com`, status: 'active', verificationStatus: 'verified',
  })));
  const mk = (uid: string, role: string | null, extra: Record<string, unknown> = {}) =>
    (User as any).create({ firebaseUid: uid, email: `${uid}@example.com`, displayName: uid, role, status: 'active', ...extra });
  const users: Record<string, any> = {};
  for (const role of ROLES) {
    users[role] = await mk(role, role, { department: role === 'supplier' ? null : deptA!._id, supplier: role === 'supplier' ? sup1!._id : null });
  }
  users.deptB = await mk('deptB', 'department_manager', { department: deptB!._id });
  users.supplier2 = await mk('supplier2', 'supplier', { supplier: sup2!._id });
  users.pending = await mk('pending', null, { status: 'pending' });
  users.suspended = await mk('suspended', 'system_admin', { status: 'suspended' });
  const category = await MaterialCategory.create({ name: 'Steel', code: 'STL' });
  const material = await Material.create({ sku: 'MAT-1', name: 'Billet', category: category._id, unit: 'MT' });
  const [wh1, wh2] = await (Warehouse as any).create([{ code: 'W1', name: 'One' }, { code: 'W2', name: 'Two' }]);
  return { deptA: deptA!, deptB: deptB!, sup1: sup1!, sup2: sup2!, category, material, wh1: wh1!, wh2: wh2!, users };
}
export type Fx = Awaited<ReturnType<typeof fixtures>>;

export const ok = (res: request.Response) => {
  if (res.status >= 300) throw new Error(`${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data;
};
const future = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();

export async function draftRequisition(fx: Fx, qty = '10', price = '100') {
  return ok(await as('inventory_officer').post('/requisitions').send({
    items: [{ materialId: String(fx.material._id), quantity: qty, estimatedUnitPrice: price }], requiredDate: future(30), priority: 'Medium', reason: 'Integration test',
  }));
}
export async function approve(id: string, uid: string) {
  return as(uid).post(`/approvals/${id}/decision`).send({ action: 'approve' });
}
export async function awardedRfq(fx: Fx) {
  const pr = await draftRequisition(fx);
  ok(await as('inventory_officer').post(`/requisitions/${pr.id}/submit`));
  ok(await approve(pr.id, 'department_manager'));
  ok(await approve(pr.id, 'procurement_manager'));
  const rfq = ok(await as('procurement_manager').post('/rfqs').send({ requisitionId: pr.id, deliveryLocation: 'Plant', deadline: future(5), invitedSupplierIds: [String(fx.sup1._id)] }));
  const quote = ok(await as('supplier').put(`/rfqs/${rfq.id}/quotation`).send({ lines: [{ materialId: String(fx.material._id), unitPrice: '100.10' }], deliveryDays: 7, paymentTerms: 'Net 30', validUntil: future(20) }));
  ok(await as('procurement_manager').post(`/rfqs/${rfq.id}/close`));
  return { pr, rfq, quote };
}
export async function issuedPo(fx: Fx) {
  const chain = await awardedRfq(fx);
  ok(await as('procurement_manager').post(`/quotation-comparisons/${chain.rfq.id}/award`).send({ quotationId: chain.quote.id, justification: 'Only compliant bid' }));
  const po = ok(await as('procurement_manager').post('/purchase-orders').send({ rfqId: chain.rfq.id }));
  ok(await as('procurement_manager').post(`/purchase-orders/${po.id}/issue`));
  return { ...chain, po };
}
