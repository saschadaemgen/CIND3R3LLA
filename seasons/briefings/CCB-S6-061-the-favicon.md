# CCB-S6-061: panel, stream and demo get their favicon

Product repository, branch `main`. Small order, its own commit `feat(web): ...`. No artificial load, one check at a time, at most 4 of 16 cores, low priority, no parallel helpers. Checks delete what they created.

## What is missing

`/favicon.ico` answers 204 (`src/web/server.ts`), and no page names an icon. The Admin Panel, the stream opened directly, single posts, the login page and the online demo all stand in the tab with an empty globe.

## The files

They lie ready in `C:\Projects\_transfer\favicon\`: `favicon.ico` (16, 20, 24, 32, 40, 48), `icon-96.png`, `icon-192.png`, `apple-touch-icon.png` (180), `icon.svg` (the source, not linked). The operator chose the mark: 3R on a near-black tile, **without a ring** (he rejected the version with a ring on 2026-12-30). **Do not redraw, recolour or re-render them;** the small pictures were tuned to the pixel grid. They are the operator's own work and may lie in the public repository.

## What to do

1. The files lie with the other assets and are served under `/assets/`, which is public already, without a session.
2. `/favicon.ico` answers with the real file: 200, `image/x-icon`, cached for a day. It must still never lead through `/login`, and never touch a cookie (see the comment at the route).
3. One helper writes the lines for the head: the `.ico` with `sizes="16x16 20x20 24x24 32x32 40x40 48x48"`, both PNG files, the `apple-touch-icon`. Every document uses it: the panel (`src/web/html.ts`), the bare pages (login, errors), and the public pages (`documentHead` in `src/web/front/render.ts`, embed and permalink included). Look for every place that writes a `<head>`.
4. The addresses in the head point below `/assets/`, so the **online demo** gets them when it is built, without a change of its vhost. Build and deliver the demo in the same way as before.
5. The content policies stay as they are (`img-src 'self'` is enough).
6. The accent colour of the panel can be changed; the icon stays as it is.

## Check

- One check over every kind of page: the head names the files, each answers 200 with the right type and without a session or a cookie. Red on the code before.
- After the delivery: panel, stream and demo over https, and one look at a real tab.

## Report

In simple German, short: what is live, what you have not seen.
