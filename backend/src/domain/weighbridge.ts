import Decimal from 'decimal.js';

/** Allowed difference between our net weight and the supplier's slip. An assumption: confirm with the business. */
export const MISMATCH_TOLERANCE_PCT = 0.5;

export function weigh(i: { grossWeight: string; tareWeight: string; supplierWeight: string; moisturePct: string; dirtPct: string }) {
  const net = new Decimal(i.grossWeight).minus(i.tareWeight);
  const pct = new Decimal(i.moisturePct).plus(i.dirtPct);
  if (net.lte(0)) throw new Error('Gross weight must be more than tare weight');
  if (pct.gte(100)) throw new Error('Deductions must be below 100%');
  const deduction = net.times(pct).div(100).toDecimalPlaces(3, Decimal.ROUND_HALF_UP);
  const supplier = new Decimal(i.supplierWeight);
  return {
    netWeight: net.toFixed(3), deductionWeight: deduction.toFixed(3), acceptedWeight: net.minus(deduction).toFixed(3),
    mismatch: net.minus(supplier).abs().gt(supplier.times(MISMATCH_TOLERANCE_PCT).div(100)),
  };
}
