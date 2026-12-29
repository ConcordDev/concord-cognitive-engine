'use client';
/**
 * Workshop room: deterministic engineering additions — STEP/DXF part files,
 * tolerance stack-up with GD&T, offline handbook / bolt / ISO 286 fits,
 * requirement traceability + FMEA records, and the signed calc-sheet PDF.
 * Every number comes from an engineering macro; TEST examples are labelled.
 */
import { useCallback, useEffect, useState } from 'react';
import css from './pad/pad.module.css';
import { ask } from './pad/usePad';

const said = (e: unknown) => (e as Error).message;
const num = (s: string) => (s.trim() === '' ? NaN : Number(s));

function download(filename: string, content: string, type: string, base64 = false) {
  const bytes = base64
    ? Uint8Array.from(atob(content), (c) => c.charCodeAt(0))
    : new TextEncoder().encode(content);
  const url = URL.createObjectURL(new Blob([bytes.buffer as ArrayBuffer], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}

function Box({ label, value, onChange, unit }: { label: string; value: string; onChange: (v: string) => void; unit?: string }) {
  return (
    <div className={css.fieldWrap}>
      <label>{label}
        <div className={css.field}>
          <input value={value} onChange={(e) => onChange(e.target.value)} autoComplete="off" inputMode="decimal" />
          {unit && <span>{unit}</span>}
        </div>
      </label>
    </div>
  );
}
function Pick({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][] }) {
  return (
    <div className={css.fieldWrap}>
      <label>{label}
        <select className={css.select} value={value} onChange={(e) => onChange(e.target.value)}>
          {options.map(([id, text]) => <option key={id} value={id}>{text}</option>)}
        </select>
      </label>
    </div>
  );
}
const Err = ({ text }: { text: string }) => (text ? <p className={css.fieldBad} role="alert">{text}</p> : null);
const tableWrap: React.CSSProperties = { overflowX: 'auto', maxWidth: '100%' };
const tableStyle: React.CSSProperties = { borderCollapse: 'collapse', fontSize: 13, minWidth: 560 };
const cell: React.CSSProperties = { borderBottom: '1px solid var(--rule)', padding: '5px 8px', textAlign: 'left', whiteSpace: 'nowrap' };

// ── CAD files ────────────────────────────────────────────────────────────────
const KIND_DIMS: Record<string, [string, string][]> = {
  box: [['width', 'Width'], ['height', 'Height'], ['length', 'Length']],
  cylinder: [['radius', 'Radius'], ['length', 'Length']],
  tube: [['radius', 'Outer radius'], ['innerRadius', 'Inner radius'], ['length', 'Length']],
  'rect-tube': [['width', 'Width'], ['height', 'Height'], ['wallThickness', 'Wall'], ['length', 'Length']],
  sphere: [['radius', 'Radius']],
  'i-beam': [['flangeWidth', 'Flange width'], ['height', 'Depth'], ['flangeThickness', 'Flange t'], ['webThickness', 'Web t'], ['length', 'Length']],
  extrusion: [['depth', 'Depth']],
};
interface FileResult { filename: string; content: string; contentType: string; entityCount: number; faceCount?: number; sha256: string; note: string }
function CadCard() {
  const [kind, setKind] = useState('box');
  const [schema, setSchema] = useState('AP214');
  const [dims, setDims] = useState<Record<string, string>>({});
  const [profile, setProfile] = useState('');
  const [out, setOut] = useState('');
  const [error, setError] = useState('');
  const test = () => {
    setKind('i-beam'); setDims({ flangeWidth: '100', height: '200', flangeThickness: '12', webThickness: '8', length: '1000' });
    setOut('TEST example loaded (I-beam 100x200).');
  };
  const make = async (action: 'partStep' | 'partDxf') => {
    setError('');
    const dimsMm: Record<string, number> = {};
    for (const [field] of KIND_DIMS[kind]) {
      const v = num(dims[field] ?? '');
      if (!Number.isFinite(v) || v <= 0) { setError(`Give ${field} in mm (a positive number).`); return; }
      dimsMm[field] = v;
    }
    let profileMm: number[][] | undefined;
    if (kind === 'extrusion') {
      try {
        profileMm = profile.split(';').map((p) => p.split(',').map((x) => Number(x.trim())));
        if (profileMm.length < 3 || profileMm.some((p) => p.length !== 2 || p.some((x) => !Number.isFinite(x)))) throw new Error('bad');
      } catch { setError('Profile: points as "x,y; x,y; x,y" in mm.'); return; }
    }
    try {
      const r = await ask<FileResult>('engineering', action, { kind, dimsMm, profileMm, schema, name: `${kind} part` });
      download(r.filename, r.content, r.contentType);
      setOut(`${r.filename} downloaded: ${r.entityCount} entities${r.faceCount ? `, ${r.faceCount} faces` : ''}, SHA-256 ${r.sha256.slice(0, 12)}… ${r.note}`);
    } catch (e) { setError(said(e)); }
  };
  return (
    <section className={css.card} aria-label="CAD part files">
      <h2>CAD part files (STEP / DXF)</h2>
      <p className={css.muted}>Exact B-rep solid in STEP (AP214/AP242), 2-D cut profile in DXF. Dimensions in mm.</p>
      <div className={css.line} style={{ margin: '12px 0' }}>
        <Pick label="Part kind" value={kind} onChange={setKind} options={Object.keys(KIND_DIMS).map((k) => [k, k])} />
        <Pick label="STEP schema" value={schema} onChange={setSchema} options={[['AP214', 'AP214'], ['AP242', 'AP242']]} />
        {KIND_DIMS[kind].map(([field, label]) => (
          <Box key={field} label={label} unit="mm" value={dims[field] ?? ''} onChange={(v) => setDims((d) => ({ ...d, [field]: v }))} />
        ))}
        {kind === 'extrusion' && <Box label="Profile x,y; x,y; …" value={profile} onChange={setProfile} />}
      </div>
      <div className={css.line}>
        <button className={css.go} onClick={() => void make('partStep')}>Download STEP</button>
        <button className={css.quiet} onClick={() => void make('partDxf')}>Download DXF</button>
        <button className={css.quiet} onClick={test}>Load TEST example</button>
      </div>
      <Err text={error} />
      {out && <p className={css.done} role="status" style={{ marginTop: 8 }}>{out}</p>}
    </section>
  );
}

// ── Tolerance stack + traceability ───────────────────────────────────────────
interface Link { name: string; nominal: string; plus: string; minus: string; direction: string; gdt: string }
interface TolResult {
  nominalGap: number; unit: string;
  worstCase: { min: number; max: number };
  rss: { min: number; max: number; tolerance: number; assumption: string };
  contributors: { name: string; nominal: number; varianceSharePct: number; note?: string }[];
  requirement: { status: string; marginMin: number | null } | null;
  signed?: boolean; signingReason?: string; receiptId?: string;
  calcReceipt?: Record<string, unknown>;
}
function ToleranceCard() {
  const [links, setLinks] = useState<Link[]>([
    { name: '', nominal: '', plus: '', minus: '', direction: '1', gdt: '' },
    { name: '', nominal: '', plus: '', minus: '', direction: '-1', gdt: '' },
  ]);
  const [minGap, setMinGap] = useState('');
  const [reqId, setReqId] = useState('');
  const [reqText, setReqText] = useState('');
  const [result, setResult] = useState<TolResult | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const set = (i: number, patch: Partial<Link>) => setLinks((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const test = () => {
    setLinks([
      { name: 'TEST housing', nominal: '50', plus: '0.1', minus: '0.1', direction: '1', gdt: '' },
      { name: 'TEST shaft', nominal: '49.8', plus: '0.05', minus: '0.05', direction: '-1', gdt: 'position' },
    ]);
    setMinGap('0.02'); setReqId('REQ-TEST-1'); setReqText('TEST: gap stays above 0.02 mm worst case');
  };
  const runStack = async () => {
    setError(''); setNote('');
    const contributors = [];
    for (const l of links) {
      const nominal = num(l.nominal);
      if (!Number.isFinite(nominal)) { setError('Every link needs a nominal dimension in mm.'); return; }
      if (l.gdt) {
        const t = num(l.plus);
        if (!Number.isFinite(t) || t < 0) { setError(`GD&T zone for ${l.name || 'a link'} goes in the +tol box (total zone width, mm).`); return; }
        contributors.push({ name: l.name || undefined, nominal, direction: Number(l.direction), gdt: { type: l.gdt, tolerance: t } });
      } else {
        const plus = num(l.plus); const minus = num(l.minus);
        if (!Number.isFinite(plus) || !Number.isFinite(minus) || plus < 0 || minus < 0) { setError('Every link needs +tol and -tol in mm (0 or more).'); return; }
        contributors.push({ name: l.name || undefined, nominal, plus, minus, direction: Number(l.direction) });
      }
    }
    const requirement = minGap.trim() === '' ? undefined : { minGap: num(minGap) };
    if (requirement && !Number.isFinite(requirement.minGap)) { setError('Minimum gap must be a number in mm.'); return; }
    try {
      setResult(await ask<TolResult>('engineering', 'toleranceStack', { unit: 'mm', contributors, requirement }));
    } catch (e) { setError(said(e)); }
  };
  const saveRecord = async () => {
    setError('');
    if (!result?.calcReceipt) { setError('Run the stack first and wait for the signed receipt.'); return; }
    if (!reqId.trim() || !reqText.trim()) { setError('Give the requirement an id and text to file it.'); return; }
    const gap = num(minGap);
    if (minGap.trim() !== '' && !Number.isFinite(gap)) { setError('Minimum gap must be a number in mm, or blank to use the signed requirement.'); return; }
    try {
      const r = await ask<{ record: { id: string; status: string; dtuId: string | null; dtuError: string | null }; deduped: boolean }>(
        'engineering', 'save-requirement-record',
        { requirement: { id: reqId.trim(), text: reqText.trim(), ...(minGap.trim() === '' ? {} : { minGap: gap }) }, calcKind: 'toleranceStack', receipt: result.calcReceipt },
      );
      setNote(`Record ${r.record.id}: ${r.record.status}${r.deduped ? ' (already filed, deduped)' : ''}${r.record.dtuId ? `, private DTU ${r.record.dtuId}` : `, DTU not created (${r.record.dtuError})`}.`);
    } catch (e) { setError(said(e)); }
  };
  return (
    <section className={css.card} aria-label="Tolerance stack-up">
      <h2>Tolerance stack-up + GD&amp;T</h2>
      <p className={css.muted}>Worst-case and RSS closing gap. Direction + adds to the gap, − consumes it. A GD&amp;T zone contributes half its width.</p>
      {links.map((l, i) => (
        <div key={i} className={css.line} style={{ margin: '10px 0' }}>
          <Box label={`Link ${i + 1} name`} value={l.name} onChange={(v) => set(i, { name: v })} />
          <Box label="Nominal" unit="mm" value={l.nominal} onChange={(v) => set(i, { nominal: v })} />
          <Box label={l.gdt ? 'GD&T zone' : '+tol'} unit="mm" value={l.plus} onChange={(v) => set(i, { plus: v })} />
          {!l.gdt && <Box label="-tol" unit="mm" value={l.minus} onChange={(v) => set(i, { minus: v })} />}
          <Pick label="Direction" value={l.direction} onChange={(v) => set(i, { direction: v })} options={[['1', '+ adds'], ['-1', '− consumes']]} />
          <Pick label="GD&T" value={l.gdt} onChange={(v) => set(i, { gdt: v })} options={[['', 'none'], ['position', 'position'], ['profile', 'profile'], ['flatness', 'flatness'], ['parallelism', 'parallelism']]} />
        </div>
      ))}
      <div className={css.line}>
        <button className={css.quiet} onClick={() => setLinks((ls) => [...ls, { name: '', nominal: '', plus: '', minus: '', direction: '1', gdt: '' }])}>Add link</button>
        <Box label="Required min gap" unit="mm" value={minGap} onChange={setMinGap} />
        <button className={css.go} onClick={() => void runStack()}>Run stack-up</button>
        <button className={css.quiet} onClick={test}>Load TEST example</button>
      </div>
      <Err text={error} />
      {result && (
        <div role="status" style={{ marginTop: 10 }}>
          <div className={css.tiles}>
            <div className={css.tile}>Nominal gap<b>{result.nominalGap} {result.unit}</b></div>
            <div className={css.tile}>Worst case<b>{result.worstCase.min} … {result.worstCase.max}</b></div>
            <div className={css.tile}>RSS (±3σ)<b>{result.rss.min.toFixed(4)} … {result.rss.max.toFixed(4)}</b></div>
            <div className={css.tile}>Requirement<b data-bad={result.requirement?.status === 'FAIL' || undefined}>{result.requirement ? result.requirement.status : 'not stated'}</b></div>
            <div className={css.tile}>Receipt<b>{result.signed ? `signed${result.receiptId ? ` · ${result.receiptId}` : ''}` : `unsigned (${result.signingReason || 'no declaration'})`}</b></div>
          </div>
          <p className={css.muted} style={{ marginTop: 6 }}>
            {result.contributors.map((c) => `${c.name}: ${c.varianceSharePct}% of variance${c.note ? ` (${c.note})` : ''}`).join(' · ')}
          </p>
          <div className={css.line} style={{ marginTop: 10 }}>
            <Box label="Requirement id" value={reqId} onChange={setReqId} />
            <Box label="Requirement text" value={reqText} onChange={setReqText} />
            <button className={css.quiet} onClick={() => void saveRecord()}>File verification record</button>
          </div>
          {note && <p className={css.done} role="status" style={{ marginTop: 8 }}>{note}</p>}
        </div>
      )}
    </section>
  );
}

// ── Handbook / bolt / fit / convert ──────────────────────────────────────────
interface Material { id: string; label: string; condition: string; yieldMPa: number; utsMPa: number; modulusGPa: number; cteUmPerMK: number; densityKgM3: number; source: string; basis: string }
function HandbookCard() {
  const [materials, setMaterials] = useState<Material[] | null>(null);
  const [error, setError] = useState('');
  const [boltSize, setBoltSize] = useState('M10');
  const [grade, setGrade] = useState('8.8');
  const [friction, setFriction] = useState('dry');
  const [boltOut, setBoltOut] = useState('');
  const [fitNom, setFitNom] = useState('');
  const [hole, setHole] = useState('H7');
  const [shaft, setShaft] = useState('g6');
  const [fitOut, setFitOut] = useState('');
  const [convValue, setConvValue] = useState('');
  const [convFrom, setConvFrom] = useState('ksi');
  const [convTo, setConvTo] = useState('MPa');
  const [convOut, setConvOut] = useState('');
  useEffect(() => {
    ask<{ materials: Material[] }>('engineering', 'handbookMaterials')
      .then((r) => setMaterials(r.materials))
      .catch((e) => setError(said(e)));
  }, []);
  const bolt = async () => {
    setError('');
    try {
      const r = await ask<{ preloadN: number; torqueNm: number; torqueLbfIn: number; pctOfProof: number; warnings: string[]; method: string }>(
        'engineering', 'boltTorque', { size: boltSize, grade, friction, preloadFractionOfProof: 0.75 });
      setBoltOut(`${boltSize} ${grade} ${friction} at 75% proof: preload ${Math.round(r.preloadN)} N, torque ${r.torqueNm} N·m (${r.torqueLbfIn} lbf-in). ${r.warnings.join(' ')} ${r.method}`);
    } catch (e) { setError(said(e)); }
  };
  const fit = async () => {
    setError('');
    const nominalMm = num(fitNom);
    if (!Number.isFinite(nominalMm) || nominalMm <= 0) { setError('Give the nominal size in mm for the fit.'); return; }
    try {
      const r = await ask<{ fitType: string; clearanceMinUm: number; clearanceMaxUm: number; meaning: string; method: string; hole: { minMm: number; maxMm: number }; shaft: { minMm: number; maxMm: number } }>(
        'engineering', 'iso286Fit', { nominalMm, hole, shaft });
      setFitOut(`${nominalMm} ${hole}/${shaft}: ${r.fitType} fit, clearance ${r.clearanceMinUm}…${r.clearanceMaxUm} µm. Hole ${r.hole.minMm}…${r.hole.maxMm} mm, shaft ${r.shaft.minMm}…${r.shaft.maxMm} mm. ${r.meaning} ${r.method}`);
    } catch (e) { setError(said(e)); }
  };
  const convert = async () => {
    setError('');
    const value = num(convValue);
    if (!Number.isFinite(value)) { setError('Give a number to convert.'); return; }
    try {
      const r = await ask<{ output: string }>('engineering', 'convertUnits', { value, from: convFrom, to: convTo });
      setConvOut(`${value} ${convFrom} = ${r.output}`);
    } catch (e) { setError(said(e)); }
  };
  const unitOptions: [string, string][] = [['mm', 'mm'], ['in', 'in'], ['MPa', 'MPa'], ['ksi', 'ksi'], ['psi', 'psi'], ['N', 'N'], ['lbf', 'lbf'], ['N·m', 'N·m'], ['lbf-in', 'lbf-in'], ['kg', 'kg'], ['lb', 'lb']];
  return (
    <section className={css.card} aria-label="Offline handbook">
      <h2>Offline handbook: materials, bolts, fits</h2>
      {materials === null && !error && <p className={css.muted} role="status">Loading handbook…</p>}
      {materials && (
        <div style={tableWrap}>
          <table style={tableStyle}>
            <thead><tr>{['Material', 'Yield MPa', 'UTS MPa', 'E GPa', 'CTE µm/m·K', 'Density kg/m³', 'Source'].map((h) => <th key={h} style={cell}>{h}</th>)}</tr></thead>
            <tbody>
              {materials.map((m) => (
                <tr key={m.id}>
                  <td style={cell}><b>{m.label}</b><br /><span className={css.muted}>{m.condition}</span></td>
                  <td style={cell}>{m.yieldMPa}</td><td style={cell}>{m.utsMPa}</td>
                  <td style={cell}>{m.modulusGPa}</td><td style={cell}>{m.cteUmPerMK}</td>
                  <td style={cell}>{m.densityKgM3}</td>
                  <td style={{ ...cell, whiteSpace: 'normal', minWidth: 220 }}>{m.source}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className={css.muted} style={{ marginTop: 6 }}>{materials[0]?.basis}</p>
        </div>
      )}
      <div className={css.line} style={{ marginTop: 14 }}>
        <Pick label="Bolt size" value={boltSize} onChange={setBoltSize} options={['M6', 'M8', 'M10', 'M12', 'M16', 'M20'].map((s) => [s, s])} />
        <Pick label="Grade" value={grade} onChange={setGrade} options={[['8.8', '8.8'], ['10.9', '10.9'], ['12.9', '12.9'], ['A2-70', 'A2-70']]} />
        <Pick label="Friction" value={friction} onChange={setFriction} options={[['dry', 'dry (K 0.20)'], ['lubricated', 'lubricated (K 0.15)'], ['waxed', 'waxed (K 0.12)']]} />
        <button className={css.go} onClick={() => void bolt()}>Bolt torque at 75% proof</button>
      </div>
      {boltOut && <p className={css.done} role="status" style={{ marginTop: 8 }}>{boltOut}</p>}
      <div className={css.line} style={{ marginTop: 14 }}>
        <Box label="Fit nominal" unit="mm" value={fitNom} onChange={setFitNom} />
        <Pick label="Hole" value={hole} onChange={setHole} options={[['H6', 'H6'], ['H7', 'H7'], ['H8', 'H8'], ['G7', 'G7'], ['JS7', 'JS7']]} />
        <Pick label="Shaft" value={shaft} onChange={setShaft} options={[['g6', 'g6'], ['h6', 'h6'], ['h7', 'h7'], ['k6', 'k6'], ['m6', 'm6'], ['n6', 'n6'], ['p6', 'p6'], ['s6', 's6'], ['f7', 'f7']]} />
        <button className={css.go} onClick={() => void fit()}>ISO 286 fit</button>
        <button className={css.quiet} onClick={() => { setFitNom('25'); setHole('H7'); setShaft('g6'); }}>Load TEST fit (25 H7/g6)</button>
      </div>
      {fitOut && <p className={css.done} role="status" style={{ marginTop: 8 }}>{fitOut}</p>}
      <div className={css.line} style={{ marginTop: 14 }}>
        <Box label="Convert value" value={convValue} onChange={setConvValue} />
        <Pick label="From" value={convFrom} onChange={setConvFrom} options={unitOptions} />
        <Pick label="To" value={convTo} onChange={setConvTo} options={unitOptions} />
        <button className={css.quiet} onClick={() => void convert()}>Convert (dimension-checked)</button>
      </div>
      {convOut && <p className={css.done} role="status" style={{ marginTop: 8 }}>{convOut}</p>}
      <Err text={error} />
    </section>
  );
}

// ── FMEA ─────────────────────────────────────────────────────────────────────
interface FmeaRow { item: string; failureMode: string; severity: string; occurrence: string; detection: string }
function FmeaCard() {
  const [title, setTitle] = useState('');
  const [rows, setRows] = useState<FmeaRow[]>([{ item: '', failureMode: '', severity: '', occurrence: '', detection: '' }]);
  const [out, setOut] = useState('');
  const [saved, setSaved] = useState<string[]>([]);
  const [savedError, setSavedError] = useState('');
  const [error, setError] = useState('');
  const set = (i: number, patch: Partial<FmeaRow>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const payload = () => rows.map((r) => ({
    item: r.item, failureMode: r.failureMode,
    severity: num(r.severity), occurrence: num(r.occurrence), detection: num(r.detection),
  }));
  const score = async () => {
    setError('');
    try {
      const r = await ask<{ rows: { item: string; rpn: number; priority: string }[]; summary: { maxRpn: number }; method: string }>(
        'engineering', 'fmeaScore', { rows: payload() });
      setOut(r.rows.map((x) => `${x.item}: RPN ${x.rpn} (${x.priority})`).join(' · ') + `. ${r.method}`);
    } catch (e) { setError(said(e)); }
  };
  const save = async () => {
    setError('');
    if (!title.trim()) { setError('Give the FMEA a title to save it.'); return; }
    try {
      const r = await ask<{ record: { id: string; dtuId: string | null }; deduped: boolean }>(
        'engineering', 'save-fmea', { title: title.trim(), rows: payload() });
      setOut(`Saved ${r.record.id}${r.deduped ? ' (already filed, deduped)' : ''}${r.record.dtuId ? `, private DTU ${r.record.dtuId}` : ''}.`);
      await list();
    } catch (e) { setError(said(e)); }
  };
  const list = useCallback(async () => {
    try {
      const r = await ask<{ records: { id: string; title: string; summary: { maxRpn: number } }[] }>('engineering', 'list-fmea');
      setSaved(r.records.map((x) => `${x.title} — max RPN ${x.summary.maxRpn} (${x.id})`));
      setSavedError('');
    } catch (e) {
      setSaved([]);
      setSavedError(`Saved FMEAs could not be loaded: ${said(e)}`);
    }
  }, []);
  useEffect(() => { void list(); }, [list]);
  return (
    <section className={css.card} aria-label="FMEA">
      <h2>FMEA (severity × occurrence × detection)</h2>
      <div className={css.line} style={{ margin: '10px 0' }}>
        <Box label="FMEA title" value={title} onChange={setTitle} />
        <button className={css.quiet} onClick={() => {
          setTitle('TEST pump seal FMEA');
          setRows([
            { item: 'TEST seal', failureMode: 'leaks', severity: '8', occurrence: '3', detection: '4' },
            { item: 'TEST label', failureMode: 'fades', severity: '2', occurrence: '5', detection: '2' },
          ]);
        }}>Load TEST example</button>
      </div>
      {rows.map((r, i) => (
        <div key={i} className={css.line} style={{ margin: '8px 0' }}>
          <Box label="Item" value={r.item} onChange={(v) => set(i, { item: v })} />
          <Box label="Failure mode" value={r.failureMode} onChange={(v) => set(i, { failureMode: v })} />
          <Box label="S 1-10" value={r.severity} onChange={(v) => set(i, { severity: v })} />
          <Box label="O 1-10" value={r.occurrence} onChange={(v) => set(i, { occurrence: v })} />
          <Box label="D 1-10" value={r.detection} onChange={(v) => set(i, { detection: v })} />
        </div>
      ))}
      <div className={css.line}>
        <button className={css.quiet} onClick={() => setRows((rs) => [...rs, { item: '', failureMode: '', severity: '', occurrence: '', detection: '' }])}>Add failure mode</button>
        <button className={css.go} onClick={() => void score()}>Score RPN</button>
        <button className={css.quiet} onClick={() => void save()}>Save FMEA + DTU</button>
      </div>
      <Err text={error} />
      {out && <p className={css.done} role="status" style={{ marginTop: 8 }}>{out}</p>}
      {savedError && <p className={css.muted} role="status" style={{ marginTop: 8 }}>{savedError}</p>}
      {saved.length > 0 && (
        <div style={{ marginTop: 10 }}>
          <h3>Your saved FMEAs</h3>
          <ul>{saved.map((s) => <li key={s} className={css.muted}>{s}</li>)}</ul>
        </div>
      )}
    </section>
  );
}

// ── Signed calc sheet ────────────────────────────────────────────────────────
interface SheetResult {
  title: string;
  results: { stressMPa: number; stressKsi: number; safetyFactor: number | null };
  checks: { name: string; status: string; detail: string }[];
  verdict: { status: string };
  signed?: boolean; signingReason?: string; receiptId?: string;
  calcReceipt?: Record<string, unknown>;
}
function CalcSheetCard() {
  const [title, setTitle] = useState('');
  const [materialId, setMaterialId] = useState('aluminum-6061-t6');
  const [force, setForce] = useState('');
  const [area, setArea] = useState('');
  const [reqSf, setReqSf] = useState('');
  const [sheet, setSheet] = useState<SheetResult | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const runSheet = async () => {
    setError(''); setNote('');
    const f = num(force); const a = num(area); const sf = num(reqSf);
    if (!Number.isFinite(f) || !Number.isFinite(a) || a <= 0) { setError('Give force in N and area in mm² (area above zero).'); return; }
    try {
      setSheet(await ask<SheetResult>('engineering', 'calcSheet', {
        title: title.trim() || undefined, materialId,
        force: { value: f, unit: 'N' }, area: { value: a, unit: 'mm2' },
        ...(Number.isFinite(sf) ? { requiredSafetyFactor: sf } : {}),
      }));
    } catch (e) { setError(said(e)); }
  };
  const pdf = async () => {
    setError('');
    if (!sheet?.calcReceipt) { setError('Run the sheet first; the PDF needs its signed receipt.'); return; }
    try {
      const r = await ask<{ filename: string; base64: string; byteLength: number; verifyUrl: string | null }>(
        'engineering', 'calcSheetPdf', { sheet, receipt: sheet.calcReceipt });
      download(r.filename, r.base64, 'application/pdf', true);
      setNote(`${r.filename} downloaded (${r.byteLength} bytes). Verify the embedded receipt at ${r.verifyUrl || '/api/receipts/verify'}.`);
    } catch (e) { setError(said(e)); }
  };
  return (
    <section className={css.card} aria-label="Signed calc sheet">
      <h2>Signed calc sheet (axial stress)</h2>
      <p className={css.muted}>σ = F/A with a yield safety-factor check. The receipt is Ed25519-signed; the PDF embeds it for offline verification.</p>
      <div className={css.line} style={{ margin: '12px 0' }}>
        <Box label="Sheet title" value={title} onChange={setTitle} />
        <Pick label="Material (handbook)" value={materialId} onChange={setMaterialId} options={[
          ['aluminum-6061-t6', '6061-T6'], ['aluminum-7075-t6', '7075-T6'],
          ['titanium-ti6al4v', 'Ti-6Al-4V'], ['stainless-316', '316 SS'], ['inconel-718', 'Inconel 718'],
        ]} />
        <Box label="Force" unit="N" value={force} onChange={setForce} />
        <Box label="Area" unit="mm²" value={area} onChange={setArea} />
        <Box label="Required SF" value={reqSf} onChange={setReqSf} />
      </div>
      <div className={css.line}>
        <button className={css.go} onClick={() => void runSheet()}>Run calc sheet</button>
        <button className={css.quiet} onClick={() => void pdf()}>Download signed PDF</button>
        <button className={css.quiet} onClick={() => { setTitle('TEST tie bar'); setForce('10000'); setArea('100'); setReqSf('2'); }}>Load TEST example</button>
      </div>
      <Err text={error} />
      {sheet && (
        <div role="status" style={{ marginTop: 10 }}>
          <div className={css.tiles}>
            <div className={css.tile}>Stress<b>{sheet.results.stressMPa} MPa</b>{sheet.results.stressKsi} ksi</div>
            <div className={css.tile}>Safety factor<b>{sheet.results.safetyFactor ?? '∞'}</b></div>
            <div className={css.tile}>Verdict<b data-bad={sheet.verdict.status === 'FAIL' || undefined}>{sheet.verdict.status}</b></div>
            <div className={css.tile}>Receipt<b>{sheet.signed ? `signed${sheet.receiptId ? ` · ${sheet.receiptId}` : ''}` : `unsigned (${sheet.signingReason || 'no declaration'})`}</b></div>
          </div>
          <p className={css.muted} style={{ marginTop: 6 }}>{sheet.checks.map((c) => `${c.status} ${c.name}: ${c.detail}`).join(' · ')}</p>
        </div>
      )}
      {note && <p className={css.done} role="status" style={{ marginTop: 8 }}>{note}</p>}
    </section>
  );
}

export function DeterministicPanel() {
  return (
    <div style={{ display: 'grid', gap: 14, minWidth: 0 }}>
      <CadCard />
      <ToleranceCard />
      <HandbookCard />
      <CalcSheetCard />
      <FmeaCard />
    </div>
  );
}
