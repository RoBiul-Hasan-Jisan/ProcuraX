import type { Request } from 'express';
import { audit } from '../services/auditService';
import type { AuditAction } from '../domain/audit';

/**
 * Records a master-data change after it succeeds. `after` is the validated input, not the whole record;
 * secret-looking keys (bank details, tokens) are redacted by the audit sanitiser.
 */
export async function audited<T>(req: Request, action: AuditAction, entityType: string, result: T, after?: unknown): Promise<T> {
  const r = result as { id?: unknown; number?: string; code?: string; sku?: string; supplierCode?: string };
  await audit(req.user!, {
    action, entityType, entityId: String(r?.id ?? req.params.id ?? entityType), entityNumber: r?.number ?? r?.supplierCode ?? r?.sku ?? r?.code ?? '',
    summary: action.replace(/[._]/g, ' '), after,
  });
  return result;
}
