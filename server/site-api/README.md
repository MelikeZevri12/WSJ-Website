# site-api: the website's own small server

The website's internal data, kept apart from the cruise API. For now that's the
**testimonials** (admin → Testimonials tab: add, edit, delete). Plain Node, no packages.

| | |
|---|---|
| Code | `server.js` (this folder; not uploaded by `deploy`, the `server/` folder is skipped) |
| Starting data | `seed/testimonials.json`: the 58 testimonials the website had on 2026-11-02 (testimonials page, home/about strip, cruise pages, Austria pages). Only used the very first time, when there's no data file yet |
| On the VPS | `~/apps/site-api` (systemd service `site-api`, 127.0.0.1:3100) |
| Data on the VPS | `~/apps/site-api/data/testimonials.json`, every change backed up first to `data/backups/` (last 100 kept) |
| Address | `https://worldschoolingjourneys.com/site-api/...` (Caddy `handle /site-api/*` in `server/Caddyfile.site`) |
| Login | The admin page's staff login. The server only checks the login token's signature with the cruise API's `JWT_SECRET` (copied into `~/apps/site-api/.env` on the server; never print it) |
| Tests | `node --test server/site-api/server.test.js` (from the `frontend` folder) |

Also the **contact form messages** (`data/messages.json`, admin → Messages, since 2026-11-12): `POST /site-api/messages` (public; sent by
`js/contact-form.js` after the email went out; only reasons partner / jobs / press / general; honeypot `website`; shares the 20-per-hour
limit), `GET /site-api/messages[?reason=]`, `PATCH /site-api/messages/<id>` `{ handled }`, `DELETE /site-api/messages/<id>` (staff login).

Also the **sign-ups** from public forms (`data/signups.json`, admin → Black Friday): `POST /site-api/signups` (public:
`{ campaign: "black-friday-2026", name, email, trips: [{ slug, title }] }`; a filled-in hidden `website` field = bot, ignored;
20 per hour per visitor; the same email for the same campaign updates that entry), `GET /site-api/signups[?campaign=]` and
`DELETE /site-api/signups/<id>` (staff login). New campaigns: add them to `CAMPAIGNS` in `server.js`.

Endpoints: `GET /site-api/health`, `GET /site-api/testimonials[?category=cruise|land_trip|port_excursion|austria_retreat]`
(public), `POST /site-api/testimonials`, `PUT` and `DELETE /site-api/testimonials/<id>` (staff login).
A testimonial: `{ id, name, fullText, shortVersion, category, featured, carousel, sortOrder, createdAt, updatedAt }`
(`featured` = marked as one of the best in admin; shown first on the website; missing on older rows = not featured; `carousel` = picked for the website carousels with the admin Carousel switch, same rules).

## Pictures uploaded in the admin (since 2026-12-08)

Cruise + journey headers, host photos, port photos and cabin photos uploaded in the website admin are kept HERE now, not in the
cruise API: `POST /site-api/pictures` `{ folder: cruises|journeys|ports|cabins|hosts|land-trips|testimonials, data: <data: URL>, name? }` (staff login; the
admin shrinks each photo to max 1600px wide WebP first) saves `data/pictures/<folder>/<name>-<8 hex>.<ext>` and answers `{ url }`;
`GET /site-api/pictures/<folder>/<file>` serves it (cached for a year: every upload gets a new name). Code: `pictures.js`.
The older pictures were copied into the website itself (`frontend/images/library/`). See backend/CLAUDE.md "Moving pictures off the API".
These files exist only on the VPS (`~/apps/site-api/data/pictures/`), like the Coming Soon photos: back them up with the data folder.

## Land trip picture editor / picture swaps (since 2026-12-12)

Admin → Trips → Land Trips → **Edit Page** opens the live trip page with `?edit=pictures`: every picture gets a Change
button (js/picture-editor.js). A new photo is shrunk in the browser and uploaded to `POST /site-api/pictures` (folder
`land-trips`); **Save** sends the trip's whole list to `PUT /site-api/picture-swaps/<trip>` (staff login). The list is kept in
`data/picture-swaps.json` (rows `{ trip, original, url, header, changedAt }`, backup per change) and read by every page from
`GET /site-api/picture-swaps` (js/picture-swaps.js): on that trip's page the picture `original` is shown as `url`; a header
swap (`header: true`) also changes the trip's cards everywhere. The page files themselves never change, so a deploy can't undo it.
Undo one: in the editor click Undo on that picture, then Save. Undo everything for a trip (VPS): remove that trip's rows
from `~/apps/site-api/data/picture-swaps.json`, then `sudo systemctl restart site-api`.
Not changed by a swap: the 1200x630 sharing picture (images/share, made by tools/seo-pages.js) and the Black Friday email pictures.

## Coming Soon trips (since 2026-11-29)

The trip ideas in the website's "Coming Soon" carousel (Home / About / Contact / Stay Updated, drawn by `js/coming-soon.js`),
managed in admin → Website → **Coming Soon Trips**: name, photo, Carousel switch, add new ones; click a trip for its sign-ups.
Code: `coming-soon.js`. Data: `data/coming-soon.json` (first start: `seed/coming-soon.json` = the 5 trips the user asked for on
2026-11-29 + Cherry Blossoms Japan switched on, the 4 older ideas switched off). Uploaded photos: `data/coming-soon-photos/`
(the admin shrinks them to 1200px WebP first), served at `/site-api/coming-soon/photo/<file>`. Deleting a trip (admin, `DELETE /site-api/coming-soon/<id>`) only marks it `deletedAt` in the file: it disappears everywhere, its slug is never given to a new trip, its sign-ups (cruise API) stay and show in Trips → Waitlist. Undo: remove `deletedAt` from that trip in `data/coming-soon.json` and restart.
A trip: `{ id, slug, name, photo, photoPosition, show, sortOrder, createdAt, updatedAt }`. `slug` is made from the name when the trip is
added and never changes (renaming keeps it): it's the trip's ID for its sign-ups and its share link.

- `GET /site-api/coming-soon` (public): the switched-on trips. `?all=1` (staff login): all of them.
- `POST /site-api/coming-soon` / `PUT /site-api/coming-soon/<id>` (staff login): `{ name, show, photoData? }` (photoData = a data: URL).
- `GET /site-api/coming-soon/link/<slug>`: the share page for `worldschoolingjourneys.com/coming-soon/<slug>` (Caddy `@comingSoon` in
  `server/Caddyfile.site` sends that address here): the trip's own title + photo for WhatsApp/Facebook previews, then on to
  `/?waitlist=<slug>`, where `js/waitlist.js` opens that trip's waitlist form.

**Sign-ups are NOT stored here:** the waitlist popup saves them in the cruise API (`POST /trip-waitlist`, tripSlug `idea-<slug>`, the same
place as before). Admin → Coming Soon Trips reads them from there per trip; admin → Trips → Waitlist leaves them out.

## Link previews for cruise and back-to-back pages (since 2026-11-11)

`preview.js`: `GET /site-api/preview/cruises/<slug>` and `/preview/journeys/<slug>` answer with a tiny page carrying that cruise's own
title, description (its Admin subtitle + dates + ship; journeys: the headline) and picture. Caddy (`server/Caddyfile.site`, `@previewBot`)
sends only link-preview robots there (Facebook, WhatsApp, iMessage, LinkedIn, X, Slack...), because they don't run the page's scripts.
Looked up live in the cruise API (cached 10 minutes), so new cruises work at once. Picture: `~/apps/website/images/share/cruises/<slug>.jpg`
(made at every deploy by `tools/share-cruise-images.js`), otherwise the header photo as it is. If the cruise API is down: a general preview.
Test on the VPS: `curl -s -A facebookexternalhit/1.1 https://worldschoolingjourneys.com/cruises/<slug> | grep og:`

## Sending emails (Black Friday code emails, since 2026-11-09)

Admin → Black Friday → **Email the Codes**: one email per family listing only their sale trips (codes + trips in
`bf-email.js`, keep in step with `js/black-friday.js`), preview, "Send Test" to any address, then "Send to N families".
Each sign-up keeps `emailed: [{ slug, code, at }]`; the server never emails a family twice for the same trip
(`bfDue` = sale trips not emailed yet) and sends one email every 2 seconds. A failed email stays "Ready" and is retried by pressing Send again.
Every email has an Unsubscribe link in the footer + List-Unsubscribe headers (one click in Yahoo/Gmail; added 2026-11-10 because the first test landed in Yahoo spam although SPF/DKIM/DMARC all passed): `/site-api/unsubscribe?id=&t=` (signed with JWT_SECRET; GET only shows a "Yes, unsubscribe me" button so link scanners change nothing, POST sets `unsubscribedAt` = never emailed again, Admin shows "Unsubscribed"). Tests get `?test=1` links that change nothing.
Files: `bf-email.js` (design), `smtp.js` (sender, no packages), `smtp-check.js` (settings check). Upload all three files when updating:
`scp server\site-api\server.js server\site-api\bf-email.js server\site-api\smtp.js melike@178.105.202.222:~/apps/site-api/`

Check the settings on the VPS without sending: `cd ~/apps/site-api && node smtp-check.js`. Live setup (2026-11-10): SMTP_HOST mail.everyavenue.com, port 587, user noreply@worldschoolingjourneys.com.
Mail settings in `~/apps/site-api/.env` (never print them): `SMTP_HOST`, `SMTP_PORT` (587 = STARTTLS; port 465 is BLOCKED going out from the VPS, checked 2026-11-10), `SMTP_USER`, `SMTP_PASSWORD`,
`MAIL_FROM_ADDRESS`, optional `MAIL_REPLY_TO` (where replies go). Without them Admin says email isn't set up and sends nothing.
The user wanted a no-reply sender (noreply@worldschoolingjourneys.com, a mailbox on the cPanel host 107.155.113.78, which signs
worldschoolingjourneys.com mail with DKIM; SPF allows that IP), announcements only: NO reply-to (user's choice); the email sends questions and opt-outs to the /contact page. Note (2026-11-09): the domain's MX
record points at worldschoolingjourneys.com itself, which since the move is the VPS (no mail server), so mail TO @worldschoolingjourneys.com
goes nowhere. Fine for a no-reply sender; to receive mail there, point `mail.` at 107.155.113.78 and the MX at `mail.worldschoolingjourneys.com`.

## Booking Request Sandbox emails (since 2026-11-21)

`frontend/sandbox.html` (worldschoolingjourneys.com/sandbox, noindex, not in the sitemap) is a practice copy of the booking request
flow (website form, booking@ inbox, family's inbox, Cruise Team dashboard) with made-up families, for redesigning how requests come in.
It never talks to the cruise API. `POST /site-api/sandbox/email` lets it send REAL test emails through the same mailbox as above,
but only to the addresses in `SANDBOX_EMAIL_TO` (comma separated, in `.env`; the first one plays booking@), with "[Sandbox]" in the
subject and a "practice only" line, max 60 per hour per visitor. Empty / missing = sandbox emails off (the page then stays self-contained).
Set it once on the VPS, then restart:
`echo 'SANDBOX_EMAIL_TO=melizevri@yahoo.com' >> ~/apps/site-api/.env && sudo systemctl restart site-api`

## First-time setup (done once)

On the PC (cmd):
```
cd /d C:\Users\admin\Desktop\website\frontend
ssh melike@178.105.202.222 "mkdir -p ~/apps/site-api/seed"
scp server\site-api\server.js melike@178.105.202.222:~/apps/site-api/
scp server\site-api\seed\testimonials.json melike@178.105.202.222:~/apps/site-api/seed/
scp server\Caddyfile.site melike@178.105.202.222:~/wsj-site.caddy
```
On the VPS (bash):
```
cd ~/apps/site-api
node -v
ss -ltn | grep -q ':3100 ' && echo "PORT 3100 IS TAKEN - stop here" || echo "port 3100 is free"
grep '^JWT_SECRET=' ~/apps/cruise-backend/.env > .env && chmod 600 .env
grep -q '^JWT_SECRET=' .env && echo "login key copied" || echo "LOGIN KEY NOT FOUND - stop here"
sudo tee /etc/systemd/system/site-api.service > /dev/null <<EOF
[Unit]
Description=Worldschooling Journeys website server (site-api)
After=network.target

[Service]
User=melike
WorkingDirectory=/home/melike/apps/site-api
EnvironmentFile=/home/melike/apps/site-api/.env
ExecStart=$(which node) /home/melike/apps/site-api/server.js
Restart=always

[Install]
WantedBy=multi-user.target
EOF
sudo systemctl daemon-reload
sudo systemctl enable --now site-api
sudo systemctl status site-api --no-pager
curl -s http://127.0.0.1:3100/site-api/health
sudo cp /etc/caddy/wsj-site.caddy ~/wsj-site.caddy.bak
sudo cp ~/wsj-site.caddy /etc/caddy/wsj-site.caddy && sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile && sudo systemctl reload caddy
curl -s https://worldschoolingjourneys.com/site-api/health
```
Both `curl` lines should print `{"ok":true}`.

## Updating the server code later

PC: `scp server\site-api\server.js server\site-api\coming-soon.js server\site-api\pictures.js server\site-api\picture-swaps.js server\site-api\preview.js server\site-api\bf-email.js server\site-api\smtp.js server\site-api\smtp-check.js melike@178.105.202.222:~/apps/site-api/`
(+ `scp server\site-api\seed\coming-soon.json melike@178.105.202.222:~/apps/site-api/seed/` the first time)
VPS: `sudo systemctl restart site-api && sudo systemctl status site-api --no-pager`

The data file is never overwritten by an update (the seed file is only read when there's no data file).
If the cruise API's `JWT_SECRET` ever changes, copy it again on the VPS
(`cd ~/apps/site-api && grep '^JWT_SECRET=' ~/apps/cruise-backend/.env > .env`) and restart `site-api`.

## Adding testimonials in bulk (import)

`import-testimonials.js` + a file in `imports/` (`{ "add": [...], "fillFullText": [{ "id", "fullText" }] }`). It only adds
testimonials that aren't there yet and fills in empty full texts, so nothing edited in admin is overwritten. Without
`--apply` it only shows what it would do; with `--apply` it needs `site-api` stopped (the running server keeps the list in
memory) and backs the data up first. Used on 2026-11-02 for `imports/2026-11-02-old-site.json` (9 reviews from the old
WordPress testimonials page that were missing + the full text of Natiera, Christina and Matea). Also `"removeIds"` (take out exact ids) and `"replaceCategory"` (take out every testimonial of that type not in `add`): used on 2026-11-04 for `imports/2026-11-04-austria.json` (the 14 new Austria Retreat testimonials replace the old 9; two Austria reviews filed as Land Trip moved over).
```
cd ~/apps/site-api
node import-testimonials.js imports/<file>.json
sudo systemctl stop site-api; node import-testimonials.js imports/<file>.json --apply; sudo systemctl start site-api
```

## Undoing a change

Every save leaves the previous version in `~/apps/site-api/data/backups/testimonials-<date-time>.json`. To go back:
`cp data/backups/<file> data/testimonials.json && sudo systemctl restart site-api`.
