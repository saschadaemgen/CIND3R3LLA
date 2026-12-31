# Cinderella — deployment runbook (VPS)

One process (in-process SimpleX core + Fastify admin) as a non-root systemd
service behind nginx TLS. Debian, PostgreSQL, Node ≥ 20.

> **Shared host discipline:** this VPS may run other services. Everything below is
> **additive** — a new user, a new database, a new nginx vhost, an unused admin
> port. Do **not** modify neighbouring services, databases, or nginx configs, and
> do **not** impose a host-wide firewall that could break them.

## Paths & identity

- App code: `/opt/cinderella` (git checkout).
- Runtime data: `/var/lib/cinderella` (owned by `cinderella:cinderella`, `0750`)
  — `state/` (SimpleX SQLite DB), `files/` (XFTP downloads), `media/` (media store).
- Secrets: `/etc/cinderella/cinderella.env` (`0600 root:root`; systemd reads it as
  root before dropping to the service user).
- Service user: `cinderella` (system, non-root, `nologin`).

## First install

```bash
# 1) Nothing compiles the SimpleX core any more (CCB-S6-019); step 2 fetches it.

# 2) Service user + code
useradd --system --home-dir /var/lib/cinderella --shell /usr/sbin/nologin cinderella
git clone https://github.com/saschadaemgen/CIND3R3LLA.git /opt/cinderella
cd /opt/cinderella
npm ci
npm run build          # tsc + Tailwind/htmx assets
npm run native:install # libsimplex and the add-on into native/, SHA-256 pinned

# 3) PostgreSQL: least-privilege role + owned database
#
# ── PGVECTOR IS TWO STEPS, NOT ONE ──────────────────────────────────────────
#
# Migration 052 needs the pgvector extension for the knowledge base (CCB-S5-022). Two things
# are required, and the first deployment of this got both wrong:
#
#   1. THE PACKAGE, named after THIS server's major version. Derive it rather than copying a
#      number: this instruction originally said `postgresql-16-pgvector`, and production runs
#      PostgreSQL 17 on Debian 13, where no 16 package exists at all.
#   2. THE EXTENSION, created by a SUPERUSER. `CREATE EXTENSION` requires one and the
#      application role is deliberately not a superuser, so installing the package is NOT
#      enough: the migration still fails with `permission denied to create extension
#      "vector"`. Creating it once as postgres is the whole fix. The role stays unprivileged,
#      and the migration then finds the extension already present and does nothing.
#
# Both are additive and touch no neighbouring database.
DB_PW="$(openssl rand -hex 24)"
sudo -u postgres psql -c "CREATE ROLE cinderella LOGIN PASSWORD '${DB_PW}';"
sudo -u postgres psql -c "CREATE DATABASE cinderella OWNER cinderella;"

PG_MAJOR="$(sudo -u postgres psql -tAc "SHOW server_version" | cut -d. -f1)"
sudo apt-get install -y "postgresql-${PG_MAJOR}-pgvector"
sudo -u postgres psql cinderella -c "CREATE EXTENSION IF NOT EXISTS vector;"

# 4) Secrets + env file (root-owned, 0600)
SESSION_SECRET="$(openssl rand -hex 32)"
ADMIN_PW="$(openssl rand -base64 18)"                        # give this to the operator once
ADMIN_HASH="$(printf '%s\n%s\n' "$ADMIN_PW" "$ADMIN_PW" | npm run --silent hash-password | grep ADMIN_PASSWORD_HASH | sed "s/ADMIN_PASSWORD_HASH=//; s/'//g")"
install -d -m 0700 /etc/cinderella
cat > /etc/cinderella/cinderella.env <<ENV
DATABASE_URL=postgres://cinderella:${DB_PW}@127.0.0.1:5432/cinderella
BOT_DISPLAY_NAME=Cinderella
SIMPLEX_DB_PREFIX=/var/lib/cinderella/state/simplex/cinderella
SIMPLEX_FILES_FOLDER=/var/lib/cinderella/files
MEDIA_ROOT=/var/lib/cinderella/media
# Quarantined media (CCB-S3-013). Defaults to a sibling of MEDIA_ROOT, so this
# line is optional. It must NOT be inside MEDIA_ROOT: quarantined bytes are moved
# out of the served tree on purpose, and nesting them there would leave them
# fetchable. The service user needs write access to it, exactly as for MEDIA_ROOT.
# QUARANTINE_ROOT=/var/lib/cinderella/quarantine
# Encryption of original media at rest (CCB-S3-012). Generate with
# `openssl rand -base64 48`. NO KEY HISTORY: rotating or losing this makes every
# encrypted original permanently unreadable. backup.sh DOES capture it, because it
# copies the whole env file, which means the key sits in the same backup directory as
# the media it decrypts: copy the env archive somewhere else than the media archive if
# backups leave the host, or the encryption is decorative. See deploy/BACKUP.md.
# After setting it, backfill existing plaintext media as the service user:
#   sudo -u cinderella env $(grep -v '^#' /etc/cinderella/cinderella.env | xargs) #     npx tsx scripts/encrypt-media.ts
MEDIA_SECRET=<openssl rand -base64 48>
GROUP_NAME=
ADMIN_PORT=8787
ADMIN_USERNAME=operator
ADMIN_PASSWORD_HASH=${ADMIN_HASH}
SESSION_SECRET=${SESSION_SECRET}
PUBLIC_ORIGIN=https://<admin-hostname>
LOG_LEVEL=info
ENV
chmod 600 /etc/cinderella/cinderella.env

# 5) Runtime dirs (systemd StateDirectory also creates /var/lib/cinderella)
install -d -m 0750 -o cinderella -g cinderella \
  /var/lib/cinderella/state/simplex /var/lib/cinderella/files /var/lib/cinderella/media

# 6) Migrate the archive schema
cd /opt/cinderella
env $(grep -v '^#' /etc/cinderella/cinderella.env | xargs) node dist/db/migrate.js

# 7) systemd unit
cp deploy/cinderella.service /etc/systemd/system/cinderella.service
systemctl daemon-reload
systemctl enable --now cinderella
systemctl status cinderella --no-pager
curl -fsS http://127.0.0.1:8787/healthz     # -> {"ok":true}
```

## Admin access — public, appless, passkeys (Addendum 4)

The console is public at the admin hostname over real Let's Encrypt TLS, secured
by **passkeys** (WebAuthn) — not by network location. nginx terminates TLS and
proxies to Fastify on `127.0.0.1:8787`.

```bash
# DNS A-record for the admin hostname must already point at the VPS.
certbot certonly --nginx -d <admin-hostname>          # reuses the existing ACME account
# Set the real hostname in the vhost, then enable it:
sed -i "s/cinderella.example.org/<admin-hostname>/g" deploy/nginx-admin.conf   # or edit by hand
cp deploy/nginx-admin.conf /etc/nginx/sites-available/cinderella-admin
ln -sf ../sites-available/cinderella-admin /etc/nginx/sites-enabled/cinderella-admin
nginx -t && systemctl reload nginx                    # reload, never restart (shared host)
```

Set the WebAuthn env (RP id/origin derive from `PUBLIC_ORIGIN`, so usually just):

```
PUBLIC_ORIGIN=https://<admin-hostname>
```

**First login (bootstrap):** break-glass is enabled by default. Log in with the
Argon2id password, open **Security → Passkeys**, register passkeys on **≥2
devices** (phone + desktop, ideally a hardware key too), then disable break-glass
if you wish. Every A4.5 control (session, rate-limit, step-up, IP access, headers,
etc.) is configured on the Security page.

> Retires Addendum 3's WireGuard-interface vhost — remove
> `/etc/nginx/sites-enabled/cinderella-admin`'s WG version before installing this.
> WireGuard stays installed but is no longer on the admin path. See
> [deploy/wireguard.md](wireguard.md) (now optional defense-in-depth).

## Group onboarding

The operator provides the real SimpleX group link. Stop the service (single-writer
SimpleX DB), join, then restart:

```bash
systemctl stop cinderella
cd /opt/cinderella
env $(grep -v '^#' /etc/cinderella/cinderella.env | xargs) npm run connect -- "<simplex group link>"
# wait for "Joined group" + welcome message, then Ctrl+C
systemctl start cinderella
```

## Set the bot avatar

The avatar is carried **in the boot profile**: on startup the bot loads the image
at `AVATAR_PATH` (default `/var/lib/cinderella/avatar.jpg`), auto-downscales it to
a small square JPEG (SimpleX profile images ride inside the profile message
envelope — a full-size photo is silently never applied), and the SDK applies /
self-heals it. So the whole flow is **place the file, then restart** — no need to
stop the service first (the DB is never opened by the avatar tooling):

```bash
# 1. Put the image where the bot reads it, owned by the cinderella user.
sudo install -o cinderella -g cinderella -m 0644 avatar.jpg /var/lib/cinderella/avatar.jpg

# 2. Apply it: restart picks up the new image and the boot-time group flush
#    pushes it to existing members (one small group message, once per image).
systemctl restart cinderella
```

Optional — validate the downscale and copy in one step with the helper (it only
reads the image and writes it to `AVATAR_PATH`; it does **not** open the SimpleX
core, so the service can stay running — then restart as above):

```bash
cd /opt/cinderella
sudo -u cinderella env AVATAR_PATH=/var/lib/cinderella/avatar.jpg \
  node dist/bot/set-avatar.js /path/to/source-image.jpg
```

Admin sessions persist in PostgreSQL (`admin_sessions`), so the restart does not
log the operator out.

## Update

> **Stale until CCB-S3-044: this repository is PUBLIC and the VPS pulls it
> anonymously.** `/opt/cinderella` is an ordinary checkout with
> `https://github.com/saschadaemgen/CIND3R3LLA.git` as its origin, and `deploy.sh`
> pulls without a credential. The deploy-key and git-bundle workarounds this note
> used to prescribe are for a private repository and are not needed here. (They *are*
> the situation for the site repository, which is why it is pushed instead of pulled;
> see the marketing-site section below.)

**One command** (pull → install → build → migrate → restart → poll `/healthz`
until it answers, then print one result line). Run as root:

```bash
cd /opt/cinderella && sudo bash deploy.sh
```

`deploy.sh` prints `DEPLOY OK — cinderella live at rev <sha>: {"ok":true}` on
success, or `DEPLOY FAILED …` plus the last 25 log lines and a non-zero exit on
failure. It polls health with a retry loop + deadline (`HEALTH_TIMEOUT`, default
90s) rather than a fixed sleep. Paths/service/port are overridable via
`CINDERELLA_DIR` / `CINDERELLA_ENV` / `CINDERELLA_SERVICE` / `ADMIN_PORT`.

The manual equivalent, if you need to run a step by hand:

```bash
cd /opt/cinderella
git pull            # (needs a deploy key; else use the bundle above)
npm ci && npm run build
npm run native:install   # before the restart; the bot refuses to start without it
# ONE-OFF, before the first deploy that carries migration 052 (CCB-S5-022). Installing the
# package is NOT enough: CREATE EXTENSION needs a superuser and the application role is not
# one, so it must be created once as postgres. The migration then finds it and does nothing.
#   PG_MAJOR="$(sudo -u postgres psql -tAc "SHOW server_version" | cut -d. -f1)"
#   sudo apt-get install -y "postgresql-${PG_MAJOR}-pgvector"
#   sudo -u postgres psql cinderella -c "CREATE EXTENSION IF NOT EXISTS vector;"
env $(grep -v '^#' /etc/cinderella/cinderella.env | xargs) node dist/db/migrate.js
systemctl restart cinderella   # sessions survive this now
```

### Claude, and the small model on the server (CCB-S6-066, D-334 to D-337)

Migration 111 is additive. Nothing changes for members until an operator enters a key in the panel (Engine, Routing), tests it, saves a budget and switches Claude on.

- `SECURE_INSTALLATION=true` in the environment file closes the way to every outside model for good; the panel then has no field for a key.
- `EMBEDDING_BASE_URL` is the address of the small model that compares texts, when it is not on the machine of the large one.

**The small model on the server.** `deploy/cinderella-embed.service` runs Ollama with `nomic-embed-text` on the processor, on `127.0.0.1:11435`, with at most 1.5 GB of memory and two cores, as the
first to give way. It reaches nothing outside this machine. Measured on 2026-12-31: 355 MB with the model loaded, 30 to 90 ms for a question, 1.8 s for ten search results, and the same vectors
as the ones stored before. `deploy.sh` does not install it.

1. Fetch `ollama-linux-amd64.tar.zst` of a release from `github.com/ollama/ollama`, compare its SHA-256 with the one on the release page, and unpack it into `/opt/cinderella-embed`
   without the parts for graphics cards (`--exclude='*cuda*' --exclude='*vulkan*' --exclude='*mlx*'`; 90 MB are left). Version 0.40.26 is installed.
2. Copy the unit to `/etc/systemd/system/`. For the one download of the model it needs the internet: a drop-in under `/run/systemd/system/cinderella-embed.service.d/` with
   `[Service]`, `IPAddressDeny=` and `IPAddressAllow=` opens it. Start, `curl http://127.0.0.1:11435/api/pull -d '{"model":"nomic-embed-text"}'`, remove the drop-in, `daemon-reload`, restart.
3. `EMBEDDING_BASE_URL=http://127.0.0.1:11435` in the environment file, restart `cinderella`.

Back to before: remove that line and restart; `systemctl disable --now cinderella-embed`, then remove the unit, `/opt/cinderella-embed` and `/var/lib/private/cinderella-embed`.

### Migration 063 brings the music library (CCB-S5-044)

No operator step: core built-ins only, no extension, no superuser, and `deploy.sh` covers it.
`MUSIC_ROOT` is optional and defaults to a sibling of MEDIA_ROOT (`music-library/`); set it
in the env file only to move it. Two per-bot switches ship OFF (`music`, `music-uploads` on
the Plugins page), so nothing plays and nothing is accepted from members until each is enabled
deliberately. The unbidden budgets default to 3 per room per day with a 60-minute gap,
separate for music and spots, raisable on the Music page.

**Existing installs must update the nginx vhost**: the repo's `nginx-admin.conf` now carries
`client_max_body_size 150m` for the track upload (tracks ride as base64 form bodies), and
the old `1m` refuses every upload with a 413 before the app sees it. `proxy_read_timeout`
needs NO raise: the encode runs in the queue, which is the design answer to the 504 the first
upload hit.

### The limits and the vhost of CCB-S6-040 (D-310)

`deploy.sh` installs neither the unit nor the vhost. Both are this application's own files; keep a copy
beside each and test before a reload:

```bash
cp -a /etc/systemd/system/cinderella.service /etc/systemd/system/cinderella.service.bak-ccb-s6-040
cp deploy/cinderella.service /etc/systemd/system/cinderella.service
systemd-analyze verify /etc/systemd/system/cinderella.service && systemctl daemon-reload
systemctl restart cinderella
```

In the vhost: `X-Forwarded-For` is SET to `$remote_addr` in every location, a body is at most 2 MB, and the
routes that take a file have locations of their own. A new route with a `bodyLimit` needs a place there;
`verify:hardening` compares the two. The first deploy of it signs the operator out once, because the
session cookie has a new name.

### Migration 062 changes what publishes a channel announcement (CCB-S5-043, D-215)

**No operator step is needed to APPLY it** - it uses only core built-ins, needs no extension and
no superuser, and `deploy.sh` covers it. But it changes a publication rule, so read this before
the deploy rather than after.

Before 062, a bridged channel announcement published if **Interaction, Archiving** had
*Channel announcements* switched on. After 062 that switch no longer decides publication at all:
it decides whether an already-public announcement ALSO appears in the activity stream. What
decides publication is a switch **per channel**, on the **Channel Bridge** page, and every
channel starts OFF.

So if that category was on, announcements that were public **become not public** the moment the
migration lands, until each channel is switched on deliberately. That direction is the safe one -
nothing becomes public that was not - and it is the point of the change: one channel public and
another private is not something a single category can say.

Two things to expect on the Bridge page afterwards, both stated on the page itself:

- **A count of announcements that can never be published.** The migration recovers each
  announcement's channel from the forward log, and that log is cascaded when a channel record or
  a mapping is deleted. Where it was already gone, the provenance cannot be reconstructed from
  anything. Those rows stay in the archive, unpublishable, and the page says how many.
- **Text only.** A published announcement carries its words in full and not the channel's
  picture, because the re-hosted copy lives outside the tree the public media route serves.

### And can now join an invited group (CCB-S4-025, D-129)

Step three. Once the bot is a connected contact, invite it into a group from your own
SimpleX app. The invitation arrives on the console by itself: the page moves to **"Group
invitation needs attention"**, naming the group, who invited it and the role the
invitation offers, with a **Join the group** button.

Joining puts the bot in the group and does nothing else. It changes no one's role, and it
switches no capture or policy on.

What to expect:

- **"membership still settling" then a timestamp.** The join command returning and the
  membership existing are two different moments, about a second apart. The row says which
  one it has.
- **The role is reported three ways and none of them says verified.** What the invitation
  offered, what the bot actually holds, and what you expect. The page tells you whether
  the last two match and then says plainly that nothing has verified or enforced it,
  because that is step four.
- **An unwanted invitation cannot be declined from the console.** SimpleX has no reject
  command for invitations; refusing means deleting the chat in your own app. It will sit
  pending on the page until then.

Migration `026` adds one table.

### And can now accept the contact request (CCB-S4-023, D-127)

Step two. After the operator adds the bot as a contact using the step-one link, the
request now arrives on the console: the AI Bot Setup page moves to **"Contact request
needs attention"** on its own, lists the request with the requester's name, and offers
**Accept** and **Reject**.

Accepting connects the direct contact and nothing else. **It does not put the bot in any
group**; the page says so, and joining a group is the next briefing.

What to expect:

- **The page updates because a request arrived, not because you opened it.** The listener
  records the arrival, so the state is already correct when you load the page. There is no
  auto-refresh: reload to see a request that arrived while you were looking.
- **"connecting" then "connected" is not a glitch.** Accepting returns a contact; the
  contact comes up a moment later. The row says *connecting* until the core reports the
  connection, which matches what the sender's own app shows.
- **Rejecting is silent.** The SDK does not notify the sender; from their side the
  invitation simply never completes.
- **Automatic contact acceptance is stored but not honoured.** The setting exists and
  nothing reads it; every acceptance is manual. That is the safe direction and it is on
  the backlog.

Migration `025` adds one table and nothing else.

### The onboarding wizard can now create the contact address (CCB-S4-022, D-126)

`src/` changed, so this is an ordinary `sudo bash deploy.sh`. After it, the AI Bot Setup
page has the control it has been describing: for the bot marked as the primary runtime
bot, in state `configured`, a **Create the contact address** button.

Pressing it asks the running SimpleX core for the bot's contact link, stores it with the
SimpleX user it was created on, and moves the page to the Contact step showing the link
and what it is waiting for. The operator then adds the bot as a contact from their own
SimpleX app using that link. **Accepting the request is not built yet**, so the page waits
there; that is the next briefing and the page says so rather than implying otherwise.

Two things to expect rather than be surprised by:

- **Right after a restart the button reports that the core is still starting up.** That is
  the readiness gate of D-125, not a fault; it settles in about ten seconds.
- **Pressing it twice is safe.** The second press reads the existing address back rather
  than creating a second one, and the log line says which path it took
  (`contact address created` versus `contact address already existed, showing it`).

Nothing else changes, and the migration (`024`) only adds three nullable columns.

### The bot now starts differently (CCB-S4-021, D-125)

This is the first deploy that changes **how the bot starts**: it boots on the
multi-profile runtime with one profile hosted, instead of on the SDK's `bot.run`.

**Watch the first boot reach readiness.** `start()` returning is not readiness, and the
log says so at every step:

```bash
journalctl -u cinderella -n 60 --no-pager | grep -E "runtime:|Bot is live"
```

Expect, in order: `hosting profile ... how: 'adopted the core active user'` (adopted, not
created - a *created* profile on a host that already had one would mean the bot is now a
stranger with no group membership), then `startChat returned, subscribing`, then
`runtime: ready` with `readyReason: 'quiet'` roughly ten seconds later, then
`Bot is live`. **`readyReason: 'ceiling'` is a fault signal**, not a milestone: it means
the core never went quiet, and it also raises an entry on the admin dashboard.

**The bot is deliberately mute for those ten seconds.** It receives and archives
normally throughout; only replies wait, and a question asked during the window is
answered once the core settles rather than dropped.

**A SimpleX core upgrade is one way (D-282).** Back up the two core databases with the unit
stopped. Until the bot has connected on the new core, a failure is answered by restoring them and
the old revision. After it has connected, fix forward and never restore.

**Rollback.** For every other change the previous revision is the answer:
`git checkout <sha> && npm ci && npm run build && systemctl restart cinderella`.
(An earlier version of this section prescribed `BOT_RUNTIME_HOSTING=false` as the cheap
first step; D-155 removed that flag and the pre-runtime boot path it selected, so the
lever no longer exists - it would silently have reduced a multi-bot deployment to one
bot even when it did.) Check whether the bad deploy applied a migration before rolling
the checkout back: migrations are forward-only, and a revision from before one may not
read the schema it left behind.

> **Migration 013 rewrites the `messages` table.** It drops and recreates the
> generated `search` column and its GIN index, which takes an `ACCESS EXCLUSIVE`
> lock for the duration — the public archive is unavailable while it runs. That is
> seconds on an archive of this size, but check the row count before running it on
> a large one: `psql "$DATABASE_URL" -tAc 'SELECT count(*) FROM messages'`.

## The marketing site is a SEPARATE service (D-089)

Since D-089 the website is not part of this application. It has its own repository,
directory, unit, port and delivery path, and updating one does not touch the other.

**The two are delivered differently, and that is deliberate.** This repository is
public, so the VPS clones and pulls it. `cind3r3lla-site` is private on purpose (a
faithful clone of a marketing site is a phishing kit), the server holds no GitHub
credential, and `/opt/cinderella-site` is therefore **not a git checkout at all**. The
site is **pushed** from the operator's machine. Do not try to make it a checkout; that
route was considered and deliberately dropped.

| | product (this repo) | marketing site |
|---|---|---|
| on the VPS | `/opt/cinderella` (git checkout) | `/opt/cinderella-site` (**not** git; pushed tree) |
| unit | `cinderella.service` | `cinderella-site.service` |
| port | `127.0.0.1:8787` | `127.0.0.1:8788` |
| env | `/etc/cinderella/cinderella.env` | `/etc/cinderella-site/site.env` |
| delivery | `ssh vps "cd /opt/cinderella && bash deploy.sh"` (pull) | `bash deploy/push.sh` **from the site repo on the operator's machine** (push) |
| what is deployed | `git log -1` on the VPS | the `REVISION` file, written by `push.sh` |
| database | PostgreSQL | none |

`push.sh` packs the working tree, copies it over SSH, stamps `REVISION`, and then runs
every remote step itself over ssh: install, build, restart, health, and a render check
that the page actually returns HTML. **There is deliberately no deploy script on the
server** and none should be written: one would have to deploy *from* something, and
the only candidates are a git checkout there (a deploy key on a shared host, and the
pull path back) or the files already on disk, which is what `push.sh` already does
after copying. See D-091.

First install of the site, from the site repository on the operator's machine:

```bash
install -d -m 0755 /etc/cinderella-site        # on the VPS
# copy .env.example across, edit it, then from the site repo locally:
bash deploy/push.sh                            # delivers the tree and runs deploy.sh
# then, on the VPS, once the tree is there:
cp /opt/cinderella-site/deploy/cinderella-site.service /etc/systemd/system/
systemctl daemon-reload && systemctl enable --now cinderella-site
```

The site runs under systemd's `DynamicUser`, so there is **no account to create** and
no state directory to own: it reads its code and writes nothing. `site.env` holds no
secrets (origins, a log level, three feature toggles), but keep it `0640` for
consistency with the product's env file.

Point the marketing vhost at `:8788` — the current config is committed in the site
repository at `deploy/nginx-site.conf`. The console vhost
([`nginx-admin.conf`](nginx-admin.conf)) and the shared SNI splitter
([`nginx-stream-splitter.conf`](nginx-stream-splitter.conf)) are committed here.
Reload, never restart, on this shared host.

## Media remediation — run it AS THE SERVICE USER

`scripts/remediate-media.ts` writes into `MEDIA_ROOT/derived`. Running it as root creates that
tree owned by root, and the service (which runs as `cinderella`) then cannot write new
derivatives — every new image is withheld by the metadata gate and the public stream silently
loses its photographs.

```bash
sudo -u cinderella env MEDIA_ROOT=... DATABASE_URL=... npx tsx scripts/remediate-media.ts
```

If it has already happened: `chown -R cinderella:cinderella /var/lib/cinderella/media/derived`.
The boot check reports how many published items are unservable, and the service regenerates
missing derivatives on demand once it can write.

## Backup

**See [`BACKUP.md`](BACKUP.md).** It is the authority; this is the summary.

`cinderella-backup.timer` runs `deploy/backup.sh` daily at 03:30 (`Persistent=true`,
so a host that was off catches up on boot). Five archives, 14 generations each: the
archive database, `media/`, the **quarantine**, the **messaging-core SQLite** (her
SimpleX identity, and unencrypted content, so `0600` in a `0700` directory), and the
env file. Installing and enabling the units is an operator step, documented in
`BACKUP.md` §3.

**A restore is not finished when the data is back.** Re-applying deletions made after
the dump is a mandatory step, because a dump predates them and restoring it silently
resurrects content a member deleted. `BACKUP.md` §5 has the procedure, the three cases
that behave differently, and the honest limit: deletions made after the newest
surviving dump cannot be recovered from backups at all.

## Firewall

Cinderella's own surface is localhost-only (admin `127.0.0.1:8787`, Postgres
`127.0.0.1:5432`). On a shared host, review any host-wide firewall change against
the other services first — do not blanket-close ports they rely on.

## Logs

`journalctl -u cinderella -f`. Journald handles rotation. The dashboard surfaces
capture errors and failed file receipts (react before the ~48h XFTP expiry).
