# Shared computers (draft)

Your own spare computer can run heavy checked jobs for you. You pair
it from your account page with a one-time code; it gets its own key,
which you can stop at once by removing it. This is a draft: it is
switched off unless the operator sets `CONCORD_SHARED_COMPUTERS=1`,
and it stays off until the operator enables it.

Your computers only. There is no list to join and no way to use, see,
or be seen by anyone else's computer.

## What is sent to your computer

- The name of one checked job from a fixed list (today: an OpenFOAM
  cavity check, a Code_Aster tension check, an EPA SWMM runoff
  check).
- That job's checked numeric inputs — exactly the fields its
  catalogue contract names, nothing extra, each inside a named
  sane range (absurd values are refused, never clamped).
- A job id, so the result can be matched back.

## What is never sent

- Code to run. The job list is fixed names; there is no job kind
  that carries code, a shell command, or a file.
- Your files, your designs, your name, or anything about your
  account beyond the job itself.
- Anyone else's work. A computer can only claim jobs queued by its
  own owner — that is checked on the server from the key, never
  from anything the computer claims about itself.
- Other computers' keys. Each machine has its own; the server stores
  only a hash of it.

## What could go wrong, and what stops it

- **Someone guesses a pairing code.** Codes are long, stored only as
  hashes, expire in 10 minutes, and work once. Failed attempts are
  recorded per source and a success clears them; a valid code is
  never locked out by failures from a shared network address. A
  wrong, expired, or used code all get the same refusal.
- **A key is stolen, or the database leaks.** Only key hashes are
  stored, so a leak does not hand out working keys. Removing a
  computer stops its key on its very next call. One key reaches
  only its owner's queued jobs.
- **Your computer reports a wrong or made-up result.** Results are
  checked for shape, size, and finite numbers against the job's
  contract before they are kept; wrong or oversized results are
  refused and the refusal is recorded. Kept numbers stay labelled
  as reported by that computer — a matching kernel hash is labelled
  labelled hash-matches only (the hash is public, so echoing it proves
  nothing ran); numbers stay machine-reported either way.
  A result that passes is "passed the checks we ran" on reported
  numbers, never a guarantee.
- **Your computer disappears mid-job.** The lease runs out and the
  job queues again, up to three attempts, then fails by name. A
  lease can be extended by heartbeat only up to one hour total, so
  no job runs forever. Removing a computer requeues its leased job
  at once for your other computers. A corrupt queued job fails by
  name in the ledger and is never sent.
- **Your computer is compromised.** It can only ever receive your
  own checked jobs and report numbers back. Pause it to stop new
  jobs, remove it to cut its key at once.
- **The agent acts without you.** Pairing, pausing, resuming,
  removing, and queueing a job are ask-first: Kay may prepare them,
  only you press them.

## What it did

Your account page lists your computers and a ledger of what
happened: paired, queued, finished, refused, requeued, paused,
removed — with reasons, including refusals. If nothing has happened,
it says so plainly.

No amounts or payments are involved.
