import { dec, Decimal, str, toD128, toD128p } from '../domain/money';
import { WeighbridgeTicket } from '../models/WeighbridgeTicket';
import { PurchaseOrder } from '../models/PurchaseOrder';
import { nextNumber } from '../models/Counter';
import { weigh } from '../domain/weighbridge';
import { createReceipt } from './receiptService';
import { departmentOrderIds } from './scope';
import { audit } from './auditService';
import { badRequest, conflict, notFound } from '../utils/apiResponse';
import type { UserContext } from '../types/express';

const NUMS = ['supplierWeight', 'grossWeight', 'tareWeight', 'netWeight', 'deductionWeight', 'acceptedWeight', 'moisturePct', 'dirtPct'] as const;
const present = (t: any) => ({
  id: String(t._id), number: t.number, purchaseOrderId: String(t.purchaseOrder), materialName: t.materialName, unit: t.unit,
  vehicleNo: t.vehicleNo, grade: t.grade, mismatch: t.mismatch, status: t.status, createdByName: t.createdByName,
  ...Object.fromEntries(NUMS.map((k) => [k, String(t[k])])),
});

export async function createTicket(user: UserContext, i: any) {
  const po: any = await PurchaseOrder.findOne({ _id: i.purchaseOrderId, status: { $in: ['issued', 'partially_received'] } }).lean();
  if (!po) throw conflict('Choose an issued purchase order that is still open for delivery');
  const line = po.lines.find((l: any) => String(l.material) === i.materialId);
  if (!line) throw badRequest('That material is not on this purchase order');
  let w;
  try { w = weigh(i); } catch (e) { throw badRequest((e as Error).message); }
  const values: any = { ...i, ...w };
  const t = await WeighbridgeTicket.create({
    number: await nextNumber('WB'), purchaseOrder: po._id, material: line.material, materialName: line.materialName, unit: line.unit,
    vehicleNo: i.vehicleNo, grade: i.grade, mismatch: w.mismatch, createdByName: user.displayName,
    ...Object.fromEntries(NUMS.map((k) => [k, toD128(values[k])])),
  });
  await audit(user, { action: 'weighbridge.recorded', entityType: 'WeighbridgeTicket', entityId: String(t._id), entityNumber: t.number, summary: `Accepted ${w.acceptedWeight} of ${w.netWeight} net`, after: values });
  return present(t.toObject());
}

export async function listTickets(user: UserContext) {
  const dept = await departmentOrderIds(user);
  return (await WeighbridgeTicket.find(dept ? { purchaseOrder: { $in: dept.orders } } : {}).sort({ createdAt: -1 }).limit(100).lean()).map(present);
}

/** Books the ACCEPTED weight into stock. The status gate stops one truck being received twice. */
export async function receiveTicket(user: UserContext, id: string, warehouseId: string) {
  const t: any = await WeighbridgeTicket.findOneAndUpdate({ _id: id, status: 'open' }, { $set: { status: 'received' } }, { returnDocument: 'after' });
  if (!t) {
    if (await WeighbridgeTicket.exists({ _id: id })) throw conflict('This ticket was already received');
    throw notFound('Ticket not found');
  }
  let receipt;
  try {
    receipt = await createReceipt(user, {
      purchaseOrderId: String(t.purchaseOrder), warehouseId, deliveryNote: t.number, notes: `Vehicle ${t.vehicleNo}`,
      lines: [{ materialId: String(t.material), acceptedQty: String(t.acceptedWeight), rejectedQty: '0' }],
    });
  } catch (e) {
    await WeighbridgeTicket.updateOne({ _id: id }, { $set: { status: 'open' } });
    throw e;
  }
  await WeighbridgeTicket.updateOne({ _id: id }, { $set: { receipt: receipt.id } });
  return present(t.toObject());
}
