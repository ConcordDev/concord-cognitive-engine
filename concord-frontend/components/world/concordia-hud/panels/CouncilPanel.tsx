'use client';
import { useEffect, useState } from 'react';
import { macro, readActiveWorldId } from './_macro';

type Session = { id: string; realm_id: string; season_id: number; year: number };
type Petition = { id: string; topic: string; resolution: string | null };
type Realm = { id: string; name: string; founded?: boolean };

export function CouncilPanel() {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [realms, setRealms] = useState<Realm[]>([]);
  const [activeSession, setActiveSession] = useState<string | null>(null);
  const [petitions, setPetitions] = useState<Petition[]>([]);
  const [realmId, setRealmId] = useState('');
  const [topic, setTopic] = useState('');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);

  const showPetitions = async (sessionId: string) => {
    setActiveSession(sessionId);
    const r = await macro('realm_council', 'list_petitions', { sessionId });
    setPetitions(r?.petitions || []);
  };
  useEffect(() => {
    void (async () => {
      const [open, all] = await Promise.all([
        macro('realm_council', 'open_sessions'),
        macro('kingdoms', 'list', { worldId: readActiveWorldId() }),
      ]);
      setSessions(open?.sessions || []);
      // Kingdoms players founded have no council.
      const withCouncil: Realm[] = (all?.kingdoms || []).filter((k: Realm) => !k.founded);
      setRealms(withCouncil);
      setRealmId(withCouncil[0]?.id || '');
    })();
  }, []);

  const realmName = (id: string) => realms.find((x) => x.id === id)?.name || id;
  const file = async () => {
    if (!topic.trim() || !realmId || busy) return;
    setBusy(true);
    setNote(null);
    const r = await macro('realm_council', 'submit_petition', { realmId, topic: topic.trim() });
    setBusy(false);
    if (!r?.ok) {
      setNote({ ok: false, text: r?.reason === 'no_user' ? 'Sign in to file a petition.' : "That petition wasn't filed. Try again." });
      return;
    }
    setTopic('');
    setNote({ ok: true, text: r.waiting ? `Filed. The council of ${realmName(realmId)} will open a session to hear it.` : `Filed. The council of ${realmName(realmId)} is in session now.` });
    await showPetitions(r.sessionId);
  };

  return (
    <div className="text-sm">
      <h3 className="text-xs uppercase tracking-wider text-zinc-400 mb-2">Open sessions</h3>
      {sessions.length === 0 ? <p className="text-zinc-400 text-xs mb-3">No council is in session. One sits when somebody files a petition.</p> : (
        <ul className="space-y-1 mb-3">
          {sessions.map((s) => (
            <li key={s.id}>
              <button type="button" aria-pressed={activeSession === s.id} onClick={() => void showPetitions(s.id)} className={`w-full text-left text-xs border rounded p-2 ${activeSession === s.id ? 'bg-amber-950/50 border-amber-700' : 'bg-zinc-900/50 border-zinc-800 hover:border-zinc-600'}`}>
                <span className="text-zinc-200">{realmName(s.realm_id)}</span>
                <span className="ml-2 text-zinc-400">season {s.season_id} · year {s.year}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {activeSession && (
        <>
          <h3 className="text-xs uppercase tracking-wider text-zinc-400 mb-2">Petitions ({petitions.length})</h3>
          {petitions.length === 0 ? <p className="text-zinc-400 text-xs mb-3">None yet.</p> : (
            <ul className="space-y-1 mb-3">
              {petitions.map((p) => (
                <li key={p.id} className="text-xs bg-zinc-900/50 border border-zinc-800 rounded p-2">
                  <span className="text-zinc-200">{p.topic}</span>
                  {p.resolution && <span className="ml-2 text-amber-300/80">{p.resolution}</span>}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      <h3 className="text-xs uppercase tracking-wider text-zinc-400 mb-2">File a petition</h3>
      {realms.length === 0 ? <p className="text-zinc-400 text-xs">This world has no realm with a council.</p> : (
        <form onSubmit={(e) => { e.preventDefault(); void file(); }} className="space-y-2">
          <select value={realmId} onChange={(e) => setRealmId(e.target.value)} aria-label="Realm to petition" className="w-full bg-zinc-800 border border-zinc-700 text-zinc-100 rounded px-2 py-1 text-xs">
            {realms.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
          <div className="flex gap-2">
            <input value={topic} onChange={(e) => setTopic(e.target.value)} aria-label="Petition topic" placeholder="What are you asking for?" maxLength={200} className="bg-zinc-800 border border-zinc-700 text-zinc-100 rounded px-2 py-1 text-xs flex-1 min-w-0" />
            <button type="submit" disabled={busy || !topic.trim()} className="text-xs px-2 py-1 rounded bg-amber-700 hover:bg-amber-600 text-white disabled:opacity-50">{busy ? 'Filing…' : 'File'}</button>
          </div>
        </form>
      )}
      {note && <p role="status" className={`text-xs mt-2 ${note.ok ? 'text-amber-300' : 'text-red-300'}`}>{note.text}</p>}
    </div>
  );
}
