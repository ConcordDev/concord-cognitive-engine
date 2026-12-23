'use client';
import { useEffect, useState } from 'react';
import { ask, isDigital, isPosted, KINDS, PHOTO, plural, size, upload, type FileCard, type Listing, type Option } from './data';
import { Picture } from './Goods';
import type { HallState } from './useHall';
import s from './hall.module.css';

interface Ideas { issues: string[]; suggestedTitle?: string; suggestedTags?: string[]; suggestedDescription?: string }
type Stored = FileCard & { title: string; madeIn: string };

/** Lists what the shopkeeper already keeps in Concord, so a thing made elsewhere can be put on the shelf. */
function MyFiles({ photosOnly, onPick }: { photosOnly?: boolean; onPick: (f: FileCard) => void }) {
  const [files, setFiles] = useState<Stored[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { ask<{ files: Stored[] }>('my-files-list', { photosOnly }).then((r) => setFiles(r.files), (e: Error) => setError(e.message)); }, [photosOnly]);
  if (error) return <p className={s.bad}>{error}</p>;
  if (!files) return <p className={s.hint}>Looking through your files…</p>;
  return files.length ? <ul className={s.pick}>{files.map((f) => <li key={f.dtuId}><button type="button" onClick={() => onPick(f)}><span>{f.name}</span><span className={s.hint}>{size(f.sizeBytes)}{f.madeIn && f.madeIn !== 'marketplace' ? `, from ${f.madeIn}` : ''}</span></button></li>)}</ul>
    : <p className={s.hint}>You have no stored {photosOnly ? 'photos' : 'files'} in Concord yet. Upload one instead.</p>;
}

export function ListingEditor({ listing, hall, onClose, onMade, onPublished, onDeleted }: {
  listing?: Listing; hall: HallState; onClose: () => void; onMade: (id: string) => void; onPublished: (id: string) => void; onDeleted: () => void;
}) {
  const start = {
    title: listing?.title ?? '', kind: listing?.kind ?? 'physical_good', description: listing?.description ?? '', tags: (listing?.tags ?? []).join(', '), stock: listing?.stockQty == null ? '' : String(listing.stockQty),
    free: (listing?.priceUsd ?? 0) === 0, price: listing?.priceUsd ? String(listing.priceUsd) : '', images: listing?.images ?? [], files: listing?.files ?? [], profile: listing?.shippingProfileId ?? '',
  };
  const [f, setF] = useState(start);
  const [base, setBase] = useState(JSON.stringify(start));
  const [options, setOptions] = useState<Option[]>([]);
  const [optBase, setOptBase] = useState('[]');
  const [pick, setPick] = useState<'' | 'photo' | 'file'>('');
  const [ideas, setIdeas] = useState<Ideas | null>(null);
  const [thinking, setThinking] = useState(false);
  const [sure, setSure] = useState(false);
  const { act, busy } = hall;
  const live = listing?.status === 'published', digital = isDigital(f.kind), posted = isPosted(f.kind);
  const dirty = JSON.stringify(f) !== base || JSON.stringify(options) !== optBase;

  const id = listing?.id;
  useEffect(() => {
    if (!id) return;
    ask<{ variations: Option[] }>('variations-list', { listingId: id }).then((r) => { setOptions(r.variations); setOptBase(JSON.stringify(r.variations)); }, () => undefined);
  }, [id]);

  const tags = f.tags.split(',').map((t) => t.trim()).filter(Boolean);
  const checks = [
    { ok: Boolean(f.title.trim()), text: 'A name', must: true },
    ...(digital ? [{ ok: f.files.length > 0, text: 'The file people receive', must: f.free }] : []),
    { ok: f.free || Number(f.price) > 0, text: 'Free, or your price', must: true },
    { ok: f.description.trim().length >= 60, text: 'A description that says what arrives', must: false },
    { ok: f.images.length > 0, text: 'At least one photo', must: false },
    ...(posted ? [{ ok: Boolean(f.profile), text: 'How it is sent', must: false }] : []),
  ];
  const blocked = checks.some((c) => c.must && !c.ok);

  async function save(): Promise<string> {
    const body = { title: f.title.trim(), kind: f.kind, description: f.description, tags, stockQty: f.stock === '' ? null : Number(f.stock), priceUsd: f.free ? 0 : Number(f.price), images: f.images, files: f.files.map((x) => ({ dtuId: x.dtuId })), shippingProfileId: f.profile };
    if (!f.free && !(Number(f.price) > 0)) throw new Error('Give it a price, or tick Free.');
    const r = await ask<{ listing: Listing }>(id ? 'listings-update' : 'listings-create', { id, ...body });
    setBase(JSON.stringify(f));
    if (JSON.stringify(options) !== optBase) {
      const v = await ask<{ variations: Option[] }>('variations-set', { listingId: r.listing.id, variations: options.filter((o) => o.optionValue.trim()) });
      setOptions(v.variations); setOptBase(JSON.stringify(v.variations));
    }
    return r.listing.id;
  }
  const keep = async () => { let made = ''; if (await act(async () => { made = await save(); return live ? 'Saved. The shelf shows it now.' : 'Saved in the back room. Nobody else can see it yet.'; }) && !id) onMade(made); };
  const publish = async () => { let made = ''; if (await act(async () => { made = id && !dirty ? id : await save(); await ask('listings-publish', { id: made }); return `${f.title.trim()} is on the shelf.`; })) onPublished(made); else if (made && !id) onMade(made); };
  const add = (file: File, to: 'photo' | 'file') => act(async () => {
    const up = await upload(file);
    setF((v) => (to === 'photo' ? { ...v, images: [...v.images, PHOTO + up.dtuId].slice(0, 10) } : { ...v, files: [...v.files, up].slice(0, 10) }));
    return `${file.name} is stored. Save the listing to keep it there.`;
  });
  const look = async () => {
    setThinking(true);
    await act(async () => { const at = id && !dirty ? id : await save(); setIdeas(await ask<Ideas>('ai-optimize-listing', { id: at })); if (!id) onMade(at); return ''; });
    setThinking(false);
  };
  const setOption = (i: number, part: Partial<Option>) => setOptions(options.map((o, j) => (j === i ? { ...o, ...part } : o)));
  const optionName = options[0]?.optionName ?? '';

  return (
    <form className={`${s.pane} ${s.editor}`} aria-label={id ? `Edit ${listing?.title}` : 'New listing'} onSubmit={(e) => { e.preventDefault(); void keep(); }}>
      <header className={s.head}><h2>{id ? f.title || 'Untitled' : 'New listing'}</h2><button type="button" className={s.close} aria-label="Close" onClick={onClose}>×</button></header>
      <div className={s.editorBody}>
        {listing?.held && <p className={s.note} role="note"><b>Nobody can see this listing.</b> {listing.held}</p>}
        <label>What is it called<input value={f.title} maxLength={140} onChange={(e) => setF({ ...f, title: e.target.value })} required /></label>
        <div className={s.pair}>
          <label>Kind<select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>{Object.entries(KINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
          {!digital && options.length === 0 && <label className={s.short}>In stock<input type="number" min={0} step={1} value={f.stock} onChange={(e) => setF({ ...f, stock: e.target.value })} placeholder="Not counted" /></label>}
        </div>
        <div className={s.row}><label className={s.check}><input type="checkbox" checked={f.free} onChange={(e) => setF({ ...f, free: e.target.checked })} />Free</label>
          {!f.free && <label className={s.priceBox}>Your price, for when purchases open<input type="number" min={0} step="0.01" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} /></label>}</div>

        <section><h3>Photos</h3>
          <ul className={s.photos}>{f.images.map((src, i) => <li key={src}><Picture src={src} kind={f.kind} title={f.title} /><span>{i > 0 && <button type="button" aria-label={`Make photo ${i + 1} the first`} onClick={() => setF({ ...f, images: [src, ...f.images.filter((x) => x !== src)] })}>First</button>}<button type="button" aria-label={`Remove photo ${i + 1}`} onClick={() => setF({ ...f, images: f.images.filter((x) => x !== src) })}>Remove</button></span></li>)}</ul>
          {f.images.length < 10 && <div className={s.row}><label className={`${s.quiet} ${s.fileButton}`}>Add a photo<input type="file" accept="image/png,image/jpeg,image/webp" disabled={busy} onChange={(e) => { const x = e.target.files?.[0]; e.target.value = ''; if (x) void add(x, 'photo'); }} /></label><button type="button" className={s.link} aria-expanded={pick === 'photo'} onClick={() => setPick(pick === 'photo' ? '' : 'photo')}>Choose from my files</button></div>}
          {pick === 'photo' && <MyFiles photosOnly onPick={(x) => { setF({ ...f, images: [...new Set([...f.images, PHOTO + x.dtuId])].slice(0, 10) }); setPick(''); }} />}</section>

        {digital && <section><h3>What people receive</h3>
          <ul className={s.lines}>{f.files.map((x) => <li key={x.dtuId}><span>{x.name} <span className={s.hint}>{size(x.sizeBytes)}</span></span><button type="button" className={s.link} onClick={() => setF({ ...f, files: f.files.filter((y) => y.dtuId !== x.dtuId) })}>Remove</button></li>)}</ul>
          <div className={s.row}><label className={`${s.quiet} ${s.fileButton}`}>Add a file<input type="file" disabled={busy} onChange={(e) => { const x = e.target.files?.[0]; e.target.value = ''; if (x) void add(x, 'file'); }} /></label><button type="button" className={s.link} aria-expanded={pick === 'file'} onClick={() => setPick(pick === 'file' ? '' : 'file')}>Choose from my files</button></div>
          {pick === 'file' && <MyFiles onPick={(x) => { if (!f.files.some((y) => y.dtuId === x.dtuId)) setF({ ...f, files: [...f.files, { dtuId: x.dtuId, name: x.name, type: x.type, sizeBytes: x.sizeBytes }] }); setPick(''); }} />}
          <p className={s.hint}>Shoppers see the file’s name and size. Only someone who gets it can open it.</p></section>}

        <label>Describe it<textarea rows={5} value={f.description} maxLength={5000} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder="What it is, how it is made, its size, what arrives" /></label>
        <label>Words people might search for<input value={f.tags} onChange={(e) => setF({ ...f, tags: e.target.value })} placeholder="stoneware, blue, breakfast" /><span className={s.hint}>{tags.length} of 13, with commas between</span></label>

        {!digital && <section><div className={s.head}><h3>Options</h3><button type="button" className={s.link} onClick={() => setOptions([...options, { optionName: optionName || 'Colour', optionValue: '', stockQty: null }])}>Add an option</button></div>
          {options.length > 0 && <><label>What they choose<input value={optionName} onChange={(e) => setOptions(options.map((o) => ({ ...o, optionName: e.target.value })))} /></label>
            {options.map((o, i) => <div key={o.id ?? `n${i}`} className={s.pair}><label>{optionName || 'Option'} {i + 1}<input value={o.optionValue} onChange={(e) => setOption(i, { optionValue: e.target.value })} /></label><label className={s.short}>In stock<input type="number" min={0} value={o.stockQty ?? ''} placeholder="Not counted" onChange={(e) => setOption(i, { stockQty: e.target.value === '' ? null : Number(e.target.value) })} /></label><button type="button" className={s.close} aria-label={`Remove ${o.optionValue || `option ${i + 1}`}`} onClick={() => setOptions(options.filter((_, j) => j !== i))}>×</button></div>)}</>}</section>}
        {posted && (hall.dispatch.length ? <label>How it is sent<select value={f.profile} onChange={(e) => setF({ ...f, profile: e.target.value })}><option value="">Not said yet</option>{hall.dispatch.map((d) => <option key={d.id} value={d.id}>{d.name}, {d.processingDaysMin} to {plural(d.processingDaysMax, 'day')}</option>)}</select></label> : <p className={s.hint}>Add a sending profile in My shop to show how soon you post things.</p>)}

        <section className={s.ready}><h3>{blocked ? 'Before it can go on the shelf' : live ? 'On the shelf' : 'Ready for the shelf'}</h3><ul>{checks.map((c) => <li key={c.text} data-ok={c.ok || undefined}>{c.text}{!c.ok && !c.must ? <span className={s.hint}> (helps, not needed)</span> : null}</li>)}</ul>
          {f.title.trim() && <button type="button" className={s.link} disabled={thinking || busy} onClick={() => void look()}>{thinking ? 'Reading it…' : 'Suggest improvements'}</button>}
          {ideas && <div className={s.ideas}>
            {ideas.issues.map((x) => <p key={x}>{x}</p>)}
            {ideas.suggestedTitle && ideas.suggestedTitle !== f.title && <p><b>Name:</b> {ideas.suggestedTitle} <button type="button" className={s.link} onClick={() => setF({ ...f, title: ideas.suggestedTitle! })}>Use</button></p>}
            {ideas.suggestedDescription && <p><b>Description:</b> {ideas.suggestedDescription} <button type="button" className={s.link} onClick={() => setF({ ...f, description: ideas.suggestedDescription! })}>Use</button></p>}
            {(ideas.suggestedTags?.length ?? 0) > 0 && <p><b>Search words:</b> {ideas.suggestedTags!.join(', ')} <button type="button" className={s.link} onClick={() => setF({ ...f, tags: ideas.suggestedTags!.join(', ') })}>Use</button></p>}
            {(ideas.suggestedTitle || ideas.suggestedDescription) && <p className={s.hint}>Written by AI from what you typed. Check that every word is true before you use it.</p>}
          </div>}</section>
        {id && <div className={s.row}>{live && <button type="button" className={s.quiet} disabled={busy} onClick={() => void act(async () => { await ask('listings-unpublish', { id }); return `${listing!.title} is in the back room.`; })}>Take off the shelf</button>}
          <button type="button" className={s.link} disabled={busy} onClick={() => { if (!sure) { setSure(true); return; } void act(async () => { await ask('listings-delete', { id }); return `Deleted ${listing!.title}. Orders for it are kept.`; }).then((ok) => { if (ok) onDeleted(); }); }}>{sure ? 'Yes, delete it for good' : 'Delete'}</button></div>}
      </div>
      <footer className={s.editorFoot}>{live ? <button className={s.go} disabled={busy || !dirty}>{dirty ? 'Save changes' : 'Saved'}</button> : <><button type="button" className={s.go} disabled={busy || blocked} onClick={() => void publish()}>Publish listing</button><button className={s.quiet} disabled={busy || !dirty || !f.title.trim()}>{id && !dirty ? 'Draft saved' : 'Save draft'}</button></>}</footer>
    </form>
  );
}
