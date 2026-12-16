'use client';

/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * PersonaDetailPanel — full persona view: chat preview, usage/popularity
 * stats, version history, ratings + reviews, portrait regeneration. Wires
 * personas.get / stats / versions / rate / install / publish / regenerate_portrait.
 */

import { useEffect, useState } from 'react';
import { ChartKit } from '@/components/viz';
import { PersonaChat } from './PersonaChat';
import { runPersona } from './persona-envelope';
import { SaveAsDtuButton } from '@/components/dtu/SaveAsDtuButton';
import type { PersonaDetail } from './PersonaEditor';

interface Review { userId: string; stars: number; review: string; at: number }
interface VersionRow { version: number; changelog: string; contentHash: string; at: number }
interface StatRow {
  installCount: number; chatCount: number; version: number;
  rating: number; ratingCount: number;
  distribution: Array<{ stars: number; count: number }>;
  published: boolean; isAuthor: boolean;
}

export function PersonaDetailPanel({
  personaId,
  onEdit,
  onChanged,
  onClose,
}: {
  personaId: string;
  onEdit: (p: PersonaDetail) => void;
  onChanged: () => void;
  onClose: () => void;
}) {
  const [persona, setPersona] = useState<PersonaDetail | null>(null);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [stats, setStats] = useState<StatRow | null>(null);
  const [versions, setVersions] = useState<VersionRow[]>([]);
  const [tab, setTab] = useState<'chat' | 'stats' | 'versions' | 'reviews'>('chat');
  const [stars, setStars] = useState(5);
  const [publishArm, setPublishArm] = useState(false);
  const [unpublishArm, setUnpublishArm] = useState(false);
  const [review, setReview] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    const [g, s, v] = await Promise.all([
      runPersona('get', { personaId }),
      runPersona('stats', { personaId }),
      runPersona('versions', { personaId }),
    ]);
    if (g.ok) {
      const res = g.data as any;
      setPersona(res.persona as PersonaDetail);
      setReviews((res.reviews || []) as Review[]);
    }
    if (s.ok) setStats(s.data as StatRow);
    if (v.ok) setVersions(((v.data as any)?.versions || []) as VersionRow[]);
    setLoading(false);
  };

  useEffect(() => {
    setLoading(true);
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [personaId]);

  const flash = (t: string) => { setMsg(t); window.setTimeout(() => setMsg(null), 3500); };

  const togglePublish = async () => {
    if (!persona) return;
    // Both directions state their terms BEFORE the act: the first click
    // arms with the terms in words; the second confirms. Publishing
    // discloses the listing; unpublishing discloses the withdrawal
    // (FIX-personas-017 — unpublish previously fired in one click).
    if (!persona.published && !publishArm) {
      setPublishArm(true);
      return;
    }
    if (persona.published && !unpublishArm) {
      setUnpublishArm(true);
      return;
    }
    const r = await runPersona('publish', {
      personaId, published: !persona.published,
    });
    setPublishArm(false);
    setUnpublishArm(false);
    if (r.ok) {
      flash((r.data as any)?.published ? 'Published to marketplace' : 'Unpublished');
      await load();
      onChanged();
    } else flash(`Failed: ${r.error}`);
  };

  const doRemix = async () => {
    if (!persona) return;
    // A remix is a fork under the remixing author: the source's authored
    // fields seed a NEW persona they own (v1, its own history), named as
    // a remix of the source. The source is untouched.
    const r = await runPersona('create', {
      name: `${persona.name} (remix)`,
      tagline: persona.tagline,
      personality: persona.personality || '',
      voice: persona.voice || 'warm',
      greeting: persona.greeting,
      category: persona.category,
      tags: persona.tags,
      exampleDialogue: persona.exampleDialogue || [],
    });
    if (r.ok) {
      flash(`Remix created — "${persona.name} (remix)" is in your My Personas, yours to edit.`);
      onChanged();
    } else flash(`Failed: ${r.error}`);
  };

  const doInstall = async () => {
    const r = await runPersona('install', { personaId });
    if (r.ok) {
      flash(`Installed (v${(r.data as any)?.version})`);
      await load();
      onChanged();
    } else flash(`Failed: ${r.error}`);
  };

  const submitRate = async () => {
    const r = await runPersona('rate', { personaId, stars, review });
    if (r.ok) {
      flash('Rating submitted');
      setReview('');
      await load();
    } else flash(`Failed: ${r.error}`);
  };

  const regenPortrait = async () => {
    const r = await runPersona('regenerate_portrait', { personaId });
    if (r.ok) { flash('Portrait regenerated'); await load(); }
    else flash(`Failed: ${r.error}`);
  };

  const uploadPortrait = (file: File) => {
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUri = String(reader.result || '');
      const r = await runPersona('regenerate_portrait', { personaId, dataUri });
      if (r.ok) { flash('Portrait uploaded'); await load(); }
      else flash(`Failed: ${r.error}`);
    };
    reader.readAsDataURL(file);
  };

  if (loading) return <div className="text-zinc-400 py-8 text-center">Loading persona…</div>;
  if (!persona) return <div className="text-red-300 py-8 text-center">Persona not found or not visible.</div>;

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={persona.portrait} alt={persona.name} className="h-20 w-20 rounded-xl flex-shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-lg font-bold text-zinc-100">{persona.name}</h2>
            <span className="text-[10px] uppercase tracking-wider text-purple-300 bg-purple-950/60 rounded px-1.5 py-0.5">
              v{persona.version}
            </span>
            {persona.published
              ? <span className="text-[10px] text-emerald-300 bg-emerald-950/60 rounded px-1.5 py-0.5">published</span>
              : <span className="text-[10px] text-zinc-400 bg-zinc-800 rounded px-1.5 py-0.5">draft</span>}
          </div>
          {persona.tagline && <p className="text-sm text-zinc-400">{persona.tagline}</p>}
          {/* PS-F1: the detail never displayed the entered voice or
              category, though both are collected at create, persist,
              and ride the remix/save paths — the header now shows
              them beside the other identity facts. */}
          <p className="mt-1 text-xs text-zinc-400">
            Voice: <span className="text-zinc-200">{persona.voice || 'warm'}</span>
            {persona.category && <> · Category: <span className="text-zinc-200">{persona.category}</span></>}
          </p>
          <p className="mt-1 text-xs text-zinc-400">
            ★ {persona.rating || '—'} ({persona.ratingCount}) · {persona.installCount} installs · {persona.chatCount} chats
          </p>
          <div className="mt-1 flex flex-wrap gap-1">
            {persona.tags.map((t) => (
              <span key={t} className="text-[10px] text-cyan-300 bg-cyan-950/40 rounded px-1.5 py-0.5">#{t}</span>
            ))}
          </div>
        </div>
        <button
          type="button" onClick={onClose}
          className="text-zinc-400 hover:text-zinc-300 text-sm"
        >✕</button>
      </div>

      {persona.personality && (
        <p className="text-xs text-zinc-400 bg-zinc-900/60 rounded-lg p-2 border border-zinc-800">
          {persona.personality}
        </p>
      )}

      {msg && (
        <div className="bg-purple-950/50 border border-purple-700/50 text-purple-200 px-3 py-2 rounded-lg text-sm">
          {msg}
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {persona.isAuthor && (
          <>
            <button
              type="button" onClick={() => onEdit(persona)}
              className="text-xs px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200"
            >Edit</button>
            <SaveAsDtuButton
              apiSource="persona"
              title={`${persona.name} — persona`}
              content={[persona.tagline, persona.personality, persona.greeting].filter(Boolean).join('\n\n')}
              extraTags={['personas', persona.category].filter(Boolean)}
              rawData={{ id: persona.id, name: persona.name, tagline: persona.tagline, personality: persona.personality, greeting: persona.greeting, voice: persona.voice }}
            />
            <button
              type="button" onClick={togglePublish}
              className="text-xs px-3 py-1.5 rounded-lg bg-emerald-800 hover:bg-emerald-700 text-emerald-100"
            >{persona.published ? (unpublishArm ? 'Confirm unpublish' : 'Unpublish') : publishArm ? 'Confirm publish' : 'Publish'}</button>
            {publishArm && !persona.published && (
              <>
                <span className="text-[11px] text-zinc-300 self-center">
                  Publishing lists this persona in the marketplace, where anyone can find, install, rate, and remix it.
                </span>
                <button
                  type="button" onClick={() => setPublishArm(false)}
                  className="text-xs px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200"
                >Keep private</button>
              </>
            )}
            {unpublishArm && persona.published && (
              <>
                <span className="text-[11px] text-zinc-300 self-center">
                  Unpublishing removes this persona from the marketplace. Existing installs keep their copy; the listing, discovery, and new installs stop.
                </span>
                <button
                  type="button" onClick={() => setUnpublishArm(false)}
                  className="text-xs px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200"
                >Keep listed</button>
              </>
            )}
            <button
              type="button" onClick={regenPortrait}
              className="text-xs px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200"
            >Regenerate portrait</button>
            <label className="text-xs px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 cursor-pointer">
              Upload portrait
              <input
                type="file" accept="image/*" className="hidden"
                onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadPortrait(f); }}
              />
            </label>
          </>
        )}
        {/* FIX-personas-016: Install was withheld from the author with
            no explanation, though personas.install accepts any actor —
            the author included (only rating excludes the author, by
            design). A published persona offers Install to everyone;
            Remix stays a non-author action. */}
        {persona.published && (
          <button
            type="button" onClick={doInstall}
            className="text-xs px-3 py-1.5 rounded-lg bg-cyan-800 hover:bg-cyan-700 text-cyan-100"
          >Install persona</button>
        )}
        {!persona.isAuthor && persona.published && (
          <button
            type="button" onClick={doRemix}
            className="text-xs px-3 py-1.5 rounded-lg bg-purple-800 hover:bg-purple-700 text-purple-100"
          >Remix</button>
        )}
      </div>

      <div className="flex gap-1 border-b border-zinc-800">
        {(['chat', 'stats', 'versions', 'reviews'] as const).map((t) => (
          <button
            key={t} type="button" onClick={() => setTab(t)}
            className={`px-3 py-1.5 text-xs capitalize ${
              tab === t
                ? 'border-b-2 border-purple-500 text-purple-200'
                : 'text-zinc-400 hover:text-zinc-300'
            }`}
          >{t}</button>
        ))}
      </div>

      {tab === 'chat' && (
        <PersonaChat personaId={persona.id} personaName={persona.name} portrait={persona.portrait} greeting={persona.greeting} />
      )}

      {tab === 'stats' && stats && (
        <div className="space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
            <Stat label="Installs" value={stats.installCount} />
            <Stat label="Chats" value={stats.chatCount} />
            <Stat label="Avg rating" value={stats.rating || 0} />
          </div>
          {stats.ratingCount > 0 ? (
            <ChartKit
              kind="bar"
              data={stats.distribution.map((d) => ({ stars: `${d.stars}★`, count: d.count }))}
              xKey="stars"
              series={[{ key: 'count', label: 'Reviews', color: '#a855f7' }]}
              height={180}
            />
          ) : (
            <p className="text-xs text-zinc-400 italic">No ratings yet.</p>
          )}
        </div>
      )}

      {tab === 'versions' && (
        <ul className="space-y-1.5">
          {versions.slice().reverse().map((v) => (
            <li key={v.version + v.contentHash} className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-2 text-xs">
              <div className="flex justify-between">
                <span className="font-semibold text-zinc-200">v{v.version}</span>
                <span className="text-zinc-400">{new Date(v.at * 1000).toLocaleDateString()}</span>
              </div>
              <div className="text-zinc-400">{v.changelog}</div>
              <div className="text-[10px] text-zinc-400 font-mono break-all">sha {v.contentHash.slice(0, 16)}…</div>
            </li>
          ))}
        </ul>
      )}

      {tab === 'reviews' && (
        <div className="space-y-3">
          {/* FIX-personas-016: the author saw only "No reviews yet"
              with no rate control and no reason. The server refuses
              author ratings by design (cannot_rate_own) — say so. */}
          {persona.isAuthor && (
            <p role="note" className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-3 text-xs text-zinc-400">
              You can&rsquo;t rate your own persona — ratings and reviews come from the people who install it.
            </p>
          )}
          {!persona.isAuthor && persona.published && (
            <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-3 space-y-2">
              <div className="flex items-center gap-1">
                {[1, 2, 3, 4, 5].map((s) => (
                  <button
                    key={s} type="button" onClick={() => setStars(s)}
                    className={`text-lg ${s <= stars ? 'text-amber-400' : 'text-zinc-700'}`}
                  >★</button>
                ))}
              </div>
              <textarea
                value={review} onChange={(e) => setReview(e.target.value)}
                rows={2} placeholder="Write a review (optional)…"
                className="w-full bg-zinc-950 border border-zinc-700 rounded-lg px-2 py-1.5 text-xs text-zinc-100"
              />
              <button
                type="button" onClick={submitRate}
                className="text-xs px-3 py-1.5 rounded-lg bg-purple-700 hover:bg-purple-600 text-white"
              >Submit rating</button>
            </div>
          )}
          {reviews.length === 0 ? (
            <p className="text-xs text-zinc-400 italic">No reviews yet.</p>
          ) : (
            <ul className="space-y-1.5">
              {reviews.map((r, i) => (
                <li key={i} className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-2 text-xs">
                  <div className="flex justify-between">
                    <span className="text-amber-400">{'★'.repeat(r.stars)}</span>
                    <span className="text-zinc-600">{new Date(r.at * 1000).toLocaleDateString()}</span>
                  </div>
                  <p className="text-zinc-300">{r.review}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-900/60 p-2 text-center">
      <div className="text-lg font-bold text-zinc-100">{value}</div>
      <div className="text-[10px] uppercase tracking-wider text-zinc-400">{label}</div>
    </div>
  );
}
