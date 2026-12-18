'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api/client';

const NOTE_TYPES: Array<{ id: string; label: string }> = [
  { id: 'follow', label: 'Someone follows me' },
  { id: 'follow_request', label: 'Someone asks to follow me' },
  { id: 'like', label: 'Someone likes my post' },
  { id: 'comment', label: 'Someone replies to me' },
  { id: 'mention', label: 'Someone mentions me' },
  { id: 'share', label: 'Someone shares my post' },
  { id: 'repost', label: 'Someone reposts my post' },
  { id: 'dm', label: 'I get a message' },
  { id: 'message_request', label: 'Someone I do not follow messages me' },
];

/** Interests, who can DM, read receipts, and which notifications to keep. */
export function SocialPreferencesForm() {
  const [topics, setTopics] = useState<string[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [dmPolicy, setDmPolicy] = useState<'everyone' | 'followers' | 'nobody'>('followers');
  const [readReceipts, setReadReceipts] = useState(true);
  const [notes, setNotes] = useState<Record<string, boolean>>({
    follow: true, follow_request: true, like: true, comment: true, mention: true, share: true, repost: true, dm: true, message_request: true,
  });
  const [privateAccount, setPrivateAccount] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [keywordMutes, setKeywordMutes] = useState<string[]>([]);
  const [muteDraft, setMuteDraft] = useState('');
  const [showSensitive, setShowSensitive] = useState(false);

  // Show what is saved, so pressing Save never overwrites a setting nobody touched.
  useEffect(() => {
    let cancel = false;
    void api.get('/api/social/preferences')
      .then((res) => {
        if (cancel || res.data?.ok === false) return;
        const d = res.data || {};
        if (d.dmPolicy) setDmPolicy(d.dmPolicy);
        if (typeof d.readReceipts === 'boolean') setReadReceipts(d.readReceipts);
        if (Array.isArray(d.interests)) setPicked(d.interests);
        if (d.notificationTypes && typeof d.notificationTypes === 'object') {
          setNotes((current) => ({ ...current, ...d.notificationTypes }));
        }
        if (Array.isArray(d.keywordMutes)) setKeywordMutes(d.keywordMutes);
        if (typeof d.showSensitive === 'boolean') setShowSensitive(d.showSensitive);
        if (typeof d.privateAccount === 'boolean') setPrivateAccount(d.privateAccount);
      })
      .catch(() => { /* leave the defaults; Save stays available */ });
    return () => { cancel = true; };
  }, []);

  useEffect(() => {
    let cancel = false;
    void api.get<{ topics?: Array<{ tag?: string }> }>('/api/social/topics/trending')
      .then((res) => {
        if (cancel) return;
        const tags = (res.data?.topics || [])
          .map((row) => String(row.tag || '').replace(/^#/, '').trim().toLowerCase())
          .filter(Boolean);
        setTopics([...new Set(tags)].slice(0, 12));
      })
      .catch(() => { if (!cancel) setTopics([]); });
    return () => { cancel = true; };
  }, []);

  function toggleTopic(tag: string) {
    setPicked((current) => current.includes(tag) ? current.filter((t) => t !== tag) : [...current, tag]);
  }

  async function save() {
    setMessage(null);
    try {
      const res = await api.post('/api/social/preferences', {
        interests: picked,
        dmPolicy,
        readReceipts,
        notificationTypes: notes,
        keywordMutes,
        showSensitive,
        privateAccount,
      });
      if (res.data?.ok === false) {
        setMessage(res.data.error || 'Could not save settings.');
        return;
      }
      const saved = (res.data?.interests || picked) as string[];
      setPicked(saved);
      setMessage(saved.length ? `Saved topics: ${saved.join(', ')}` : 'Settings saved.');
    } catch {
      setMessage('Could not save settings.');
    }
  }

  return (
    <section className="rounded-2xl border border-white/10 bg-[#111] p-3 text-sm">
      <h2 className="mb-2 text-xs text-zinc-400">Interests and privacy</h2>
      {topics.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1">
          {topics.map((tag) => (
            <button
              key={tag}
              type="button"
              aria-pressed={picked.includes(tag)}
              onClick={() => toggleTopic(tag)}
              className={`rounded-full px-2 py-0.5 text-xs ${picked.includes(tag) ? 'bg-teal-400 text-black' : 'bg-white/5 text-zinc-300'}`}
            >
              #{tag}
            </button>
          ))}
        </div>
      )}
      <label className="mb-2 flex items-start gap-2 text-xs text-zinc-300">
        <input
          type="checkbox"
          checked={privateAccount}
          onChange={(e) => setPrivateAccount(e.target.checked)}
          aria-label="Private account"
        />
        <span>
          Private account
          <span className="block text-[11px] text-zinc-500">
            Only people you approve can follow you and see your posts.
          </span>
        </span>
      </label>
      <label className="mb-2 block text-xs text-zinc-400">
        Who can message me
        <select
          aria-label="Who can message me"
          value={dmPolicy}
          onChange={(e) => setDmPolicy(e.target.value as 'everyone' | 'followers' | 'nobody')}
          className="mt-1 block w-full rounded bg-zinc-900 px-2 py-1 text-zinc-100"
        >
          <option value="everyone">Everyone</option>
          <option value="followers">People I follow</option>
          <option value="nobody">Nobody</option>
        </select>
      </label>
      <label className="mb-2 flex items-center gap-2 text-xs text-zinc-300">
        <input
          type="checkbox"
          checked={readReceipts}
          onChange={(e) => setReadReceipts(e.target.checked)}
        />
        Send read receipts
      </label>
      <fieldset className="mb-2">
        <legend className="mb-1 text-xs text-zinc-400">Notifications</legend>
        {NOTE_TYPES.map((type) => (
          <label key={type.id} className="mb-1 flex items-center gap-2 text-xs text-zinc-300">
            <input
              type="checkbox"
              checked={notes[type.id] !== false}
              onChange={(e) => setNotes((current) => ({ ...current, [type.id]: e.target.checked }))}
            />
            {type.label}
          </label>
        ))}
      </fieldset>
      <label className="mb-2 block text-xs text-zinc-400">
        Default feed
        <select
          aria-label="Default feed"
          className="mt-1 block w-full rounded bg-zinc-900 px-2 py-1 text-zinc-100"
          defaultValue="following"
          onChange={(e) => {
            void api.post('/api/social/feed/preference', { feedDefault: e.target.value }).then((res) => {
              setMessage(res.data?.ok === false ? (res.data.error || 'Could not save the default feed.') : 'Default feed saved.');
            }).catch(() => setMessage('Could not save the default feed.'));
          }}
        >
          <option value="following">Following</option>
          <option value="forYou">For You</option>
        </select>
      </label>
      <label className="mb-2 block text-xs text-zinc-400">
        Mute a word or hashtag
        <span className="mt-1 flex gap-1">
          <input
            aria-label="Mute a word or hashtag"
            value={muteDraft}
            onChange={(e) => setMuteDraft(e.target.value.slice(0, 40))}
            className="flex-1 rounded bg-zinc-900 px-2 py-1 text-zinc-100"
          />
          <button
            type="button"
            onClick={() => {
              const word = muteDraft.trim().toLowerCase();
              if (!word) return;
              setKeywordMutes((current) => current.includes(word) ? current : [...current, word]);
              setMuteDraft('');
            }}
            className="rounded bg-white/10 px-2 py-1 text-zinc-100"
          >
            Mute
          </button>
        </span>
      </label>
      {keywordMutes.length > 0 && (
        <ul className="mb-2 flex flex-wrap gap-1">
          {keywordMutes.map((word) => (
            <li key={word}>
              <button
                type="button"
                onClick={() => setKeywordMutes((current) => current.filter((item) => item !== word))}
                className="rounded-full bg-white/5 px-2 py-0.5 text-[11px] text-zinc-300"
              >
                {word} ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <label className="mb-2 flex items-center gap-2 text-xs text-zinc-300">
        <input
          type="checkbox"
          checked={showSensitive}
          onChange={(e) => setShowSensitive(e.target.checked)}
        />
        Show sensitive media
      </label>
      <button type="button" onClick={() => void save()} className="rounded bg-teal-400 px-3 py-1 text-xs font-medium text-black">
        Save settings
      </button>
      {message && <p className="mt-2 text-[11px] text-zinc-400">{message}</p>}
    </section>
  );
}
