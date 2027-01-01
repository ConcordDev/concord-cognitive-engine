# Hosting for client websites

Client sites are plain files, in their own locked box, with their own way in. They share nothing with Concord: not its tunnel, its server, its database or its keys. If Concord is down, client sites stay up, and the chat button just doesn't show.

| Piece | What it does |
|---|---|
| `compose.yml` | Two small containers. `web` serves files, can't write and can't reach the internet or this machine. `tunnel` is the only way in. No port is opened. |
| `nginx.conf` | One folder per web address. Unknown addresses get nothing. Visitors aren't logged. |
| `sites.py` | Puts a site online, takes it back a step, turns it off, copies and backs up. |
| `watch.py` | Checks every site from outside and says on Telegram when one goes down or comes back. |

## Set it up once

1. In Cloudflare, make a **new** tunnel just for client sites. Don't reuse Concord's. Copy its token.
2. Beside `compose.yml`, make `.env`, mode 600. It is never committed.

   ```
   CLIENT_SITES_DIR=/srv/client-sites
   CLIENT_SITES_COPY=user@second-machine:/srv/client-sites
   CLIENT_SITES_BACKUP=/srv/client-sites-backups
   TUNNEL_TOKEN=<the new tunnel's token>
   ```

3. `docker compose up -d`, then `docker compose ps`. Both should be up, and `web` healthy.
4. Every night, on the hosting machine: `sites.py backup && sites.py copy`
5. Every five minutes, **on the second machine**, so it can speak up when the first one is off: `watch.py /srv/client-sites/sites.json`, with `WATCH_BOT_TOKEN` and `WATCH_CHAT_ID` set.

## Put a client online

1. `sites.py put /path/to/site shinedetailing.com`. It lists everything that needs fixing and changes nothing until it is right.
2. In Cloudflare, add the domain, then add `shinedetailing.com` and `www.shinedetailing.com` to the client tunnel, pointing at `http://web:8080`.
3. Add a cache rule for the domain: cache everything, and respect the headers the site sends. The pages ask to be served from Cloudflare for up to a week if this machine can't be reached. **Test that once** by stopping `web` and opening the site, before promising it to anyone.
4. Open it on a phone and tap every button. Ask the chat something only the owner knows, and have the owner answer.
5. Run `sites.py copy`, so the watcher has the new address.

A page went wrong: `sites.py back shinedetailing.com`. A client stopped paying or asked to come down: `sites.py off shinedetailing.com`. Nothing is deleted.

## If the hosting machine dies

The second machine already has the files. Put this folder and the same `.env` there and run `docker compose up -d`. The tunnel reconnects from there with no change in Cloudflare. To restore an older day, unpack a backup into `CLIENT_SITES_DIR`.

## Rules

- Plain files only. No forms, no logins, nothing that runs on the server. The publishing tool refuses them.
- Photos and words belong to the client. Keep nothing private in a site folder: everything in it is public.
- Updating an image means changing its version in `compose.yml`, then running `docker compose up -d` and opening a site.

Pinned by `server/tests/client-sites-hosting.test.js`.
