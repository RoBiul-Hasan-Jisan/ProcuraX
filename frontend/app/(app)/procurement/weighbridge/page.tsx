"use client";

import { useState } from "react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Notice, Select } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/features/auth/AuthProvider";
import { useAction, useApi } from "@/hooks/useApi";
import { apiFetch } from "@/lib/api/client";
import type { PurchaseOrder, Warehouse } from "@/types/purchasing";

interface Ticket { id: string; number: string; vehicleNo: string; materialName: string; unit: string; netWeight: string; deductionWeight: string; acceptedWeight: string; mismatch: boolean; status: string }
const FIELDS = [["vehicleNo", "Vehicle number"], ["grade", "Scrap grade"], ["supplierWeight", "Supplier slip weight"], ["grossWeight", "Gross (loaded)"], ["tareWeight", "Tare (empty)"], ["moisturePct", "Moisture %"], ["dirtPct", "Dirt %"]] as const;

export default function WeighbridgePage() {
  const { can } = useAuth();
  const manage = can("goods_receipts:manage");
  const tickets = useApi<Ticket[]>("/weighbridge");
  const issued = useApi<PurchaseOrder[]>(manage ? "/purchase-orders?limit=100&status=issued" : null);
  const partial = useApi<PurchaseOrder[]>(manage ? "/purchase-orders?limit=100&status=partially_received" : null);
  const warehouses = useApi<Warehouse[]>(manage ? "/warehouses" : null);
  const orders = [...(issued.data ?? []), ...(partial.data ?? [])];
  const { pending, error, run } = useAction();
  const [form, setForm] = useState<Record<string, string>>({});
  const [warehouseId, setWarehouseId] = useState("");
  const po = orders.find((o) => o.id === form.purchaseOrderId);
  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));

  const save = () => void run(async () => {
    const body = Object.fromEntries(Object.entries(form).filter(([, v]) => v.trim() !== ""));
    await apiFetch("/weighbridge", { method: "POST", body: JSON.stringify(body) });
    setForm({});
    tickets.reload();
  });
  const receive = (id: string) => void run(async () => {
    await apiFetch(`/weighbridge/${id}/receive`, { method: "POST", body: JSON.stringify({ warehouseId }) });
    tickets.reload();
  });

  return (
    <>
      <PageHeader title="Weighbridge" subtitle="Weigh each truck, deduct moisture and dirt, and receive only the accepted weight." />
      {(error || tickets.error) && <Notice tone="error">{error || tickets.error}</Notice>}
      {manage && (
        <Card>
          <div className="grid gap-3 p-4 sm:grid-cols-3">
            <Field label="Purchase order" htmlFor="wb-po">
              <Select id="wb-po" value={form.purchaseOrderId ?? ""} onChange={(e) => setForm((f) => ({ ...f, purchaseOrderId: e.target.value, materialId: "" }))}>
                <option value="">Select…</option>
                {orders.map((o) => <option key={o.id} value={o.id}>{o.number} · {o.supplier.name}</option>)}
              </Select>
            </Field>
            <Field label="Material" htmlFor="wb-mat">
              <Select id="wb-mat" value={form.materialId ?? ""} onChange={(e) => set("materialId", e.target.value)}>
                <option value="">Select…</option>
                {po?.lines.map((l) => <option key={l.materialId} value={l.materialId}>{l.materialName} ({l.unit})</option>)}
              </Select>
            </Field>
            {FIELDS.map(([k, label]) => (
              <Field key={k} label={label} htmlFor={`wb-${k}`}>
                <Input id={`wb-${k}`} value={form[k] ?? ""} onChange={(e) => set(k, e.target.value)} />
              </Field>
            ))}
            <Button onClick={save} disabled={pending}>Record ticket</Button>
            <Field label="Receive into warehouse" htmlFor="wb-wh">
              <Select id="wb-wh" value={warehouseId} onChange={(e) => setWarehouseId(e.target.value)}>
                <option value="">Select…</option>
                {warehouses.data?.filter((w) => w.active).map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
              </Select>
            </Field>
          </div>
        </Card>
      )}
      <Card>
        <div className="overflow-x-auto p-4">
          <table className="w-full text-left text-sm">
            <thead><tr>{["Ticket", "Vehicle", "Material", "Net", "Deducted", "Accepted", "Check", ""].map((h) => <th key={h} className="p-2">{h}</th>)}</tr></thead>
            <tbody>
              {tickets.data?.map((t) => (
                <tr key={t.id} className="border-t">
                  <td className="p-2 font-mono text-xs">{t.number}</td><td className="p-2">{t.vehicleNo}</td><td className="p-2">{t.materialName}</td>
                  <td className="p-2">{t.netWeight} {t.unit}</td><td className="p-2">{t.deductionWeight}</td><td className="p-2 font-semibold">{t.acceptedWeight}</td>
                  <td className="p-2">{t.mismatch ? <span className="text-red-600">Differs from supplier slip</span> : "OK"}</td>
                  <td className="p-2">{t.status === "received" ? "Received" : manage && <Button onClick={() => receive(t.id)} disabled={pending || !warehouseId}>Receive</Button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {tickets.data?.length === 0 && <p className="p-2 text-sm text-slate-500">No tickets yet.</p>}
        </div>
      </Card>
    </>
  );
}
