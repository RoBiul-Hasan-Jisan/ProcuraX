import { Schema, model } from 'mongoose';

const s = String, qty = { type: Schema.Types.Decimal128, required: true };
const schema = new Schema({
  number: { type: s, required: true, unique: true },
  purchaseOrder: { type: Schema.Types.ObjectId, ref: 'PurchaseOrder', required: true, index: true },
  material: { type: Schema.Types.ObjectId, ref: 'Material', required: true },
  materialName: s, unit: s, vehicleNo: { type: s, required: true }, grade: s,
  supplierWeight: qty, grossWeight: qty, tareWeight: qty, netWeight: qty, deductionWeight: qty, acceptedWeight: qty,
  moisturePct: qty, dirtPct: qty,
  mismatch: { type: Boolean, default: false },
  status: { type: s, enum: ['open', 'received'], default: 'open' },
  receipt: { type: Schema.Types.ObjectId, ref: 'GoodsReceipt', default: null },
  createdByName: s,
}, { timestamps: true });

export const WeighbridgeTicket = model('WeighbridgeTicket', schema);
