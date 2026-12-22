'use client';

import { useEffect, useState } from 'react';
import { lensRun } from '@/lib/api/client';

interface Row { id: string; reference?: string; origin: string; destination: string; status: string; poNumber?: string }

/** Pick a saved shipment from a list instead of typing its id. */
export function ShipmentPicker({ value, onChange, className, label = 'Shipment' }: {
  value: string; onChange: (id: string) => void; className?: string; label?: string;
}) {
  const [rows, setRows] = useState<Row[] | null>(null);
  useEffect(() => {
    let live = true;
    lensRun({ domain: 'logistics', action: 'shipments-list', input: {} })
      .then((r) => { if (live) setRows((r.data?.result?.shipments || []) as Row[]); })
      .catch(() => { if (live) setRows([]); });
    return () => { live = false; };
  }, []);
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className={className}>
      <option value="">{rows === null ? 'Loading shipments…' : rows.length ? 'Pick a shipment' : 'No shipments yet. Add one on the Ship tab.'}</option>
      {(rows || []).map((r) => (
        <option key={r.id} value={r.id}>{r.reference || r.id} · {r.origin || '?'} to {r.destination || '?'} · {r.status.replace(/_/g, ' ')}</option>
      ))}
    </select>
  );
}

export default ShipmentPicker;
