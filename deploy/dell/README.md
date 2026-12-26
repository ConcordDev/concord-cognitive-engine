# Running the heartbeat on another machine

The live server keeps the database and does the writing. A second machine groups thoughts into MEGAs and HYPERs and sends small batches back. Nothing here changes until you turn it on.

## What moves, and what doesn't

| Work | In remote mode |
|---|---|
| MEGA and HYPER consolidation | Grouping runs on the worker. The live server applies the result. |
| Autogen, dream, evolution, synth | Run on the worker, each behind its own switch. Off by default. |
| The world's timed jobs (seasons, NPCs, weather, clean-ups in the heartbeat list) | **Don't run.** They read and write the database directly, so they can't move yet. |

## Turn it on

1. **Make a token** of at least 24 characters: `openssl rand -hex 32`. Use the same one on both machines.
2. **On the worker**, check out the same version of the repository in `/opt/concord-cognitive-engine` and run `npm ci` in `server/`.
3. Create `/etc/concord/heartbeat-worker.env`, mode 600:

   ```
   CONCORD_HEARTBEAT_WRITER_URL=http://127.0.0.1:5050
   CONCORD_HEARTBEAT_READ_URL=http://127.0.0.1:5080
   CONCORD_HEARTBEAT_WORKER_TOKEN=<the token>
   ```

   These addresses are the tunnel's ends on the worker. Leave `READ_URL` out to read from the live server.
4. Install the service:

   ```
   sudo useradd --system --no-create-home concord
   sudo cp deploy/dell/concord-heartbeat-worker.service /etc/systemd/system/
   sudo systemctl daemon-reload
   sudo systemctl enable --now concord-heartbeat-worker
   journalctl -u concord-heartbeat-worker -f
   ```

5. **On the live server**, set these and restart it. The read replica needs the token too.

   ```
   CONCORD_HEARTBEAT_MODE=remote
   CONCORD_HEARTBEAT_WORKER_TOKEN=<the token>
   ```

6. If the heartbeat was switched off, switch it on as an admin: `POST /api/admin/heartbeat {"enabled": true}`. In remote mode this only tells the worker it may run.

## Check it

`GET /api/admin/heartbeat` has a `remote` block: `worker` is `working`, `down` or `never_seen`, with the last cycle, the last consolidation, items applied, errors, and MEGA and HYPER counts.

## Go back

Remove `CONCORD_HEARTBEAT_MODE` on the live server, restart it, and stop the service. The server runs its own heartbeat again. It refuses a worker while in local mode, so the two never run at once.

## Settings

| Where | Setting | Default | Meaning |
|---|---|---|---|
| Server | `CONCORD_HEARTBEAT_MODE` | `local` | `remote` leaves the heartbeat to the worker |
| Server | `CONCORD_HEARTBEAT_LOCAL_FALLBACK` | `0` | `1` lets the server take over when the worker goes quiet |
| Server | `CONCORD_HEARTBEAT_APPLY_MAX_RSS_MB` | `3200` | Above this much memory the server asks the worker to wait |
| Both | `CONCORD_HEARTBEAT_WORKER_TOKEN` | none | Shared secret. Without one the server has no worker address at all |
| Worker | `CONCORD_HEARTBEAT_WRITER_URL` | none | The live server |
| Worker | `CONCORD_HEARTBEAT_READ_URL` | the writer | A read router or replica |
| Worker | `CONCORD_HEARTBEAT_WORKER_NAME` | host and process | How it signs in |
| Worker | `CONCORD_HEARTBEAT_WORKER_AUTOGEN`, `_DREAM`, `_EVOLUTION`, `_SYNTH` | off | `1` also writes new thoughts. Needs the matching switch in Concord and someone using the site. Set `BRAIN_SUBCONSCIOUS_URL` and `BRAIN_SUBCONSCIOUS_MODEL` too |
| Worker | `CONCORD_HEARTBEAT_WORKER_THINK_MINUTES` | `60` | The least time between two thoughts of one kind |
