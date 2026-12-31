import { PurchaseRequisition } from '../models/PurchaseRequisition';
import { PurchaseOrder } from '../models/PurchaseOrder';
import type { UserContext } from '../types/express';

const SEE_ALL = new Set(['system_admin', 'procurement_manager', 'finance_officer', 'management']);

/**
 * Query filter limiting which requisitions a user may see.
 *  - admin/procurement/finance/management: every non-draft requisition (plus their own drafts)
 *  - department manager: their department (plus own drafts)
 *  - everyone else: only their own requisitions
 * Other people's drafts are never visible.
 */
export function requisitionScope(user: UserContext): Record<string, unknown> {
  const own = { requestedBy: user.id };
  const notDraft = { status: { $ne: 'Draft' } };
  if (user.role && SEE_ALL.has(user.role)) return { $or: [notDraft, own] };
  if (user.role === 'department_manager' && user.departmentId) {
    return { $or: [{ department: user.departmentId, ...notDraft }, own] };
  }
  return own;
}

export const canSeeBankInfo = (user: UserContext) => user.permissions.includes('suppliers:bank');

/**
 * Department managers only see orders (and the receipts, invoices and files under them) that came from their own
 * department's requisitions. Returns null for roles that are not restricted this way. A manager with no department
 * sees nothing.
 */
export async function departmentOrderIds(user: UserContext): Promise<{ requisitions: string[]; orders: string[] } | null> {
  if (user.role !== 'department_manager') return null;
  if (!user.departmentId) return { requisitions: [], orders: [] };
  const requisitions = (await PurchaseRequisition.find({ department: user.departmentId }).select('_id').lean()).map((r: any) => String(r._id));
  const orders = (await PurchaseOrder.find({ requisition: { $in: requisitions } }).select('_id').lean()).map((p: any) => String(p._id));
  return { requisitions, orders };
}
