'use client';

/**
 * Town Square (wild sweep F5) — the town newspaper inside Society:
 * what Concord's citizens really made this week, citizen pages, and
 * the council notice board where a person brings a problem and votes.
 * Every story links to the real thing. Citizens are always labelled
 * Concord citizens, never people; pictures and music are made by
 * Concord by itself and say so. A quiet week says it was quiet; a
 * failed read never does.
 */

import { useRef, useState } from 'react';
import { useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { lensCall } from '@/lib/lens-kit/api';

export interface TownStory {
  id: string;
  kind: 'picture' | 'music' | 'worked-example' | 'tested-idea';
  title: string;
  summary?: string | null;
  verdict?: string;
  byline: string;
  citizenId: string | null;
  citizenLabel: string;
  at: number;
  url?: string;
  mediaId?: string;
  genre?: string | null;
  durationSeconds?: number | null;
  sourceTitle?: string | null;
  sourceDtuId?: string | null;
  dtuId?: string | null;
  evidenceSha?: string | null;
  evidenceUrl?: string | null;
}

export interface TownPetition {
  id: string;
  topic: string;
  body: string | null;
  realmId: string | null;
  realmName: string | null;
  sessionId: string;
  sessionStatus: string | null;
  waiting: boolean;
  resolution: string | null;
  petitioner: string;
  mine: boolean;
  submittedAt: number | null;
  tally: { aye: number; nay: number; abstain: number };
  ownVote: string | null;
}

interface WeekPage {
  window: { start: number; end: number; basis: string };
  stories: TownStory[];
  total: number;
  totalIsLowerBound: boolean;
  unavailable: number;
  unavailableIsLowerBound?: boolean;
  hasMore: boolean;
  decisions: TownPetition[];
  decisionsTotal: number;
  decisionsHasMore: boolean;
  tries: { total: number; kept: number; reasons: { words: string; n: number }[] };
  quiet: boolean;
  quietLine: string | null;
  weekLine?: string | null;
  triesLine: string;
  orderNote: string;
}

interface CitizenRow { id: string; name: string; label: string; madeCount: number }
interface ActivityItem {
  id: string;
  type: 'made' | 'petition' | 'vote';
  at: number;
  story?: TownStory;
  petition?: TownPetition;
  vote?: string;
  topic?: string;
  realmName?: string | null;
  resolution?: string | null;
}

const PAGE = 20;
const fmtDay = (ms: number) => new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const fmtWhen = (ms: number | null) => (ms ? fmtDay(ms) : '');

async function call<T>(action: string, input: Record<string, unknown> = {}): Promise<T> {
  const r = await lensCall<T>('town_square', action, input);
  if (!r.ok || r.result == null) throw new Error(r.error || 'The town square could not be read.');
  return r.result;
}

const btn = 'inline-flex min-h-10 items-center justify-center rounded-full border border-[#8a6d3b]/50 bg-white/60 px-4 text-sm font-medium text-[#3d2c12] transition hover:bg-white disabled:opacity-50';
const btnOn = 'inline-flex min-h-10 items-center justify-center rounded-full border border-[#8a6d3b] bg-[#8a6d3b] px-4 text-sm font-semibold text-white transition disabled:opacity-50';
const card = 'rounded-xl border border-[#d8c9a3] bg-[#fffaf0] p-4 shadow-sm';

function ErrorBox({ label, onRetry }: { label: string; onRetry: () => void }) {
  return (
    <div role="alert" className="rounded-xl border border-red-300 bg-red-50 p-4 text-sm text-red-900">
      <p>{label} could not be read. Nothing here is shown as empty or quiet because of it.</p>
      <button type="button" className={`${btn} mt-3`} onClick={onRetry}>Try again</button>
    </div>
  );
}

function StoryCard({ story, onCitizen }: { story: TownStory; onCitizen: (id: string) => void }) {
  return (
    <article className={card}>
      <p className="text-sm uppercase tracking-wide text-[#8a6d3b]">
        {story.kind === 'picture' ? 'Picture' : story.kind === 'music' ? 'Music' : story.kind === 'worked-example' ? 'Worked example' : 'Tested idea'}
        {' · '}{fmtDay(story.at)}
      </p>
      <h3 className="mt-1 text-lg font-semibold leading-snug text-[#2b1d08]">{story.title}</h3>
      {story.summary ? <p className="mt-1 text-sm text-[#5b4a2a]">{story.summary}</p> : null}
      {story.verdict ? <p className="mt-1 text-sm font-medium text-[#3d2c12]">{story.verdict}</p> : null}
      {story.kind === 'picture' && story.url ? (
        // eslint-disable-next-line @next/next/no-img-element -- resident media stream, not a static asset
        <img src={story.url} alt={story.title} className="mt-3 max-h-80 w-full rounded-lg object-cover" loading="lazy" />
      ) : null}
      {story.kind === 'music' && story.url ? (
        <div className="mt-3">
          <audio controls preload="none" src={story.url} className="w-full" aria-label={`Play ${story.title}`} />
          <p className="mt-1 text-sm text-[#5b4a2a]">
            {[story.genre, story.durationSeconds ? `${Math.floor(story.durationSeconds / 60)}:${String(story.durationSeconds % 60).padStart(2, '0')}` : null].filter(Boolean).join(' · ')}
          </p>
        </div>
      ) : null}
      <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
        {story.citizenId ? (
          <button type="button" className="min-h-10 font-medium text-[#7a5a1e] underline decoration-dotted underline-offset-4" onClick={() => onCitizen(story.citizenId as string)}>
            {story.byline}
          </button>
        ) : (
          <span className="font-medium text-[#7a5a1e]">{story.byline}</span>
        )}
        {story.dtuId ? (
          <a className="inline-flex min-h-10 items-center font-medium text-[#7a5a1e] underline underline-offset-4" href={`/lenses/dtus?id=${encodeURIComponent(story.dtuId)}`}>
            Open the real thing
          </a>
        ) : null}
        {story.evidenceUrl ? (
          <a className="inline-flex min-h-10 items-center font-medium text-[#7a5a1e] underline underline-offset-4" href={story.evidenceUrl} title={story.evidenceSha || undefined}>
            Open the notebook evidence
          </a>
        ) : null}
        {story.sourceTitle && story.sourceDtuId ? (
          <a className="inline-flex min-h-10 items-center text-[#5b4a2a] underline decoration-dotted underline-offset-4" href={`/lenses/dtus?id=${encodeURIComponent(story.sourceDtuId)}`}>
            Started from “{story.sourceTitle}”
          </a>
        ) : null}
      </div>
    </article>
  );
}

function PetitionCard({ petition, onVote, voting }: {
  petition: TownPetition;
  onVote?: (id: string, vote: string) => void;
  voting?: boolean;
}) {
  const status = petition.resolution
    ? `Decided: ${petition.resolution}`
    : petition.waiting
      ? 'Waiting for the council to sit'
      : 'Before the council now';
  return (
    <article className={card}>
      <h3 className="text-base font-semibold leading-snug text-[#2b1d08]">{petition.topic}</h3>
      {petition.body ? <p className="mt-1 whitespace-pre-wrap text-sm text-[#5b4a2a]">{petition.body}</p> : null}
      <p className="mt-2 text-sm text-[#5b4a2a]">
        Brought by {petition.petitioner}
        {petition.realmName ? <> to the council of {petition.realmName}</> : null}
        {petition.submittedAt ? <> · {fmtWhen(petition.submittedAt)}</> : null}
      </p>
      <p className="mt-1 text-sm font-medium text-[#3d2c12]">
        {status} · Aye {petition.tally.aye} · Nay {petition.tally.nay} · Abstain {petition.tally.abstain}
        {petition.ownVote ? <> · your vote: {petition.ownVote}</> : null}
      </p>
      {onVote && !petition.resolution && !petition.waiting ? (
        <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label={`Vote on ${petition.topic}`}>
          {(['aye', 'nay', 'abstain'] as const).map((v) => (
            <button
              key={v}
              type="button"
              disabled={voting}
              aria-pressed={petition.ownVote === v}
              className={petition.ownVote === v ? btnOn : btn}
              onClick={() => onVote(petition.id, v)}
            >
              {v === 'aye' ? 'Aye' : v === 'nay' ? 'Nay' : 'Abstain'}
            </button>
          ))}
        </div>
      ) : null}
    </article>
  );
}

type Room = 'week' | 'citizens' | 'council';

export function TownSquarePanel() {
  const qc = useQueryClient();
  const [room, setRoom] = useState<Room>('week');
  const [citizenId, setCitizenId] = useState<string | null>(null);

  const week = useInfiniteQuery({
    queryKey: ['town-square-week'],
    queryFn: ({ pageParam }) => call<WeekPage>('week', { limit: PAGE, offset: pageParam, decisionsOffset: 0 }),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => (last.hasMore ? pages.length * PAGE : undefined),
  });
  const citizens = useInfiniteQuery({
    queryKey: ['town-square-citizens'],
    queryFn: ({ pageParam }) => call<{ citizens: CitizenRow[]; total: number; hasMore: boolean; countBasis: string }>('citizens', { limit: PAGE, offset: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => (last.hasMore ? pages.length * PAGE : undefined),
    enabled: room === 'citizens' && !citizenId,
  });
  const citizen = useInfiniteQuery({
    queryKey: ['town-square-citizen', citizenId],
    queryFn: ({ pageParam }) => call<{
      citizen: { id: string; name: string; label: string };
      activity: ActivityItem[]; total: number; totalIsLowerBound?: boolean; hasMore: boolean; unavailable: number; unavailableIsLowerBound?: boolean;
    }>('citizen', { id: citizenId, limit: PAGE, offset: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => (last.hasMore ? pages.length * PAGE : undefined),
    enabled: !!citizenId,
  });
  const council = useInfiniteQuery({
    queryKey: ['town-square-council'],
    queryFn: ({ pageParam }) => call<{ realms: { id: string; name: string; sitting?: boolean }[]; realmsTotal?: number; open: TownPetition[]; openTotal: number; hasMore: boolean }>('council', { limit: PAGE, offset: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => (last.hasMore ? pages.length * PAGE : undefined),
    enabled: room === 'council',
  });
  const mine = useInfiniteQuery({
    queryKey: ['town-square-my-petitions'],
    queryFn: ({ pageParam }) => call<{ petitions: TownPetition[]; total: number; hasMore: boolean }>('my-petitions', { limit: PAGE, offset: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => (last.hasMore ? pages.length * PAGE : undefined),
    enabled: room === 'council',
  });
  const decisions = useInfiniteQuery({
    queryKey: ['town-square-decisions'],
    queryFn: ({ pageParam }) => call<WeekPage>('week', { limit: PAGE, offset: 0, decisionsOffset: pageParam }),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => (last.decisionsHasMore ? pages.length * PAGE : undefined),
    enabled: room === 'week' && !citizenId,
  });

  const [realmId, setRealmId] = useState('');
  const [topic, setTopic] = useState('');
  const [body, setBody] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const pressKey = useRef<string>(crypto.randomUUID());
  const filing = useRef(false);
  const newPress = () => { pressKey.current = crypto.randomUUID(); };

  const petition = useMutation({
    mutationFn: () => call<{ petition: TownPetition; waiting: boolean; alreadyFiled: boolean }>('petition', {
      realmId: realmId || council.data?.pages[0]?.realms[0]?.id,
      topic: topic.trim(),
      body: body.trim() || null,
      idempotencyKey: pressKey.current,
    }),
    onSuccess: (r) => {
      setNote(r.alreadyFiled
        ? 'That problem was already filed — this press filed nothing new.'
        : r.waiting
          ? 'Filed. The council is not sitting yet; your problem waits for its next session, and the decision will show here.'
          : 'Filed. The council is sitting now, so your problem is before it.');
      setTopic('');
      setBody('');
      newPress();
      void qc.invalidateQueries({ queryKey: ['town-square-council'] });
      void qc.invalidateQueries({ queryKey: ['town-square-my-petitions'] });
    },
    onError: (e) => setNote(e instanceof Error ? e.message : 'That petition was not filed. Try again.'),
  });

  const vote = useMutation({
    mutationFn: ({ id, v }: { id: string; v: string }) => call<{ vote: string; tally: TownPetition['tally'] }>('vote', { petitionId: id, vote: v }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['town-square-council'] });
      void qc.invalidateQueries({ queryKey: ['town-square-my-petitions'] });
      void qc.invalidateQueries({ queryKey: ['town-square-week'] });
    },
    onError: (e) => setNote(e instanceof Error ? e.message : 'That vote was not recorded. Try again.'),
  });

  const openCitizen = (id: string) => { setCitizenId(id); setRoom('citizens'); };
  const firstWeek = week.data?.pages[0];
  const stories = week.data?.pages.flatMap((p) => p.stories) ?? [];
  const decisionRows = decisions.data?.pages.flatMap((p) => p.decisions) ?? firstWeek?.decisions ?? [];
  const decisionsTotal = decisions.data?.pages[0]?.decisionsTotal ?? firstWeek?.decisionsTotal ?? 0;
  const citizenRows = citizens.data?.pages.flatMap((p) => p.citizens) ?? [];
  // Latest citizen page carries the tightest total: a lower bound
  // while runs remain unscanned, exact once the scan exhausts.
  const citizenLatest = citizen.data?.pages[citizen.data.pages.length - 1];
  const councilFirst = council.data?.pages[0];
  const openRows = council.data?.pages.flatMap((p) => p.open) ?? [];
  const myRows = mine.data?.pages.flatMap((p) => p.petitions) ?? [];

  return (
    <section data-testid="town-square" className="rounded-2xl border border-[#d8c9a3] bg-[#f7efdb] p-4 text-[#2b1d08] sm:p-6">
      <header className="border-b-2 border-[#8a6d3b]/60 pb-3">
        <h2 className="font-serif text-2xl font-bold leading-tight">The Town Square</h2>
        <p className="mt-1 text-sm text-[#5b4a2a]">
          What Concord&apos;s citizens really made, and what the councils decided. Every story links to the real thing.
        </p>
        <nav className="mt-3 flex flex-wrap gap-2" aria-label="Town square rooms">
          {([['week', 'This week'], ['citizens', 'Citizens'], ['council', 'Council']] as [Room, string][]).map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={room === key && !citizenId}
              className={room === key && !citizenId ? btnOn : btn}
              onClick={() => { setRoom(key); setCitizenId(null); }}
            >
              {label}
            </button>
          ))}
        </nav>
      </header>

      {citizenId ? (
        <div className="mt-4">
          <button type="button" className={btn} onClick={() => setCitizenId(null)}>← All citizens</button>
          {citizen.isLoading ? <p className="mt-4 text-sm">Reading this citizen&apos;s page…</p> : null}
          {citizen.isError && !citizen.data ? <div className="mt-4"><ErrorBox label="This citizen's page" onRetry={() => void citizen.refetch()} /></div> : null}
          {citizen.data ? (
            <>
              <h3 className="mt-4 font-serif text-xl font-bold">
                {citizen.data.pages[0].citizen.name}
                <span className="ml-2 align-middle text-sm font-medium text-[#8a6d3b]">{citizen.data.pages[0].citizen.label}</span>
              </h3>
              {citizen.isError ? <p className="mt-2 text-sm text-red-900">Showing the last read — refreshing failed.</p> : null}
              <p className="mt-1 text-sm text-[#5b4a2a]">
                Showing {citizen.data.pages.flatMap((p) => p.activity).length} of {citizenLatest?.total ?? citizen.data.pages[0].total}
                {citizenLatest?.totalIsLowerBound ? ' or more' : ''}, newest first.
                {(citizenLatest?.unavailable ?? 0) > 0
                  ? ` ${citizenLatest?.unavailableIsLowerBound ? 'At least ' : ''}${citizenLatest?.unavailable} made ${citizenLatest?.unavailable === 1 ? 'thing is' : 'things are'} no longer available to open.`
                  : ''}
              </p>
              <div className="mt-3 grid gap-3">
                {citizen.data.pages.flatMap((p) => p.activity).map((item) => (
                  item.type === 'made' && item.story ? (
                    <StoryCard key={item.id} story={item.story} onCitizen={openCitizen} />
                  ) : item.type === 'petition' && item.petition ? (
                    <PetitionCard key={item.id} petition={item.petition} />
                  ) : (
                    <article key={item.id} className={card}>
                      <p className="text-sm text-[#5b4a2a]">Council vote · {fmtDay(item.at)}</p>
                      <p className="mt-1 text-base font-semibold">Voted {item.vote} on “{item.topic}”</p>
                      <p className="mt-1 text-sm text-[#5b4a2a]">
                        {item.realmName ? `Council of ${item.realmName}` : 'Realm council'}
                        {item.resolution ? ` · decided: ${item.resolution}` : ' · not decided yet'}
                      </p>
                    </article>
                  )
                ))}
                {(citizenLatest?.total ?? 0) === 0 && (citizenLatest?.unavailable ?? 0) === 0 ? (
                  <p className="rounded-xl border border-[#d8c9a3] bg-[#fffaf0] p-4 text-sm">
                    Nothing recorded yet. When this citizen makes something or brings a problem to a council, it will show here.
                  </p>
                ) : null}
                {(citizenLatest?.total ?? 0) === 0 && (citizenLatest?.unavailable ?? 0) > 0 ? (
                  <p className="rounded-xl border border-[#d8c9a3] bg-[#fffaf0] p-4 text-sm">
                    Things were made here, but none of them can be opened any more.
                  </p>
                ) : null}
              </div>
              {citizen.hasNextPage ? (
                <button type="button" className={`${btn} mt-3`} disabled={citizen.isFetchingNextPage} onClick={() => void citizen.fetchNextPage()}>
                  Show more
                </button>
              ) : null}
            </>
          ) : null}
        </div>
      ) : room === 'week' ? (
        <div className="mt-4">
          {week.isLoading ? <p className="text-sm">Reading this week&apos;s paper…</p> : null}
          {week.isError && !week.data ? <ErrorBox label="This week's paper" onRetry={() => void week.refetch()} /> : null}
          {firstWeek ? (
            <>
              {week.isError ? <p className="mb-2 text-sm text-red-900">Showing the last read — refreshing failed.</p> : null}
              <p className="text-sm text-[#5b4a2a]">
                The week to {fmtDay(firstWeek.window.end)} ({firstWeek.window.basis}). {firstWeek.orderNote}
              </p>
              <p className="mt-1 text-sm text-[#5b4a2a]">{firstWeek.triesLine}</p>
              {firstWeek.weekLine ? <p className="mt-1 text-sm text-[#5b4a2a]">{firstWeek.weekLine}</p> : null}
              {firstWeek.tries.reasons.length > 0 && firstWeek.tries.kept === 0 ? (
                <p className="mt-1 text-sm text-[#5b4a2a]">
                  Why nothing was kept: {firstWeek.tries.reasons.map((r) => `${r.words} (${r.n})`).join('; ')}.
                </p>
              ) : null}
              {firstWeek.quiet ? (
                <p className="mt-4 rounded-xl border border-[#d8c9a3] bg-[#fffaf0] p-4 text-base">{firstWeek.quietLine}</p>
              ) : (
                <>
                  <p className="mt-3 text-sm text-[#5b4a2a]">
                    Showing {stories.length} of {firstWeek.total}{firstWeek.totalIsLowerBound ? ' or more' : ''} made things.
                    {firstWeek.unavailable > 0
                      ? ` ${firstWeek.unavailableIsLowerBound ? 'At least ' : ''}${firstWeek.unavailable} more ${firstWeek.unavailable === 1 ? 'was' : 'were'} made but ${firstWeek.unavailable === 1 ? 'is' : 'are'} no longer available to open.`
                      : ''}
                  </p>
                  <div className="mt-3 grid gap-3 lg:grid-cols-2">
                    {stories.map((s) => <StoryCard key={s.id} story={s} onCitizen={openCitizen} />)}
                  </div>
                  {week.hasNextPage ? (
                    <button type="button" className={`${btn} mt-3`} disabled={week.isFetchingNextPage} onClick={() => void week.fetchNextPage()}>
                      Show more of this week
                    </button>
                  ) : null}
                </>
              )}
              {decisionsTotal > 0 ? (
                <>
                  <h3 className="mt-6 font-serif text-lg font-bold">Council decisions</h3>
                  {decisions.isError && decisions.data ? <p className="mt-1 text-sm text-red-900">Showing the last read — refreshing failed.</p> : null}
                  <p className="mt-1 text-sm text-[#5b4a2a]">Showing {decisionRows.length} of {decisionsTotal} decided this week.</p>
                  <div className="mt-3 grid gap-3 lg:grid-cols-2">
                    {decisionRows.map((d) => <PetitionCard key={d.id} petition={d} />)}
                  </div>
                  {decisions.hasNextPage ? (
                    <button type="button" className={`${btn} mt-3`} disabled={decisions.isFetchingNextPage} onClick={() => void decisions.fetchNextPage()}>
                      Show more decisions
                    </button>
                  ) : null}
                </>
              ) : null}
            </>
          ) : null}
        </div>
      ) : room === 'citizens' ? (
        <div className="mt-4">
          {citizens.isLoading ? <p className="text-sm">Reading the citizen roll…</p> : null}
          {citizens.isError && !citizens.data ? <ErrorBox label="The citizen roll" onRetry={() => void citizens.refetch()} /> : null}
          {citizens.data ? (
            <>
              {citizens.isError ? <p className="mb-2 text-sm text-red-900">Showing the last read — refreshing failed.</p> : null}
              <p className="text-sm text-[#5b4a2a]">
                Showing {citizenRows.length} of {citizens.data.pages[0].total} on the roll. Counts are {citizens.data.pages[0].countBasis}.
              </p>
              <ul className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {citizenRows.map((c) => (
                  <li key={c.id}>
                    <button type="button" className={`${card} min-h-10 w-full text-left transition hover:border-[#8a6d3b]`} onClick={() => openCitizen(c.id)}>
                      <span className="block text-base font-semibold">{c.name}</span>
                      <span className="mt-0.5 block text-sm text-[#8a6d3b]">{c.label}</span>
                      <span className="mt-1 block text-sm text-[#5b4a2a]">{c.madeCount} made {c.madeCount === 1 ? 'thing' : 'things'} recorded</span>
                    </button>
                  </li>
                ))}
              </ul>
              {citizens.hasNextPage ? (
                <button type="button" className={`${btn} mt-3`} disabled={citizens.isFetchingNextPage} onClick={() => void citizens.fetchNextPage()}>
                  Show more citizens
                </button>
              ) : null}
            </>
          ) : null}
        </div>
      ) : (
        <div className="mt-4 grid gap-6 lg:grid-cols-2">
          <div>
            <h3 className="font-serif text-lg font-bold">Bring a problem to the council</h3>
            {council.isLoading ? <p className="mt-2 text-sm">Reading the notice board…</p> : null}
            {council.isError && !council.data ? <div className="mt-3"><ErrorBox label="The notice board" onRetry={() => void council.refetch()} /></div> : null}
            {council.isError && council.data ? <p className="mt-2 text-sm text-red-900">Showing the last read — refreshing failed.</p> : null}
            {councilFirst && councilFirst.realms.length === 0 ? (
              <p className="mt-3 rounded-xl border border-[#d8c9a3] bg-[#fffaf0] p-4 text-sm">
                No realm here has a council yet, so there is nowhere to bring a problem.
              </p>
            ) : null}
            {councilFirst && councilFirst.realms.length > 0 ? (
              <form
                className="mt-3 grid gap-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  // A double press lands before the button greys out.
                  if (filing.current) return;
                  filing.current = true;
                  petition.mutate(undefined, { onSettled: () => { filing.current = false; } });
                }}
              >
                {(councilFirst.realmsTotal ?? councilFirst.realms.length) > councilFirst.realms.length && (
                  <p className="text-sm text-[#6b5836]">
                    Showing {councilFirst.realms.length} of {councilFirst.realmsTotal} councils — ones sitting now first.
                  </p>
                )}
                <label className="grid gap-1 text-sm font-medium">
                  Council
                  <select
                    aria-label="Council to petition"
                    className="min-h-10 rounded-lg border border-[#d8c9a3] bg-white px-3 text-sm"
                    value={realmId || councilFirst.realms[0].id}
                    disabled={petition.isPending}
                    onChange={(e) => { setRealmId(e.target.value); newPress(); }}
                  >
                    {councilFirst.realms.map((r) => <option key={r.id} value={r.id}>{r.name}{r.sitting ? ' (sitting now)' : ''}</option>)}
                  </select>
                </label>
                <label className="grid gap-1 text-sm font-medium">
                  What are you asking for?
                  <input
                    aria-label="Petition topic"
                    className="min-h-10 rounded-lg border border-[#d8c9a3] bg-white px-3 text-sm"
                    value={topic}
                    maxLength={120}
                    disabled={petition.isPending}
                    onChange={(e) => { setTopic(e.target.value); newPress(); }}
                    placeholder="Mend the bridge before winter"
                  />
                </label>
                <label className="grid gap-1 text-sm font-medium">
                  Detail (optional)
                  <textarea
                    aria-label="Petition detail"
                    className="min-h-24 rounded-lg border border-[#d8c9a3] bg-white px-3 py-2 text-sm"
                    value={body}
                    maxLength={2000}
                    disabled={petition.isPending}
                    onChange={(e) => { setBody(e.target.value); newPress(); }}
                  />
                </label>
                <button type="submit" className={btnOn} disabled={petition.isPending || topic.trim().length < 3}>
                  {petition.isPending ? 'Filing…' : 'Bring it to the council'}
                </button>
              </form>
            ) : null}
            {note ? <p role="status" className="mt-3 rounded-xl border border-[#d8c9a3] bg-[#fffaf0] p-3 text-sm">{note}</p> : null}

            <h3 className="mt-6 font-serif text-lg font-bold">Your petitions</h3>
            {mine.isLoading ? <p className="mt-2 text-sm">Reading your petitions…</p> : null}
            {mine.isError && !mine.data ? <div className="mt-3"><ErrorBox label="Your petitions" onRetry={() => void mine.refetch()} /></div> : null}
            {mine.isError && mine.data ? <p className="mt-2 text-sm text-red-900">Showing the last read — refreshing failed.</p> : null}
            {mine.data ? (
              mine.data.pages[0].total === 0 ? (
                <p className="mt-3 rounded-xl border border-[#d8c9a3] bg-[#fffaf0] p-4 text-sm">
                  You have not brought a problem to a council yet. When you do, its decision will show here.
                </p>
              ) : (
                <>
                  <p className="mt-1 text-sm text-[#5b4a2a]">Showing {myRows.length} of {mine.data.pages[0].total}.</p>
                  <div className="mt-3 grid gap-3">
                    {myRows.map((p) => <PetitionCard key={p.id} petition={p} />)}
                  </div>
                  {mine.hasNextPage ? (
                    <button type="button" className={`${btn} mt-3`} disabled={mine.isFetchingNextPage} onClick={() => void mine.fetchNextPage()}>
                      Show more of your petitions
                    </button>
                  ) : null}
                </>
              )
            ) : null}
          </div>

          <div>
            <h3 className="font-serif text-lg font-bold">Before the councils now</h3>
            {councilFirst ? (
              councilFirst.openTotal === 0 ? (
                <p className="mt-3 rounded-xl border border-[#d8c9a3] bg-[#fffaf0] p-4 text-sm">
                  No council is sitting with a petition before it. One sits when somebody brings a problem.
                </p>
              ) : (
                <>
                  <p className="mt-1 text-sm text-[#5b4a2a]">Showing {openRows.length} of {councilFirst.openTotal}. One vote per person; changing your vote replaces it.</p>
                  <div className="mt-3 grid gap-3">
                    {openRows.map((p) => (
                      <PetitionCard
                        key={p.id}
                        petition={p}
                        voting={vote.isPending}
                        onVote={(id, v) => vote.mutate({ id, v })}
                      />
                    ))}
                  </div>
                  {council.hasNextPage ? (
                    <button type="button" className={`${btn} mt-3`} disabled={council.isFetchingNextPage} onClick={() => void council.fetchNextPage()}>
                      Show more petitions before the councils
                    </button>
                  ) : null}
                </>
              )
            ) : null}
          </div>
        </div>
      )}
    </section>
  );
}
