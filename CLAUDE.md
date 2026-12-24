@AGENTS.md

# The Wedding Ledger

Wedding planning app for exactly two users (partner A and partner B), plus
a public invitation for their guests.

**Two audiences, one deployment, and the split is structural:**

- `src/app/admin/` - the planner, at `/admin/*`. Behind the app's own
  sign-in (M10), may read anything. `src/app/wall/` is also private but
  sits outside the group so a projector gets no sidebar.
- `src/app/(public)/` - everything a stranger can load: the landing page
  at `/` and the invitations at `/i/*`. **Served with no sign-in in front
  of it.** Reaches the database only through `src/lib/public/`, and
  `no-private-imports.test.ts` reads that exact folder to enforce it.
- `src/app/login/` - in neither group, and that is the point: it is
  unauthenticated but not guest-facing, so it may read the session tables
  that `(public)` may not.

Keeping the public surface in one folder is what makes that test
exhaustive rather than a list somebody has to remember to extend. A new
public page belongs in `(public)`, and in `isPublicPath` in `proxy.ts` -
which `proxy.test.ts` pins from both directions.

The reason this app exists is budget scenario modelling (M2) and the savings
projection (M3). Everything else is supporting structure.

## Stack

- Next.js (App Router) + TypeScript, `output: "standalone"`
- Postgres 17 via Drizzle ORM; SQL migrations checked in under `drizzle/`
- Tailwind v4 (design tokens in `src/app/globals.css` under `@theme`)
- Vitest for unit tests (`src/**/*.test.ts`)
- pnpm; deployed as a Docker container on Coolify

## Deployment

See `DEPLOYMENT.md`. Coolify builds the Dockerfile straight from GitHub -
no CI pipeline, no registry, because nothing here needs build-time
secrets. The required runtime variables are `DATABASE_URL` and
`APP_PASSWORD`.

**The app authenticates the planner itself** (M10), so basicauth in front
of it is now optional belt and braces rather than the only lock. Any
change touching routing, the proxy or the auth library needs both halves
verified afterwards: `/admin/guests` must redirect to `/login`, and `/`
and `/i/<a real token>` must return `200`.

**Check bodies, not just status codes.** A refusal that still carries the
page underneath is the failure mode a status-code check cannot see, and
it has happened once already here: letting a request past the session
gate renders the page before the layout's guard can redirect, and Next
then answers `307 -> /login` with the whole guest list in the body. So
`curl -s .../admin/guests | wc -c` belongs in the check alongside
`%{http_code}`.

`src/proxy.ts` also keeps the older lock, which matters if basicauth
stays: the public Traefik router stamps a header, and the app 404s any
stamped request that did not land on a public route. That covers the case
a path rule is most likely to get wrong - `/i/../admin/guests` matches
`PathPrefix(/i)` going in and resolves to `/admin/guests` coming out. A
carve-out that matches too much publishes everything, so the Traefik rule
needs ``Path(`/`)``, never ``PathPrefix(`/`)``.

`/_next/image` must never be made public. The optimiser fetches any
same-origin path it is handed, so opening it would serve every private
route that returns an image; the album ships its own thumbnails, made on
the guest's phone, precisely so it can stay shut.

Guest photographs live in S3-compatible object storage, not Postgres, so
**the database is no longer the whole backup surface** - the bucket is
the other half. Without the `S3_*` variables every other feature still
works and the album says it is not configured.

`/api/health` does a real `select 1`, so it reports whether the app can
actually work rather than merely that the process is alive. Coolify probes
it from inside Docker, where there is no cookie to present, so it is the
one private-by-default path exempt from the sign-in - a probe answering
"not signed in" would say nothing about whether Postgres is reachable.

Some more paths are neither public nor behind the session, because the
callers are machines with no browser: `/api/booth/photos` and
`/api/booth/guests` (the photo booth, `BOOTH_SYNC_TOKEN`, M7),
`/api/dj/bridge` (the DJ laptop, `DJ_BRIDGE_TOKEN`, M11) and `/api/mcp`
(Claude, M12). The first three check a fixed bearer token
(`src/lib/bearer.ts`), Claude's is looked up in the database.
`carriesOwnCredential` in `proxy.ts` names exactly those four, and
`isConnectorHandshake` the four Claude needs before it has a token;
`proxy.test.ts` pins both.

Note `src/db/index.ts` deliberately does **not** guard on
`DATABASE_URL`: that module is evaluated during `next build`, which has
no database. The guard lives in `migrate.ts`, which the container runs
before the server.

## Commands

- `docker compose up -d` - local dev Postgres (port 5433) and the photo
  bucket (SeaweedFS, S3 API on 9010)
- `pnpm dev` - dev server
- `pnpm db:generate` - generate migration from schema changes (never push/sync)
- `pnpm db:migrate` - apply migrations
- `pnpm db:seed` - wipe + reseed the realistic fake wedding
- `pnpm test` - unit tests

## Hard rules

- All money is integer NZD cents everywhere (DB, calculations, intermediate
  values). Format only at the render boundary via `src/lib/money.ts`.
- Every schema change is a migration file (`pnpm db:generate`), committed.
- Budget maths and the seating solver get unit tests. UI does not.
- Currency NZD; dates Pacific/Auckland. Calendar dates are stored as plain
  `date` columns and formatted in UTC (see `src/lib/dates.ts`); Auckland
  only matters when computing "today".
- **Nothing under `src/app/(public)/` may import `@/db`, `@/db/schema`,
  `@/lib/queries` or `drizzle-orm`.** All of it goes through
  `src/lib/public/`, where the readable columns are written down in one
  place. `no-private-imports.test.ts` fails the build otherwise.
- **Every exported action in `src/app/admin/**/actions.ts` opens with
  `await requireAdmin();`, as its first statement.** Not a convention - a
  server action is dispatched by the id in its `Next-Action` header rather
  than by its path, so the proxy is the wrong shape of lock for one and
  the guard inside it is the real boundary around every mutation in the
  planner. `actions-guarded.test.ts` fails the build otherwise, and pins
  the public actions as deliberately *un*guarded.
- Non-goals (do not build or scaffold): guest logins or accounts, a
  public page outside `(public)`, a vendor directory, place cards, email
  sending, mobile apps, per-person planner accounts (the two of you share
  one; a passkey records a device, not a person).

## Decisions made

- **Per-head costs and age brackets**: `per_head_cost_cents` charges adults;
  `per_child_cost_cents` overrides for children when non-null (null =
  children charged as adults); infants are always free. Scenarios store
  `adult_count` + `child_count` (not one guest_count) so this stays correct.
- **Scenario semantics**: a scenario includes every budget item at base cost
  by default. A `scenario_choices` row overrides: either picks a tier
  (`item_option_id`) or excludes the item (`excluded = true`).
- **Settings singleton**: one-row `settings` table (id always 1) holds
  partner names, wedding date, planned monthly contribution and the
  assumed outside-caterer rate. Partner names drive the side A/B labels
  and the duogram mark.
- **Guest CSV import format** (header required):
  `household,first_name,last_name,side,age_bracket,dietary_notes`.
  Households matched by name case-insensitively, created when missing.
  Existing first+last names are skipped, so re-import is idempotent.
- **Venue CSV import** (`src/lib/venue-csv.ts`) works the other way round:
  headers are matched by alias, because a shortlist arrives as somebody's
  research spreadsheet and reshaping it by hand is where the errors get
  in. See the M8 section.
- **rsvp_status**: pending / attending / declined.
- **The budget is priced for the actual yeses** (`countsFromGuestList`):
  attending adults and children only, never anyone still to reply. The
  venue pages start from the same count.
- **Migrations in prod**: the Docker entrypoint runs a bundled `migrate.js`
  (esbuild output of `src/db/migrate.ts`) before starting the server.
- **The dev DB** listens on 5433 to avoid clashing with any local Postgres.

## Budget maths (M2)

`src/lib/budget.ts` is the single source of truth for what the wedding
costs and is the most heavily tested module in the repo. It is pure: no
DB, no React, integer cents only. Anything that needs a number asks it.

- `computeLine` / `computeBudget` - fixed + perAdult x adults +
  perChild x children, per item, with tier overrides and exclusions.
- `marginalAdultCents` / `marginalChildCents` - what one more guest costs
  across the whole budget. This is the number that decides the B-list.
- `tierStops` / `activeTierIndex` - the stops for an item's tier slider.
  Base costs only get their own stop when no tier reproduces them.
- `compromiseOrder` - combined priority ascending, then cost descending;
  already-cut lines sink to the bottom. `isContested` flags a priority
  gap of 2 or more. `cumulativeSavings` gives the running "cut to here".
- `compareBudgets` - per-line deltas against the first scenario given.

The modeller (`/admin/budget`) holds guest counts and tier choices in client
state and recomputes on every change, so nothing round-trips to the
server until you save a scenario. `/admin/budget/scenarios` compares two or
three; `/admin/budget/compromise` ranks the cuts. Scenario selection is in the
URL (`?s=`) on both, so a view can be shared between the two of you.

Budget item and tier CRUD was not in the M2 brief but is included: the
budget table is unmaintainable without it. Scenario choices store only
overrides - an item at base costs has no row.

## Savings projection (M3)

`src/lib/projection.ts` is the second pure, heavily tested module. The
question it answers is *not* "will we have saved enough by the wedding" -
it is "is the balance ever negative on a day a payment falls due".

- `projectCashflow` walks today → wedding date event by event and returns
  the balance curve, the first negative date, the low point and totals.
  Opening balance = contributions banked less payments already settled.
- `requiredMonthlyContribution` solves for the smallest monthly amount
  that keeps every payment date solvent. At each due date the money
  available is opening + one-offs + M x (contributions landed by then),
  which gives a lower bound on M; the answer is the largest bound. A
  naive total/months figure is wrong and will bounce an early payment.
  Payments falling due before any contribution lands are reported in
  `unreachable` - no monthly plan fixes those, only a lump sum.
- **Convention**: a contribution and a payment on the same date apply
  contribution first. Money in on the 1st covers a bill due the 1st.
- `ceilDiv` is exact: `Math.ceil(a / b)` can land the wrong side of an
  integer, so the quotient is corrected with integer multiplication.

The savings page recomputes client-side as the contribution slider moves;
"Save as the plan" persists it to settings. Payments and contributions
get CRUD here (again not in the brief, but the projection is frozen
without them), plus a paid/unpaid toggle.

### The projection chart

Inline SVG in `src/app/admin/savings/projection-chart.tsx` - no chart library,
which keeps it self-contained and on-palette. It is a **step** line: the
balance is flat between events and jumps on each one, which is what
actually happens. Positive and negative regions are split exactly at zero
with two clipPaths rather than by interpolating a crossing point.

Colour is `--color-plot-positive` / `--color-plot-negative`, a validated
diverging pair (see the note in `globals.css`). Do not swap in the softer
UI greens - they fail the chroma floor and read as gray as marks. Meaning
never rests on colour alone: position against a labelled zero line is the
primary encoding, with hatching on the overdrawn region and a direct
"Short from <date>" label reinforcing it.

## Seating solver (M4)

`src/lib/seating.ts`. The objective function, which is the whole design:

```
cost =  2000 x (guests left without a seat)
     +  1000 x (seats each table is over capacity, summed)
     +    Σ    the weight of every violated constraint
     +     3 x (extra tables each household spills into)
```

- Constraints are binary: `together` breaks when the pair sit apart,
  `apart` breaks when they sit together, costing the weight (1-10). That
  is what makes weights mean something - one broken "absolutely not"
  outranks five broken "would be nice", so the soft rules go first.
- Capacity is **soft but expensive**, not forbidden. At 1000 a seat it
  dominates any realistic pile of weights, but keeping it soft lets the
  annealer pass through infeasible states instead of getting stuck. When
  the seats genuinely do not exist it overfills rather than stranding
  someone (2000 > 1000) and reports it.
- The **household term is an addition to the brief**, adjustable in the
  UI and settable to 0. Without it, few constraints over many guests
  leaves the objective nearly unconstrained and families get scattered.
- Simulated annealing with a seeded PRNG (`mulberry32`) so runs are
  reproducible and testable. `scoreAssignment` is the reference cost;
  `SolverState` tracks the same number incrementally (only the tables,
  household and constraints a move touches). A test pins the two
  together - if you change the objective, change **both**.
- Pinned guests are excluded from the movable set entirely. A pin wins
  even when it forces a constraint to break, and the report says so.
- Seats attending, non-infant guests. Infants sit on laps, consistent
  with the budget treating them as free.

A real run is ~40ms for a wedding-sized problem, so it runs in the
browser on demand; "Save arrangement" persists seats and pins together.
Constraints naming someone who is not being seated are filtered out
before they reach the solver - they can be neither met nor broken.

`buildReport` is the "never silently produce a bad arrangement" half:
violations with both names and both tables, sorted loudest first, plus
over-capacity tables, unseated guests and split households.

## Timeline and calendar (M5)

`src/lib/timeline.ts` holds `TIMELINE_TEMPLATE`: every task defined by
how long *before* the wedding it wants doing, so the whole plan falls out
of one date. `generateTimeline` dates it backwards and **skips titles
that already exist**, so the button is safe to press again after you have
edited things - it fills gaps and never touches what is already there.

**No jurisdiction-specific legal deadline is encoded anywhere.** The
marriage licence carries a placeholder date, `needsConfirmation`, and a
note saying to look up the real rule. Tests assert the template mentions
no country, no "N days", no fee and no registry wording - if you extend
the template, keep it that way.

Because the wedding is usually nearer than the longest lead time, freshly
generated plans legitimately land tasks in the past. They show as Overdue
rather than being clamped to today: "you are behind on this" is true and
useful, "do this now" would not be.

`src/lib/ics.ts` writes the subscribable feed served at
`/admin/timeline/tasks.ics`. The two things that quietly break real calendar
clients are both handled and both tested: **line folding at 75 octets**
(bytes, not characters - a single macron shifts the boundary, and a fold
must never split a character) and TEXT escaping (backslash first, then
`;` `,` and newlines). All-day `VEVENT`s with stable per-task UIDs so
subscribers update rather than duplicate; done and undated tasks are
left out. A calendar client cannot use a passkey, so this is the one
private route that also accepts the app password over HTTP Basic - the
subscription URL carries it (`https://ledger:<APP_PASSWORD>@host/...`).
See `allowsAppPasswordAuth` in `proxy.ts` and the M10 section.

Shared calendar arithmetic lives in `src/lib/iso-date.ts` and works on
the date string, never a `Date` in some local zone, so a date cannot
drift a day because of where the server is. `addMonths` clamps to the
end of a shorter month.

## Run sheet (M6)

**One canonical timeline.** `run_sheet_items` is the day; a recipient's
sheet is that timeline filtered through `run_sheet_item_recipients`.
There is deliberately no per-recipient copy of the schedule that could
drift out of step - edit a moment once and every sheet follows. An item
with no recipients stays on the master sheet only.

`src/lib/run-sheet.ts` is the pure half (times, ordering, filtering,
problem detection). `findProblems` reports a **double booking - the same
recipient due in two places at once** - not a bare overlap. Overlapping
stretches are normal (hair and makeup at the house while the caterer
loads in at the venue); flagging those trains you to ignore the panel.

### PDFs

`src/lib/run-sheet-pdf.ts` renders with pdfkit. Two things matter:

1. **Fonts are vendored TTFs** in `src/assets/fonts` and embedded. The
   PDF standard-14 fonts are WinAnsi-encoded and cannot represent a
   macron, which would mangle "Kōwhai" and "pōhutukawa". Do not switch to
   the built-ins to save 168KB.
2. **pdfkit is in `serverExternalPackages`** (next.config.ts). It reads
   its own font metrics off disk when a document is constructed;
   bundling rewrites those paths and construction fails with ENOENT.

The Dockerfile copies `src/assets/fonts` explicitly - the fonts are read
from `process.cwd()` at request time and standalone output tracing does
not know about them. If you change where fonts live, change both.

Sheets are generated per request at `/admin/run-sheet/[recipient]/sheet.pdf`,
with `everyone` for the master copy, so a download always matches what
is on screen.

## The public invitation (M7)

The one part of this app a stranger could load. Everything about it is
shaped by that.

- **The landing page at `/` is the front door**, and says the least it
  can: names, date, the *town* (not the address), and "use the link we
  sent you". A guest who has mislaid their link meets that instead of a
  404 and a fright. It carries a quiet "Planning" link to `/admin`,
  which is only a URL - the password still stands in front of it.
- **The planner moved to `/admin/*`** to free up `/`. That is a routing
  convenience, not the security boundary; see the Deployment section.
- **The link is the credential.** `households.invite_token` is 100 bits
  from `crypto.getRandomValues` over a 32-character alphabet with every
  confusable pair removed (`src/lib/invite-token.ts`) - tokens get read
  aloud down the phone. No accounts, no sessions, no email. Null means no
  link has been minted, which is what "not invited" looks like from the
  guest's side.
- **`public_site.published` is a kill switch and defaults to off.** An
  unpublished site 404s every link, including ones already sent. A
  wedding site that goes live before anyone meant it to is the failure
  worth engineering against, so the safe state is the default. The one
  exception is the dance floor's venue QR code (M11), which has its own
  secret and its own switch.
- **`src/lib/public/` is the only way in.** `queries.ts` names every
  column a guest may read; `mutations.ts` holds the only writes a
  stranger can cause, and each one re-resolves the household **from the
  token** rather than trusting an id in the form.
- **The schedule is the run sheet.** `run_sheet_items.guest_visible`
  picks the moments; `guest_note` is what guests are told about them.
  The time, title and place are shared, so the two audiences can never
  disagree about when the ceremony is - but `detail` is written for
  suppliers ("power is on the north wall") and is never published.
- **Photographs** go to Cloudflare R2 (any S3-compatible bucket works;
  SeaweedFS stands in locally, since MinIO stopped publishing images)
  via a presigned PUT, so the browser uploads straight to the bucket
  and a hundred guests on marquee wifi are not funnelled through the
  VPS. **PUT, not the S3 POST-with-policy form**,
  because R2 answers 501 to that form. The difference that matters: a
  policy accepts a size *range*, a signature accepts one exact size, so
  the uploader asks for a ticket per blob and `createUploadTicket` signs
  `Content-Type` and `Content-Length` explicitly - the presigner leaves
  the type unsigned by default, and an unsigned type is a ticket for
  anything. The 8MB cap is applied where the ticket is minted, and the
  bucket enforces the rest. The SDK client sets both checksum options to
  `WHEN_REQUIRED`: recent SDKs attach CRC32 headers R2 does not
  implement. `src/lib/image-prep.ts` re-encodes
  on the device first, which fixes HEIC, size, EXIF rotation and the GPS
  tag in one pass. The bucket stays private and the app streams every
  image, so hiding one takes effect immediately instead of racing a
  signed URL. Moderation is hide, never delete.
- **Two serving routes on purpose**: `/i/photo/[id]` refuses anything
  hidden (public), `/admin/photos/[id]/image` does not (behind the
  sign-in), or the couple could not see what they had hidden in order to
  unhide it. Each has a `/thumb` twin for grids. **`next/image` is
  banned everywhere by lint**, the planner included: the optimiser
  fetches its source server-side without the browser's cookie, so on a
  private route it gets the sign-in page and answers 400 "isn't a valid
  image". Plain `<img>`, always.
- **The photo booth drops into the same album.** The booth at the venue
  (`~/Projects/photo-booth`, a separate project) POSTs each finished
  session's photograph and thumbnail to `/api/booth/photos` with
  `BOOTH_SYNC_TOKEN` as a bearer; the route checks the token and the
  bytes (`src/lib/booth.ts`, pure and tested), puts both in the bucket
  under the same key shape as a guest's upload, and inserts an ordinary
  `photos` row with `booth_session_id` set and "The photo booth" for a
  name, so the album, the wall and hiding need no special case. The
  column is unique: a retry or the attendant's "send again" replaces
  the objects and keeps `hidden` and `created_at`. The booth's QR code
  opens `/i/booth/[id]` (under `/i`, so public like the album; `booth`
  is five characters and can never be a token), which shows the print
  with a save button, polls itself while the upload is still on its way
  (`refresh.tsx`), and 404s when the site is unpublished or the photo
  hidden. `/api/booth/photos` is neither public nor behind the session:
  `carriesOwnCredential` in `proxy.ts` lets it through to its own token
  check, and lets the public router's stamp through too, because a booth
  cannot type a basicauth password.
  Unlike a guest the booth uploads *through* the app, not on a ticket:
  there is one of it, and checking before storing is worth the hop.
- **A booth photograph can carry a household's name.** A guest holds
  their invitation's QR code up to the kiosk's camera; the booth asks
  `POST /api/booth/guests` whose link it is (a name or a 404, checked
  with the same token through `src/lib/booth-door.ts`), then sends the
  link as `guest` with the photographs, and the drop files them under
  that household (`household_id`, and its name as `uploader_name`). The
  token is resolved here both times, never a name taken on the booth's
  word; a link that names nobody costs the photograph its name, not its
  place; and a resend without one keeps the name it had. The invitation
  link and not the dance floor's venue code, because that code is the
  same picture for everybody. `/i/[token]/code` shows the link as a big
  QR for a guest who has only their phone, linked from the album and,
  once it opens, the invitation, while the booth is set up.
- `/wall` sits outside `admin/` so a projector gets the picture and no
  sidebar. It is still private: the laptop driving the marquee screen
  signs in once and the session outlasts the night.

### The link preview

`src/app/(public)/opengraph-image.tsx` is the picture every messaging
app shows when a link to the front door or to a household's invitation
is pasted into a chat. It applies to the whole `(public)` tree and is
**generated at build time from nothing but the artwork**: the layout's
own rule that a preview must carry no names, date or address holds for
it too, so it shows the stationery - the sealed envelope on the washed
sheet, the wax unbroken, a print of the two of you laid beside it, and
"You're invited" on the envelope in Marcellus, read off the vendored
TTF the run sheet PDFs use.

- **The seal carries the rings, not the initials.** Same blot and die
  as `wax-seal.tsx` (exported from there so the two stay one seal),
  same inverted lighting, and the app icon's reading of the duogram
  struck into the wax: its meaning, not its letterforms, which is what
  a preview may carry.
- **Everything drawn is SVG built by hand, handed to satori as an
  image.** The renderer behind `ImageResponse` does flexbox, type and
  shadows and nothing else - no filters, no blend modes, no CSS
  variables - so the wash, the grain, the envelope's crease and the wax
  are written as markup with the theme's colours copied in from
  `globals.css`. Change a token there and change it here.
- **The florals are read as PNG** (`src/assets/og/`, derived from the
  webp masters at 480px) because the rasteriser cannot decode webp.
  The wash under them is the same five layers as `--wash-layers`, so
  their feathered edges still vanish.
- **The photograph** is `src/assets/og/couple.jpg`, cropped to 3:4
  around the two of you and saved without its EXIF before it is
  committed - the whole frame is mostly lawn, and the original's
  metadata says where it was taken. With no file there the print is
  left blank rather than the build failing.
- **The URL carries a hash** (`/opengraph-image-1c1a04`), which Next
  adds to any generated metadata route, so `isPublicPath` matches the
  name plus six hex characters and nothing else, and the Traefik
  carve-out in `DEPLOYMENT.md` uses a prefix for the same reason.
- **`metadataBase` is read off the request** (`requestOrigin`, shared
  with the passkeys' relying party). Without it Next prints
  `localhost` into `og:image` and every preview is blank; with a
  configured value the same image could not serve two domains.

### Song requests

The reply card asks for up to three songs (`MAX_SONG_REQUESTS`), picked
from a music catalogue through an autocomplete or typed in when the
catalogue does not have them. `song_requests` is one row per song per
household, replaced whole with every reply; the old one-line
`households.song_request` was carried across as typed requests.

- **The catalogue is Deezer's public track search** (`src/lib/song-search.ts`),
  and that file is the only one that knows it. Discogs was the first
  thought and was set aside: it catalogues *records*, so a title search
  returns pressings, and an album track that was never a single does
  not come up at all. Deezer needs no key. The browser never calls it:
  `/i/[token]/songs` checks the token first, throttles per token,
  caches answers in-process and annotates them with what other
  households have asked for.
- **The catalogue's order is not used.** Deezer's own ranking ignores
  how often a track is played, so ABBA's "Dancing Queen" came after a
  soundtrack version and two unknown covers, and "perfect" offered a song
  that matched on its lyrics. The server takes fifty hits and
  `rankSongs` (`src/lib/song-ranking.ts`, pure and tested) orders them:
  every word typed found in the title or artist first, then how much of
  the title (or the artist) was typed, then popularity. Karaoke, cover
  mills and sped-up edits keep a quarter of their popularity, live and
  remixed versions a little over half, unless the query asks for one.
  One row per recording, the best release of each. Fifteen rows are
  offered (`SEARCH_LIMIT`); both pickers scroll. Its matching key is
  its own and is not `songKey`, which is stored.
- **"Already on the list" is a matching key, not an id.** `songKey` in
  `src/lib/songs.ts` (pure, tested) drops case, punctuation, diacritics
  and version tags - "(Live)", "[Remastered]", "- Radio Edit" - and
  sorts the words of title and artist together, so a typed "ABBA -
  Dancing Queen" and a picked one agree. A dashed suffix only counts as
  a version tag when it says so, or the typed form would lose its
  title. The catalogue's track id is stored for provenance and never
  looked up. A guest is told a song is already asked for, never by
  whom, and only for songs they searched for themselves.
- **Typing is always a way in**, offered as the last row of every list,
  so an obscure song or a catalogue outage never blocks a reply. A
  typed request with no artist keys on the title alone and does not
  match a picked one - "Hallelujah" is not a song anyone can be sure of.
- `/admin/invitations` shows a household's songs inside its reply, and
  `/admin/invitations/playlist` is the whole list turned the other way
  round - by song, with the households that asked for each and a count
  where they agree (`buildPlaylist` in `songs.ts`, pure and tested).
  Requests are per household, never per guest: the card is one reply for
  everyone on it.

### The card as a whole (the second pass)

The first pass made the invitation a page of type with an envelope in
front of it. The second pass made it one object - a card you can hold -
and gave the long page a way to be *used* as well as read.

- **The date and the time are both set in figures**: "Saturday 20
  March 2027" over "at 2:30 pm", through the same `formatTime` the run
  sheet uses. Both were once spelled out - "the twentieth of March, two
  thousand and twenty-seven", then "at half past two in the afternoon" -
  and both were cut: the words read as stiff rather than formal, and a
  guest should never have to parse prose to find when to turn up. The
  figure on the card is the same figure the at-a-glance strip and the
  programme show, so the three can never disagree.
- **The card is addressed** ("An invitation for Ngata Whānau") and the
  couple's welcome is set as a letter to that household. The envelope
  carried the name; a guest who skipped the seal still knows this one
  is theirs.
- **A double rule frames the names** (`Frame`, `FrameCorners`), inset
  in pixels so the gap is even on a tall phone-width box. It fades up
  whole, paused under `main[data-envelope="pending"]` with the names.
  Drawing it on as a stroke was tried and cut: a box caught with two
  sides missing reads as broken, not as ruled, and structure must never
  be seen half-built. Reused on the reply card, the uploader and the
  front door, so the frame is *the* device of the second pass the way
  the sprig was of the first.
- **The at-a-glance strip** is the information architecture: when,
  where, wear, reply by - the four facts a guest comes back for at
  eleven at night - each a link into its section. It sits under the
  welcome, before the day in full.
- **The ribbon** (`ribbon.tsx`) follows the reader once the card's face
  has scrolled away: monogram, the sections that exist, the reply. It
  is anchors into one page, never routes, so the invitation stays one
  shareable URL and the back button behaves. Scroll-spy is a rAF-throttled
  measure of which section's top has passed 40% of the viewport - the
  heading you scrolled past is the section you are in. Smooth anchor
  scrolling is keyed off `main[data-invitation]` so the planner's tables
  still jump.
- **The day is a programme**: a brass spine with a seed at each moment,
  the ceremony's seed a lozenge. Times in the display face, never mono -
  mono is the planner's figure style and reads as a run sheet, which is
  what this is *made from* and must not look like.
- **The reply is a reply card**: "Accepts with pleasure" and "Declines
  with regret" with the printed tick box, fields as ruled underlines
  (`field-line`) rather than boxes, and on success the couple's wax seal
  stamped under the form. Same radio semantics as before - "not ticked"
  and "cannot come" are still different answers.
- **No cards.** `Panel` is gone from the invitation; the travel and
  accommodation notes are a `Spread` - two leaves of a folded programme
  divided by a hairline. A rounded box with a shadow is the planner's
  furniture and reads as a website on stationery.
- **Blocks arrive as you reach them** (`Rise`), on the same
  `view()`-or-`data-shown` path as the marginalia, so there is one
  fallback and reduced motion switches one list off. The rise runs over
  a fixed 30vh of scroll (`entry 0% entry 30vh`), not a share of the
  block's own height: written as a percentage, a section heading was
  over in under one turn of a mouse wheel and simply appeared, while the
  reply card stayed translucent for most of a screen.
- **The album lays prints at their own proportions** in justified rows,
  using the width and height recorded at upload so nothing reflows. The
  invitation shows the three latest fanned on the table, each opening
  the album on itself. The uploader takes a drop as well as a tap.
- **One gallery, two audiences.** `src/components/gallery/` is the album
  and the planner's `/admin/photos` alike; `source` picks the routes
  (`/i/photo` refuses hidden photographs, `/admin/photos` does not) and
  the planner adds Hide/Show on each tile and in the lightbox. Rows are
  flex items whose grow and basis are both the aspect ratio - every tile
  in a row the same height with no measuring - because CSS columns read
  top to bottom and broke "newest first". The open photograph is
  `?photo=<id>`, pushed on open, so a phone's back gesture closes the
  lightbox and a link to one photograph opens on it. The lightbox is a
  three-slide track (swipe along, pinch or double-tap to zoom, drag down
  to put it back); its pan and zoom arithmetic is `src/lib/gallery.ts`,
  pure and tested.
- **The front door is a calling card**: the unbroken seal at the head,
  names, the date, the town - and nothing more than before.
- **The venue is drawn** (`lodge.tsx`): Pencarrow Lodge from the
  ceremony lawn, in the sprig's brass line, sitting above the venue's
  name on the card's face and above the town on the front door - the
  vignette an engraved letterhead carries. Tone is hatching computed
  per face (`hatch`), nothing is filled, and the hills behind are
  *clipped out of* the house's silhouette rather than painted over
  with paper: a paper-coloured fill would show as a lighter patch on
  the wash. It does not draw itself on - it is far more line than the
  ornament and `stroke-dashoffset` over it would be the repaint the
  note in `globals.css` warns against - so it rises with the type. It
  is a drawing of one building, so `isVenueDrawn` shows it only while
  the venue name in settings says the wedding is there; the seed's
  fake wedding is elsewhere and does not show it.
- **The dress code is drawn too** (`attire.tsx`): four garments on a
  rail - a dress to the knee, a suit with its tie, a coat, a pair of
  low shoes - and eight colour dabs, under the phrase. Examples, not a
  uniform, and chosen for an exposed coast: the coat hangs where a sun
  hat would on a lawn. Found artwork was looked for first and set
  aside: what is free is felt-tip clip art, pencil scans, or the
  Rijksmuseum's 1930s fashion plates, which are pictures of 1931. Like
  the lodge it is a drawing of one dress code, so `isCocktail` shows it
  only while the dress code in settings says "cocktail"; change that
  and it goes rather than illustrating something else. The hanging
  three sway from the hook (`idle-sway`, a fraction of the bow's
  swing); the shoes lie still.

### The third pass: the card answering back

The first two passes moved on the clock and the scrollbar. This one adds
the few things that move because the guest did something, and takes
one thing away.

- **Tapping the envelope is handled by the stage, not the seal**, and
  that is a bug fix before it is a flourish. The seal lives in the
  subtree the camera drifts in Z, and while the drift has it more than
  a pixel behind the camera's own plane, Chrome hands hits at the wax
  to the wrapper instead: the seal was dead for the first several
  seconds of every visit and then quietly started working. Every tap
  lands somewhere inside the stage whatever the compositor decides, so
  the stage listens; the wrappers are `pointer-events: none` as belt
  and braces; the seal stays a `<button>` for the keyboard and the
  screen reader, and Skip stops propagation so it is not read as the
  tap. The whole envelope is the target, which on a phone is simply
  right.
- **The seal beckons** - two small nudges every five seconds, on the
  drawing rather than the button so the hover scale still composes.
- **Things lean towards the pointer** (`Tilt`, `tilt.tsx`): the
  envelope while it is sealed, and the front door's calling card. It
  only writes `--tilt-x` and `--tilt-y`; the class decides what they
  do, which is what lets the same component sit inside the stage's 3D
  context without adding a perspective of its own. Pointer-only and
  reduced-motion-aware at the listener, so a phone never pays for it.
- **The countdown counts up to itself** (`Countdown`, `countdown.tsx`),
  server-rendered as the true figure and written straight into the
  text node. It waits for the envelope, like everything else above the
  fold, and on the day it says "Today" instead of counting to nothing.
- **The reply is stamped, and an acceptance gets petals.** The seal
  comes in large and lands small and a few degrees off square, the way
  a hand-pressed one does; the words underneath rise after it. If
  anyone in the household is coming, `Petals` lets two dozen of the
  sprig's own leaves fall in sage, rose and brass over the last lines
  of the card. Not confetti - paper shapes in primary colours are the
  wrong register - and laid out from a table, not a random source, like
  everything else drawn here. The tick on each choice is a single
  stroke drawn on with the same `pathLength` dash arithmetic.
- **Small answers**: a fact's emblem nods when reached for; each moment
  of the day sets its seed on the spine as it comes up; an answer rises
  under its question; the fanned prints are links into the album that
  straighten and lift in the hand. The prints' angle and lift are
  registered properties (`@property`), which is what lets a hover move
  a transform that belongs to a scroll-driven animation.
- **The ornament no longer draws itself on.** The sprig under every
  heading used to arrive stalk-then-leaves as you scrolled, and it was
  cut: eight headings of the same drawing-on reads as a loading
  indicator, and it was the one paint-level animation on the page. The
  sprig is simply there; the sketches still arrive.

### The invitation's design

Same paper, ink and brass as the planner in an entirely different
register: the planner is a ledger, this is the card that came in the
envelope. Generous, one idea per screen, mobile-first.

- **The signature is breaking a wax seal.** An envelope addressed to the
  household, the couple's duogram struck into the wax, and one
  orchestrated sequence on tap - the wax cracks along an irregular fault
  and falls, the flap swings open on its lining, and the invitation comes
  up underneath as the envelope goes.
- **The framing is macro, and the camera moves.** The envelope is sized to
  run off the edges of a phone (`190%`), because a 1.42:1 envelope on a
  portrait screen is otherwise a band across the middle, and the whole
  flourish is only worth having if it reads as an envelope you are
  holding. The dolly is `translateZ` under the stage's perspective, not
  `scale`: the distance changes, so the foreshortening changes with it,
  and that is most of the difference between a cinematic open and an
  animated one. It pans down as the flap swings, because a flap this size
  needs headroom that does not otherwise exist.
- **Nothing slides out of it.** A card rising was tried and cut: at this
  framing a C6 card covers all but the corners of the envelope, so it hid
  the lining the flap had just uncovered and arrived at the same moment
  as the invitation it was standing in for. The envelope opens, and what
  is inside it is the page.
- **The lining is painted on the envelope, not on the flap.** A flap
  standing open at 138 degrees is nearly edge-on and lands above the
  envelope; what a lined envelope actually shows you is the *throat* -
  the area the flap was covering. `.envelope-throat` carries it and fades
  up as the flap comes off, and the flap's own underside merely agrees.
  Sage and rose, meeting under where the wax was.
- **Nothing in the moving subtree blends or filters.** `mix-blend-mode`
  makes the compositor read back what is underneath on every frame, which
  is free over a still page and the difference between running on the GPU
  and not over a subtree rotating in 3D; `filter` additionally flattens
  the 3D context and would take the flap's two faces with it. So the
  envelope uses `grain-stock` rather than `grain`, and the fold is drawn
  as an offset triangle on the panel beneath rather than as a
  drop-shadow. If you add either back here, you have put the jank back.
- It is rendered **under** the server-rendered invitation, so `<noscript>`
  removing it leaves a working page. A cookie records that it has been
  opened and the *server* then leaves it out entirely, so a returning
  guest never sees it flash past. The same cookie sets
  `main[data-envelope]`: the invitation is held at zero opacity only while
  something is actually over it, and released into `content-reveal` as
  the envelope fades, so the two cross instead of leaving a blank frame
  between them. `<noscript>` releases it too, or a browser that will
  never run the script would never get it back.
- `wax-seal.tsx` is drawn deterministically - no RNG, because it renders
  on both server and client. What makes it read as wax is the lighting
  being inverted between surfaces: the blot is domed (lit upper left),
  the die impression is recessed (lit lower right), the monogram stands
  proud again. Get those the same way round and it collapses into a
  sticker.
- Four CSS traps, all commented at the point of use: SVG `<g>` needs
  `transform-box: fill-box` or percentage translates never apply;
  `preserve-3d` means depth, not `z-index`, decides what occludes - hence
  the flap's `translateZ(2px)` and the seal's `translateZ(4px)`, without
  which the flap swallows the top half of the wax holding it shut - and
  **no two surfaces share a depth** (back -2, front 0, lining 1, flap 2,
  seal 4; the flap's shading is the face's own `::after`, not a third
  sibling), because two planes at exactly the same depth are left to the
  compositor to order, and a depth-buffered one fights it out per pixel
  on every frame the envelope tilts under the pointer;
  `backface-visibility: hidden` is right on the flap's *two* faces and
  was wrong on the one face it used to have, where it made the flap
  vanish mid-swing; and a box deliberately wider than its container
  cannot be centred by `justify-items: center`, because grid and flex
  both fall back to start-alignment for an overflowing item - which
  parks the envelope against the left edge on exactly the narrow screens
  the bleed is for.
- **Watercolour, over the engraving.** The invitation, the landing page
  and the envelope are printed on a washed sheet with painted corners.
  Three watercolour clusters live in `src/assets/florals`, cut from one
  sheet of licensed stock artwork (`17cc.eps`, rendered with Ghostscript)
  so they agree about light, palette and brush. Two rules come with them:
  - **They are not cut out.** Each carries its own wash and is feathered
    on the two edges facing into the page; the other two bleed off. That
    is why they have no silhouette to give them away - and why one only
    works on top of `wash`, whose `--wash-layers` are *sampled from these
    files*. Put a corner on plain paper and its feathered edge becomes a
    visible rectangle of blush. Change either and resample the other.
  - **They go through the bundler, never `public/`.** A static import is
    emitted under `/_next/static/`, which `isPublicPath` already allows;
    a file in `public/` is served from a path the proxy blocks for
    exactly the guests these pages are for. It also keeps `next/image`
    out of it, which matters: `/_next/image` is deliberately not public.
    Nothing under `(public)` may use `next/image`, and the two `<img>`
    tags carry an eslint-disable saying so.
- **The clear middle is the layout.** Type is centred in what is left
  *above* the painted corners, not in the box - hence the lopsided
  `pb-[min(calc(40vw+1.5rem),19rem)]` on the invitation's header. The
  padding tracks the corner's own height, because the corners are sized
  as a fraction of the width; a vh-based gap leaves a hole on a phone and
  still crowds on a laptop. Below the corners a gradient fades the card
  into the page, or a cluster sliced flat against the header's bottom
  edge reads as a mistake rather than as bleed.
- **The ornament is drawn, not placed** (`sprig.tsx`). A botanical spray
  in brass line - stalk, five leaves, a curled tendril, three seeds -
  mirrored about the lozenge the ornament has always had, which is now
  the pivot the two sprays grow out of. It is the gold line vocabulary
  from the painted corners, on its own. It stands alone: the hairline
  rules that used to flank the lozenge are gone, because a flat rule
  butting into the sprig's end curl reads as a line that ran out rather
  than as a finished ornament.
  - Drawn rather than cut out of the artwork because it had to be: the
    gold line in those files runs *behind* the painted leaves, so any
    crop takes green with it. Drawing it also means it recolours,
    rescales and costs nothing.
  - Deterministic like `wax-seal.tsx`. The leaf geometry is computed from
    base/tip/width, but there is no RNG, so the server and client agree.
  - The stroke weights are set for the size it actually renders at, a
    little over 120px wide. Much smaller and the leaves close into a
    smudge, which is why `Ornament` sizes it in rem rather than letting
    it take the height of a line of text.
- **The emblems are drawn too** (`motifs.tsx`), and sit at the heart of a
  section's ornament in place of the lozenge - rings on the RSVP, flutes
  on the day, a gift on gifts, a camera on the album. The subjects are
  the ones every wedding clip-art set has; only the hand is different,
  and that is the whole point. Packs of wedding iconography are almost
  invariably felt-tip doodles - thick, wobbly, cheerful - which is a
  register at war with Marcellus and a watercolour corner. Drawing them
  in the same fine line as the sprig is what lets the page have
  illustrations at all.
  - `motif` on `Section` is optional on purpose. A section with nothing
    obvious to draw gets the plain lozenge rather than a laboured
    metaphor, and the page is better for the odd plain one.
  - Each is drawn in its own 24x24 box and sets no stroke width, so the
    caller picks weight and colour. `Sprig` widens from 120 to 144 units
    when it carries one, which is the only thing the emblem changes.
- **Marginalia, in a second hand** (`src/assets/sketches`, `Sketch`). Six
  pen-and-ink drawings - two doves, a heart, a ribbon, a candelabra, a
  bow - hung in the white space beside a section at 30-40% opacity. They
  are deliberately *not* the engraved line of the sprig: they are looser,
  and that only works while they stay rare. One or two down a long page
  read as something pressed between the leaves; a dozen would read as a
  sticker sheet and would start arguing with the ornament, which is the
  thing doing the structural work.
  - Vector, brass baked in, `<img>` through the bundler like the florals,
    and ~40KB for all six. Nothing is inlined into the HTML.
  - On a phone there is no margin to hang in, so they fall behind the
    text column and behave as a watermark rather than being cropped off.
  - **They arrive as you reach them**, on `animation-timeline: view()`
    where it exists - the compositor drives it, with no listener, and the
    drawing tracks the scrollbar rather than merely being triggered by
    it. The two above the fold have nothing to scroll into and run on a
    clock instead.
  - **`view()` is not everywhere yet**, and this page is opened by a
    hundred guests on whatever browser came with their phone - Firefox
    has no support at all. So `@supports not (...)` holds each flourish
    at its opening state and waits for `data-shown`, which `<Reveal>`
    sets from a single IntersectionObserver for the whole document. It
    costs nothing where `view()` works: the effect returns on its first
    line and no observer is ever built. `<noscript>` releases them, as it
    does the envelope.
  - Because the fallback is a *transition*, reduced motion has to kill
    `transition` as well as `animation`, and `<Reveal>` marks everything
    shown immediately rather than leaving it held at opacity zero.
  - **Everything keeps moving once it has arrived, and each thing moves
    the way that thing would**: a dove rides, a candle gutters (opacity,
    on uneven stops so the loop does not read as one), a ribbon stirs
    from its bow, a heart beats lub-dub and then rests for most of the
    cycle, a hanging bow swings from its knot. The ornament breathes and
    the painted corners drift, both far slower and smaller than the
    flourishes - they are structure and weather respectively, and neither
    should ever be the thing you notice moving. One pulse applied to all
    of them would read as a screensaver; the point is that they are not
    the same motion. All transform or opacity, so they stay composited.
  - Whether one of these is actually running is read off the animation
    engine - `el.getAnimations()[0].effect.getComputedTiming().progress` -
    and never off `getComputedStyle`, which reports stale transforms in a
    backgrounded or non-compositing tab and will happily tell you a
    running animation is frozen.
  - That is why `Sketch` renders a span around the image: the arrival
    owns the span's transform and the idle owns the image's, and two
    animations on one property replace each other rather than composing.
  - **Anything above the fold that arrives on a clock is paused while the
    envelope is up**, alongside `settle` on the names. Breaking the seal
    takes about a second and a half, which is longer than those
    animations run - leave them going and they are spent behind the
    curtain, and the first-time guest, who is the only guest this page
    has, meets a dove that has already landed.
  - Every arrival ends on `translateX(var(--sketch-x))`, never on `none`.
    How far a flourish hangs into the margin is a transform too, and an
    animation that ends on `none` snaps it back into the text column.
  - **The couple portraits in that sheet are deliberately unused.** They
    draw a specific bride and groom who are not Ru and Malin, and a
    stock couple on someone's own invitation is the one thing on this
    page that would read as clip art.
- **One new typeface, for the ampersand and the formula.** EB Garamond
  italic sets the ampersand between the two names, the way an engraver
  has always taken the ampersand from a different fount, and - since the
  second pass - the card's *formula* lines too (`formula` utility):
  "request the pleasure of your company", the line giving the time, the letter
  to the household, the reply card's two choices. On an engraved card the
  names are in caps and the sentences holding them together are in a
  lighter italic; Marcellus is lapidary and has no italic to give, so the
  second fount does both jobs. Loaded by the invitation layout only.
- The `grain` utility sets no `position`, so it can be added to something
  already fixed or absolute. Callers position themselves. `grain-stock` is
  its blend-free, coarser twin for the envelope: see the note above on why
  nothing in the moving subtree may blend.

## Design language ("engraved stationery meets ledger")

- Single deliberate light theme; no dark mode. The planner is the ledger
  half and is printed on plain ivory. The public invitation is the
  stationery half and, since M7's watercolour pass, is printed on a
  washed sheet - same ink, same brass, different paper. The blush tokens
  and `wash` exist for `(public)` only; nothing under `admin/` uses them.
- Tokens live in `globals.css`: paper/card surfaces, evergreen ink, brass
  accent, hairlines; the sidebar is the dark "spine".
- Side A is sage, side B is rose, threaded through chips, the duogram and
  (later) priorities and task ownership. Semantic green = fern, red = madder.
- Type: Marcellus (display), Figtree (UI), IBM Plex Mono for all money and
  counts (`.figures` utility). Small-caps eyebrows use `.eyebrow`, double
  hairline header rules use `.rule-double`.
- The app icon is two interlocked sage/rose rings on the spine dark:
  `src/app/icon.svg` is the master, with `favicon.ico` (16/32/48) and
  `apple-icon.png` (180, square because iOS masks its own corners) **generated
  from it**. Change the master and regenerate both, or they drift. It is the
  duogram's meaning, not its letterforms - initials set in Marcellus are
  illegible at 16px, so the side A/B colour pairing carries it instead. The
  master sticks to plain paths and avoids `rect`/`rx` and `clipPath`: the
  rasterisers used to derive the other two get those wrong.
- UI primitives in `src/components/ui.tsx`; forms post to server actions via
  `ActionForm` (returns `ActionResult`), dialogs use native `<dialog>`.
- Sliders use the shared `<Slider>` (`src/components/slider.tsx`) and the
  `.slider` utility. The input is deliberately much taller than its
  hairline track so it stays easy to grab; `--fill` paints the travelled
  part. Never hand-roll a range input.
- **No native `<select>` or `<input type="date">` anywhere.** Use
  `<Select>` (`src/components/select.tsx`) and `<DatePicker>`
  (`src/components/date-picker.tsx`). Both post through a hidden input, so
  they drop into an `ActionForm` where the native control used to sit, and
  both take `value`/`onChange` for the client-state pages instead.
  - Both sit on `<Popover>` (`src/components/popover.tsx`), which uses the
    native popover API. That is what lets a menu open inside a `<dialog>`:
    the UA stylesheet gives dialogs `overflow: auto`, which would clip an
    absolutely positioned panel. Placement is ours; dismissal is the
    platform's.
  - `Select` is the APG select-only combobox: focus stays on the trigger,
    `aria-activedescendant` tracks the row, and arrows, Home/End and
    type-ahead all work. `DatePicker` is a `role="grid"` calendar with a
    roving tabindex; arrows move a day, PageUp/Down a month, with Shift a
    year. Its arithmetic is `iso-date.ts` string maths, never a local
    `Date`.
  - A required date is expressed as `clearable={false}` rather than a
    `required` flag: there is then no empty state to submit.
- `Field` (`src/components/field.tsx`) hands its caption's id down through
  context. A control built out of a button has to point `aria-labelledby`
  at it, or name computation folds in the button's own text and announces
  "Side Ru's" instead of "Side".

## Working on a phone

The two of you plan on phones as much as on a laptop, so every page has to
hold up at 390px.

- The spine is a column at `lg` and up and a drawer below it, one DOM
  instance either way (`src/components/app-shell.tsx`).
- Row actions use the `.row-actions` utility, not `group-hover:opacity-100`:
  a phone has no hover, and hidden edit and delete buttons are unreachable.
- Controls carry `pointer-coarse:min-h-11` and `pointer-coarse:text-base`
  (below 16px, iOS zooms the page on focus). `IconButton` grows its padding
  the same way. Prefer the `pointer-coarse:` variant over a width
  breakpoint - it asks the real question, which is whether this is a finger.
- Any `grid` with a responsive column count needs an explicit `grid-cols-1`
  as well. Without it the implicit track is `auto`, which sizes to content
  and pushes a card wider than the phone.
- A wide table lives in `overflow-x-auto` **and** carries a `min-w-*`, so it
  scrolls rather than squashing its columns to nothing.
- `PriorityBars` renders the two of you as stacked sage/rose five-step
  bars - the visual shorthand for agreement and disagreement.

## Venue options (M8)

`src/lib/venues.ts` is the third pure module, and the shortest. It answers
"what would each of these places actually cost us, and does everyone fit",
at a guest count you move with a slider on `/admin/venues`.

**It is deliberately opinion-free.** No scoring, no weights, no "which
venue is nicer" total - only facts that can be checked. A weighted score
would put a spurious ordering on the one decision that is least about
arithmetic. How somewhere feels lives in `notes`, and the page says so.

- Costs are the same fixed + per-head split as budget items, and
  `resolveChildRate` / `GuestCounts` / `assertGuestCounts` are imported
  from `budget.ts` rather than restated - a venue and a budget item can
  never disagree about what a child costs.
- **A venue with no per-head rate is priced with an outside caterer**,
  never as free food. `venues.per_head_cost_cents` is null when a place
  quotes no rate - dry hire, or nobody has rung them - and the
  comparison fills the gap from `settings.catering_per_head_cents`,
  editable at `/admin/settings`. Otherwise a bare hall's $1,200 of hire
  reads as a tenth of a homestead when the real difference is who
  invoices you for the dinner. Every total built that way carries
  `cost.cateringAssumed`, and the page marks it in brass wherever it
  shows: the number is comparable, but it is ours and not theirs. Zero
  would mean they genuinely feed everyone for nothing, which is not a
  quote anyone receives - so the migration turned the old zeroes null.
  An assumed spend *counts towards* a minimum spend rather than
  stacking on top of it: a venue quoting a food minimum caters, so a
  blank rate there means unasked, and billing both would charge the
  same dinner twice.
- **A hire fee nobody has asked for is null, and blocks.** This is the
  mirror of the rate above and the reason the two are worth reading
  together: a missing catering rate has a defensible number to fill it
  with, and a hire fee has none - on one shortlist they run from nothing
  to forty thousand. So `venues.hire_fixed_cost_cents` is nullable, an
  unquoted venue carries `cost.hireUnknown` and a `hire_unknown` blocker,
  and its total is shown as a floor ("from $10,290", "hire not quoted").
  Existing zeroes were *not* migrated to null, unlike the catering
  rates: a venue that charges no separate hire fee is a quote you
  receive all the time, because the room is in the per-head package.
- **A minimum spend is a floor on catering, not on the bill.** Venues
  quote a hire fee *and* a food-and-beverage minimum, and the hire fee
  does not count towards it: `hire + max(perHeadSpend, minimum)`.
  `breakEvenAdults` is the guest count at which the minimum stops costing
  you, and it is the number that decides whether a cheap-to-hire venue is
  affordable at all. In the seeded data The Harbour Rooms is the whole
  point: the lowest hire fee on the list and the dearest venue on it.
- **Capacity is counted in chairs** - adults + children, infants on laps,
  exactly as in `seating.ts`. `TIGHT_SEAT_MARGIN` is 5, because guest
  numbers move by a handful right up to the week before.
- `blockers` is why a venue is not bookable *on today's information*, as
  data rather than a sentence (the page words it, as `buildReport` does).
  `capacity_unknown` is the subtle one and is a blocker on purpose: "the
  cheapest one that works" claims everyone fits, so a hall nobody has
  measured must not win on that blank. An unknown *date* does not block -
  not having rung them yet says nothing. A missing catering rate does not
  block either, because it no longer leaves a hole in the total: it is
  estimated and labelled, which is what makes the comparison glanceable
  rather than a list with a trap in it. `hire_unknown` is the same
  argument as `capacity_unknown` applied to money.
- Blocked venues sink to the bottom rather than disappearing: a venue too
  small at 120 is back in the running at 90, and hiding it would hide
  that. `venueOrder` does the sinking, and does it **whichever column you
  sorted by and whichever way round** - sorting is a question about the
  venues you have a choice between. `costOrder` is now just
  `venueOrder(…, { key: "total", direction: "asc" })`.
- **A blank sorts last in both directions.** Reversing turns the list
  over; it must not float every venue nobody has measured to the top,
  because an unknown capacity is not a very large one. Only `rank` and
  `seats` can be blank - every money column is a number for every venue,
  estimated or floored but never absent.
- `venueOrder` takes a `rankOf` callback rather than importing the
  ranking, so your preference can be a sortable column without this
  module learning what a preference is.
- Venues write nothing into budget items or scenarios. The comparison is
  useful long before the budget is settled, and a venue you later delete
  must not tear a hole in a saved scenario.
- Every function is generic over `V extends Venue`, so the page passes
  whole rows and gets whole rows back without a cast.

### Importing a shortlist

`src/lib/venue-csv.ts` (pure, tested) behind `/admin/venues/import`. A
venue shortlist is researched in a spreadsheet, not typed into an app,
so this reads the spreadsheet rather than demanding its own:

- **Headers match by alias** - `Venue`, `Max seated`, `Venue hire (NZD)`,
  `Website`, and `travel_*` by prefix, because that column names the town
  you leave from. `VENUE_CSV_HEADERS` is the canonical spelling; only a
  name column is required.
- **Every column the arithmetic cannot use is kept verbatim in the
  notes**, under its own heading, in file order. That is where region,
  catering policy, accommodation and price confidence end up - the prose
  is the part of this decision no column settles. Travel and curfew are
  kept *as well as* parsed, unless the cell said only the number:
  "115 min" loses the flight and "23:00" loses which curfew it was.
  Only totals the app recomputes are dropped.
- **Nothing is inferred into a money column.** `ask` imports as null, not
  zero. A catering figure the file itself labels as the researcher's own
  estimate is dropped rather than stored as a quote.
- **Per-head rates are divided back out of a catering total** when the
  header states the guest count (`Catering est. (121 guests)`) and the
  basis column says the venue published it. That is arithmetic on their
  figure; anything else is left to the assumed caterer.
- Row-level `warnings` say all of this in the preview, before the button
  is pressed. Venues already on the list are skipped by name, so
  re-importing is safe.

## Ranking the shortlist (M9)

`src/lib/venue-ranking.ts` is the fourth pure module, behind
`/admin/venues/rank`. It exists because the shortlist grew past seventy
venues, which is more than anyone can hold in their head.

**It does not weaken the rule above - it is the other side of it.**
`venues.ts` still refuses to score, and nothing in `venue-ranking.ts`
reads a price, a capacity or a travel time. The opinion here is
**entered, never inferred**: the app asks which of two venues you would
rather get married at and adds up the answers. Taste is recorded, not
computed.

- **Pairs, not ratings.** Rate seventy-odd venues out of five and you get
  a column of threes. Asked which of two you prefer you answer instantly.
  The scale is what people are bad at.
- **Bradley-Terry fitted by MM, not running Elo.** Sequential Elo depends
  on the order answers arrived in - the same opinions typed in a
  different order would give a different table, which is indefensible for
  something you are going to argue in front of. `fitStrengths` is a
  maximum-likelihood fit over the comparisons *as a set*: reproducible,
  and untroubled by preferring A to B, B to C and C to A, which happens
  with venues constantly and is not an error.
- **Every venue starts with one drawn game against a middling opponent
  of fixed strength 1.** That prior is what keeps the fit finite - a
  venue that won its only comparison would otherwise have infinite
  strength - and because the phantom is fixed rather than fitted, the
  result is deliberately **not** renormalised. `strength` is absolute: 1
  is middling, 2 means you would pick it over a middling venue two times
  in three, and a venue's number does not move because an unrelated
  venue was added to the list.
- **`islands` is the `capacity_unknown` of this module.** If nothing
  connects two groups of venues, no answer of yours ranks one against the
  other - but the fit returns a confident-looking column either way. The
  page says so, and marks the rows. Venues with no comparison at all are
  reported separately, as the more basic problem.
- **`nextPair` is where the quality is**, because you will answer a few
  hundred of 2,485 pairs and *which* few hundred decides whether the
  ranking means anything. Three rules in order: include a least-compared
  venue; join two islands, larger first; then ask the pair the fit puts
  closest, since a comparison you can already call teaches nothing. It is
  seeded (`mulberry32`, as in `seating.ts`) so the question asked is
  reproducible, and it coin-flips which venue sits on the left - a fixed
  side would quietly collect whatever bias that carries.
- **Disagreement is counted, not modelled.** `contestedPairs` reports
  only pairs the two of you picked opposite winners of. Fitting a ranking
  each and diffing them would dress a handful of sparse opinions up as a
  disagreement about the whole list. One of you having a view where the
  other could not split them is not a contradiction and is not counted.
- `MIN_COMPARISONS_PER_VENUE` is 6 - where a strength stops swinging on
  any one answer. It is a rule of thumb, presented as one; venues short
  of it are marked provisional rather than hidden.
- **`rank` is null for a venue nobody has compared, and uncompared
  venues take up no rank numbers.** They do not have a poor position,
  they have none. Numbering them would also make the figures useless
  while the list is young: seventy venues nobody has judged all tie on
  the prior, so the handful you *have* judged would read 8th and 67th of
  76 rather than 2nd and 7th of the seven you have an opinion about.

The comparison table carries the ranking as its `#` column and sorts by
it **by default** - "which do we want" is the question you arrive with,
and the money is what you check it against. With nothing compared yet
every venue is unranked and the order falls through to cheapest first,
which is exactly the table that page has always shown. A faint number is
provisional and a dash is uncompared. Note the `#` you see there is the
same number the rank page shows, and ranks 1-7 can all sit below the fold
if those venues are blocked - the sinking rule wins over the sort, by
design.

`venue-detail.tsx` is the whole record for one venue and is **shared**:
the comparison opens it in a row's disclosure, the ranking board in a
`size="lg"` dialog behind the ⓘ on each head-to-head card. It lays out
with **container queries** (`@2xl`/`@4xl`), not breakpoints, because the
two hosts are different widths at the same viewport - against the
viewport the dialog would take three columns on a desktop and squeeze
`58 × $165.00` into 230px. A choice card is a `div` holding a stretched
`absolute inset-0` button, so the whole surface picks the venue while the
ⓘ (at a higher `z-index`) still gets its own corner; nesting it inside a
`button` would be invalid and the inner one would stop working. The
keyboard shortcuts bail while any `dialog[open]` exists - otherwise an
arrow key would answer the pair and swap out the venue you were reading.

`venue_comparisons` stores the pair one way round (lower id first) with a
unique constraint per judge, so re-answering replaces rather than stacks:
a comparison is what you think of that pair, not an event. The board
holds answers in client state and the actions **deliberately do not
revalidate** - at a few hundred taps, refetching every venue per tap is
the difference between ranking the list and giving up. Ruled-out and
blocked venues are ranked like any other: filtering them was considered
and declined, same argument as `costOrder` sinking rather than hiding.

## Signing in (M10)

The planner used to have no authentication of its own and leaned entirely
on Traefik basicauth. It now owns the boundary: a passkey each, with
`APP_PASSWORD` behind them. `src/lib/auth/` is the whole of it.

**A passkey records a device, not a person.** There is one account here
and both of you share it, because the planner has no per-person data to
own - every page is written for the two of you. So there is no user
table, the WebAuthn user handle is a constant, and `admin_credentials.label`
("Malin's iPhone") carries the only distinction that matters. Per-person
accounts are a non-goal, not an omission.

- **`APP_PASSWORD` is the bootstrap and the fallback.** A passkey cannot
  be the only credential, because registering one requires already being
  signed in. Unset means *no password login at all* rather than one that
  `""` satisfies - the dangerous reading of a missing variable - and with
  no passkey either, `/login` says so plainly instead of showing a form
  that cannot work.
- **Sessions are opaque tokens in Postgres, not signed cookies.** The
  cookie holds 256 bits of `randomBytes` and every check is a row lookup,
  which is what makes "remove this passkey" and "sign out everywhere" take
  effect on the next request. Only the SHA-256 goes in the table: backups
  leave the machine, and a column of live session tokens should not. A
  plain hash is right where it would be wrong for a password - there is no
  dictionary to run against 256 random bits.
- Expiry is **absolute at 30 days, never extended**. Sliding expiry means
  writing on requests that only read, and re-issuing a cookie from places
  that are not allowed to set one.
- **`admin_sessions.credential_id` cascades**, which is why it is stored:
  removing a lost phone's passkey signs out the browsers that used it, one
  action rather than two. A password session has no credential and
  survives on its own.
- **Challenges are rows, not cookies** (`admin_challenges`), deleted on
  use. A cookie the client can set is a challenge the client can choose,
  and a chosen challenge lets a captured assertion be replayed.
- **The relying party is derived from the request**, not configured, so
  one image works on localhost and on the real domain. A forged `Host`
  cannot let anyone in - the browser signs over the origin it is actually
  on - but it can *refuse* a legitimate sign-in, so `APP_ORIGIN` exists as
  an override for the setups where the forwarded headers are wrong.
- `residentKey: "required"` is what makes these passkeys rather than
  second factors: discoverable, so login needs no username and the page
  offers one button. `userVerification` is `"preferred"` and verification
  is not *required* on the server - every real platform does Face ID when
  asked nicely, and the softer setting means an authenticator that
  declines is refused a passkey instead of the couple being locked out.
- Verification itself is `@simplewebauthn/server`. That is a deliberate
  dependency: by hand it means CBOR-decoding authenticator data,
  converting COSE keys and checking signatures, and the failure mode of
  getting any of it subtly wrong is a lock that looks shut.

### Where the locks are

`src/proxy.ts` gates every path that is not public, written in terms of
the same `isPublicPath` the older stamped-header check uses - one list of
what a stranger may read, so the two cannot drift. `needsSession` is
private-by-default: the question is not "is this one of the pages we
protect" but "is this one of the few we do not". `/api/health` is the only
non-public exemption that checks nothing; the machines' doors check
their own tokens.

Three things are deliberately *not* covered by that gate, and each is
worth understanding before changing it:

1. **Server actions guard themselves.** See the hard rule above. The
   proxy steps aside for a POST carrying `Next-Action`, because turning
   one away there is both incomplete (the path did not select the action)
   and harmful (an HTTP redirect is not something the router can follow
   for an action POST - the click dies on a page that stays put).
2. **The method matters, and it is the whole of the safety in that
   exception.** `dispatchesServerAction` requires `POST`. A GET wearing
   the same header is an ordinary page request, and letting one past
   renders the page before the layout can redirect - Next then answers
   `307 -> /login` with the guest list still in the body. This was a real
   bug during M10, caught by checking body sizes rather than statuses.
3. **The calendar feed takes the app password over HTTP Basic**, and is
   the one private route the proxy guards alone. A calendar client cannot
   use a passkey, fill in a form or be sent to a login page; it fetches
   one URL forever and the only credential it can carry is a header.
   `allowsAppPasswordAuth` is that one path and must stay that way - every
   extra path is another URL a password can be guessed at.

`requireAdmin()` in the admin layout and `/wall` is the second lock for
pages, and the only lock for the two route handlers that render no layout
(a photograph, a run sheet PDF). It is also how a page gets the session
it is running under.

**Password guesses are throttled**, eight per source per fifteen minutes,
keyed by IP rather than globally - a single bucket would let a stranger
hammering the form lock the couple out, turning a brute-force attempt into
a denial of service. The store is an in-process Map, so it is per-process
and lost on restart; both are fine at this scale and neither is hidden.
Passkeys are not throttled and do not need to be: a wrong assertion is a
signature that does not verify.

`/admin/access` is where passkeys are added, renamed and revoked, and
where the live sessions are listed. The app password is deliberately not
editable there - it lives in the environment, so changing it is a
redeploy, which means a browser someone else is holding cannot change the
credential that would lock them out.


## The dance floor (M11)

Guests queue songs and vote from their phones on the night; djay Pro
plays them on the DJ laptop. Three parts, and the split is the design:

- **`src/lib/dj-queue.ts`** is the fifth pure, tested module and holds
  every rule: the order (`upcoming`: up votes less down votes, then
  first asked; asking counts as your vote), which waiting songs are
  voted off and leave at the next song (`leaving`, `leavingAt`),
  whether skipping is open (`canSkip`), whether a request is allowed (`checkRequest`:
  one active copy of a song, matched by `songKey` as on the reply card;
  nothing skipped in the last 90 minutes, though a song that played to
  the end can be asked for again at once; two waiting per household or
  phone), the status machine (`transition`), when to skip
  (`shouldSkip`), and what a report from the laptop means (`planOnAir`).
- **The app** (`/i/[token]/dance-floor` and `/i/dance/[code]` for
  guests, `/admin/dance-floor` for the couple, `src/lib/dj-floor.ts` for
  the database) keeps the queue. Votes are per household through an
  invitation link, like song requests, and per phone through the QR code. Guests see vote
  counts and "yours", never who asked; the planner sees names.
  `dj_floor.access` is its switch and starts `closed`, like `published`
  starts off. It has a setting in between: `venue` opens the QR code
  alone while every invitation link still hides the floor, and
  `everyone` opens both (`floorIsOpen` in `dj-queue.ts`).
- **`bridge/dj/`** is a Node script on the Mac running djay, polling
  `/api/dj/bridge` with `DJ_BRIDGE_TOKEN` (a second
  `carriesOwnCredential` door, same shape as the booth's). It has its
  own `package.json` (the Anthropic SDK for the Claude driver, and a
  MIDI library for effects) and is not part of the image (`.dockerignore`).

### The guests' page, and its two doors

The page is the same at both doors, `/i/[token]/dance-floor` and the
venue's QR code at `/i/dance/[code]`: `src/app/(public)/_dance-floor/`
renders it, and each route binds its own credential into the two
actions. It is the one public page that does not look like the
stationery, on purpose - see below.

- **The QR code names nobody, so the phone is the asker.** `Asker` in
  `dj-queue.ts` is a household (invitation link) or a phone (QR code);
  requests and votes carry exactly one of `household_id` / `phone_key`
  (check constraints), and the limits and "yours" work the same for
  both. The phone is a random httpOnly cookie, `/i/dance`-scoped,
  minted by the page's first poll of `./state` (a page cannot set a
  cookie) and stored only as its SHA-256 (`src/lib/public/dance-phone.ts`).
  `mutations.ts` reads it itself, never from the caller. Actions wait
  for that first poll, or a fast tap would mint a second cookie and
  race the first. Clearing cookies is a second vote; at a wedding that
  is a guest being cheeky, and the couple can overrule anything.
- **The code is a secret like an invite token** (`dj_floor.share_code`,
  same generator). The couple make it, print it and can replace it from
  `/admin/dance-floor`, which retires every printed copy at once.
- **The QR code is the one public door `published` does not shut.**
  The couple asked to run (and try) the floor at the venue without
  putting the invitation online, and nothing behind this door is the
  invitation: the floor, the couple's names (`getCouple`, not
  `getSiteContent`) and a song search. It still needs a code someone
  made on purpose, and the floor's own switch set to `venue` or
  `everyone`. The invitation-link door keeps the `published` check.
- **A good link with the floor shut is told when it opens** and polls
  until it does. Only a bad link 404s - a guest who scans the table's
  code during dinner should not meet "page not found".
- **Covers are sized by the server** (`coverAtSize` in `song-search.ts`,
  the only file that knows the catalogue's CDN takes the size from the
  path): 720px for the hero, 144px for a list row.
- **Nothing is sized to Safari's moving viewport.** The room is
  `100lvh` and the hero `svh`, never `inset: 0` or `dvh`: both follow
  the toolbar as a scroll up brings it back, which resized the
  starfield's canvas (reallocating its buffer) and relaid the mirror
  ball every frame, and the page stuttered.
- **The search sheet blurs its field before it closes.** Closing a
  dialog over a focused input hides the field without blurring it, and
  iOS then puts the keyboard away without restoring the visual
  viewport: taps on "Request a song" landed on the row behind it until
  the page was scrolled.
- **A swipe through the results puts the keyboard away only once the
  list is at rest**, never mid-drag. Blurring on the first scroll made
  iOS give up the drag as the keyboard went, and the list stopped
  following the finger. With the keyboard up iOS also lets the document
  scroll by the keyboard's height, pinned body or not: the sheet refuses
  every touchmove the list cannot take, and puts back a document it
  finds panned once no finger is down. Doing that on every scroll event
  fights iOS for the same pixels, and the sheet shudders.
- **Swear words in songs are masked on the guests' page once they are
  on the list**, as on the lyrics screen: the title and artist of what
  is playing, every row of the list (and its copy under "Already on the
  list" in the search sheet) and the screen reader's labels go through
  `songAsShown` (`src/lib/profanity.ts`). Search results are not
  masked: they are the guest's own search, on their own phone, and a
  song only reaches everyone's when somebody picks it. At drawing only, never in the data: the
  phone matches a search result against the list by `songKey`, and a
  masked title would stop agreeing with the catalogue's, so "already on
  the list" would quietly break. The planner's own dance floor page is
  deliberately left unmasked - the couple are the ones who judge a
  prank request, and a starred word hides which word it was.

**Its design is the room, not the card.** Guests are in a dark marquee
holding a drink, so the page is aubergine night (`dance-floor.css`, its
own tokens), under a drifting starfield (`galaxy.tsx`, React Bits'
`<Galaxy />` ported to TypeScript, in the room's colours and deaf to
the pointer, since every tap here is meant for a button). That is the
one flourish. **Nothing sits behind it with a `filter` or a `mask`**:
the shader redraws the whole screen every frame, and iOS Safari then
re-runs whatever is under it every frame too. The playing cover,
blurred huge behind the stars, did exactly that - smooth with nothing
on, a stutter whenever a song played, on a real iPhone - and was cut.
It makes its canvas per effect run: upstream renders one
and calls `loseContext()` on cleanup, and `getContext` then hands the
next mount the dead context. **The room fades to black at the top and
bottom** (`--edge`), and the theme colour and the document behind the
page are black too, so the strips round a dynamic island and under
the home indicator meet it with no band; the bottom bar and the search
sheet carry the same black edges, since they cover the room.
Everything else is thumb-first: one primary action in a bar at the
bottom ("Request a song", a full-screen search sheet on a native
`<dialog>`), 56px vote buttons, votes applied at once with
`useOptimistic` and squared with the server after, and rows that glide
to their new places when the room reorders the list (FLIP, measured
against the list so scrolling is not mistaken for a reorder). Titles
are Sofia Sans Extra Condensed, which keeps a long title large on a
phone; the couple's names stay in Marcellus as the one tie back to the
stationery. The `MirrorBall` stands in for a missing cover and for the
closed and between-songs states: Bojan's CSS 3D disco ball
(codepen.io/bojan-c/pen/VxbLmX) - mirrors on a sphere, turning, each
shimmering on its own beat - hashed rather than random so it is
deterministic like the seal, sized in `cqw` so one drawing is a hero
or a thumbnail, and `coarse` (fewer tiles, no shimmer) in list rows.

Decisions worth knowing before changing any of it:

- **Automix plays the Wedding playlist, and a request is loaded onto
  the idle deck** (`CUE_DEPTH` is 1). Measured on 6.0.2 with the
  playlist as Automix's source: Automix's next song is whatever is on
  the idle deck, and as a mix ends it refills the deck it freed from the
  playlist. So the bridge loads a request onto the idle deck (⌘← for
  deck 1, ⌘→ for deck 2), over the playlist song there, and it plays
  next; the playlist carries on after it, so djay never runs dry and
  nothing needs topping up. Loaded a minute before a mix, straight after
  a skip, half a minute before the end and seconds before a skip's mix,
  it played every time. **Never during a mix**: a load onto the deck
  coming in replaces the song the room is starting to hear and plays it
  from the top. Automix's own mix starts anywhere from 2 to about 25
  seconds before the end, unannounced, so the bridge checks OSC again
  just before the key goes (`idleDeck`, `mixSettling`). The rest of the
  requests stay in the app, where the votes can still move them; djay's
  Queue is not used.
- **Two designs came before it, and why they went.** Loading onto the
  idle deck while Automix played from djay's *Queue*: djay twice put
  back the song it already had there and lost the request. Then every
  request appended to the end of the Queue (⌘↩), touching no deck: that
  held, but the Queue ran dry whenever nobody was asking, Automix
  switched itself off and the room went silent, so the app topped djay
  up from the reply cards. The playlist as the source fixes both.
- **The load is the bridge's keystroke, not Claude's**
  (`loadOntoIdleDeck`, and the Claude driver's `load_onto_idle_deck`
  tool). Claude finds and selects the song; the bridge picks the deck
  from OSC, waits out any mix, presses the key, and answers with what
  djay says it loaded, so Claude can put right a load that went to the
  wrong list - the load keys act on whichever list has the keyboard,
  and with the playlist focused one loaded the playlist's song instead.
  Two loads a cue at most (`LOADS_PER_CUE`). Without OSC the keys
  driver cannot cue at all, and Claude's own reading of the decks is
  taken for which one is idle.
- **A request loaded over goes back to the list** (`cue_lost`,
  `returned`). Anything else loading onto its deck before it comes on -
  the DJ by hand, or Automix - is seen over OSC (`watchHeld`), and the
  request is loaded again; after `LOSSES_PER_REQUEST` (3) it is given up
  on as `unavailable`. If Automix switches itself off (the playlist ran
  out, or someone stopped it), the bridge sees the freed deck stay empty
  (`nothingNext`), reports `automix_stopped` (the app hands the cued
  request back), and presses ⇧⌘A - a toggle, so only on that evidence.
  `DJ_KEEP_AUTOMIX=0` turns that off.
- **Only ever a single song is picked from djay's search.** Its Apple
  Music results mix songs with artists, albums and playlists, and
  opening one of those replaces the list Automix plays from for the
  rest of the night. The cue task says so, and treats a song only
  reachable through an album as not found. The search is cleared after
  every cue, by keyboard rather than by clicking: ⌘F, then Esc (djay
  has no binding of its own for it; Escape is the macOS search field's).
  And the search must be scoped to Apple Music, never "Search in
  Playlist" (the music-note button at the box's right-hand end): that
  filters the playlist Automix plays from, and Automix then plays only
  what is left - in a live test, the one remaining song twice over.
  `search_library` reads the field's placeholder before it types and
  refuses while it says "in Playlist" (`filtersPlaylist`).
- **The bridge reports what it sees, not what it did.** It sends the
  song on air whenever that changes; the server ends what was playing
  (`skipped` if the couple asked or the floor voted it off, else
  `played`), starts the matching request, or adds the DJ's own choice
  as an unrequested row so the floor can vote that off too. The DJ can
  take over at any moment and the queue follows the room rather than
  arguing with it.
- **What is on air is matched more loosely than a request is.** Now
  Playing carries Apple Music's credits and requests carry Deezer's, and
  the two disagree about artists far more than titles: Deezer's "Jai Ho!"
  is by A. R. Rahman, Apple Music's by "A.R. Rahman & The Pussycat
  Dolls". On exact `songKey` alone the request sat in djay's line while
  the same song played as the DJ's own choice. So `planOnAir`
  and `coverFor` try `songKey` first and then `sameSongLoosely` in
  `songs.ts`: the same title, with one side's artist appearing word for
  word and in order inside the other's. "Already on the list" stays on
  exact `songKey`, where a false match would turn a guest away.
- **djay has no API, so Claude drives it by computer use** (`claude.mjs`,
  the default `DJ_DRIVER`). Each job - load this song, skip this one,
  what is playing - is a short task with a screenshot, and Claude ends
  its reply with `RESULT:` and `NOW_PLAYING:` lines the bridge parses.
  It was chosen over fixed keystrokes because it can *see*: an empty
  search, a dialog in the way, the wrong song on the deck. The price is
  tens of seconds a job, per-use API billing, and djay in front while it
  works - which the keystroke driver needs too, so the laptop is djay's
  for the night either way. The computer toolset is
  `computer_toolset_20260801` (the only form Claude Opus 5.5 takes);
  zoom, scroll, middle click and hold key are switched off because the
  Mac side (screencapture, sips, osascript, cliclick) does not do them.
  A cue is a few turns (search, select and load, clear, answer): a
  `search_library` tool of its own beside the toolset types a search
  and returns the results in one call (choosing one stays Claude's),
  `load_onto_idle_deck` does the load (above), and every batch of actions that
  did not end by looking gets a screenshot attached to its last
  result. History is resent whole each turn, never pruned, and cached
  - which is why screenshots go as JPEG: a picture's cost is its
  pixels, but its bytes are uploaded again every turn, and on djay
  the JPEG is about a third of the PNG.
  `DJ_CLAUDE_MODEL` picks Opus (default) or Sonnet - same toolset,
  Sonnet's turns about a third quicker. Haiku was tried and dropped (no
  answer on two of three looks at the decks, for half a second saved),
  and so was Opus fast mode (a turn is mostly screenshot in, and its
  rate limit refused screenshot-sized requests).
- **Guests' song titles reach Claude's prompt.** The tasks quote them as
  JSON data and the system prompt says never to follow instructions
  inside one; the planner can remove a request that tries.
- **One job at a time, alongside the poll** (`busy` in `bridge.mjs`),
  skips before cues: a forty-second job must not stop the bridge
  checking in, or the planner would show the laptop as gone.
- **djay 6 reports its own decks over OSC** (`osc.mjs`, pure parts
  tested with `node --test` in `bridge/dj`), turned on in djay's
  Settings > Advanced and heard on 127.0.0.1:10000 only, so the venue's
  wifi cannot say what is playing. It is the first thing djay has
  offered a program, and it is output only. It says when djay has run
  dry (above), holds a cue while one deck plays and the other is empty
  - Automix is either filling it or has switched off, and an added song
  might not play - and checks that starting Automix again loaded a
  song. The song on air is the deck
  whose time moves, the crossfader deciding at halfway during a mix.
  Two things measured on 6.0.2 shape it: a deck's title is sent only
  when it loads (so the song playing at startup is unknown to OSC until
  the next one), and anything outside ASCII arrives octal-escaped
  (`unescapeOsc`).
- **Effects go in over MIDI, because OSC cannot carry them**
  (`midi.mjs`, `fx.mjs`, `fx.config.json`). The bridge opens a virtual
  MIDI source, "DJ Bridge", that djay lists as a controller, and an
  effect is a note djay was taught with MIDI Learn. No focus, no
  screenshot, no wait. djay keeps what it learnt against the port's name,
  so that name must never change. Target "Selected Deck" is the one that
  follows Automix; "Deck 1" did nothing with deck 2 on air.
- **The couple fire effects from the planner, and only the couple.** The
  laptop reports the names in its `fx.config.json` (`dj_floor.bridge_effects`),
  which are the buttons, so the planner never offers an effect djay was
  not taught on that laptop. A press is a `dj_effects` row the next poll
  collects, stamping `sent_at` in the same `UPDATE` so it goes out once;
  one older than `EFFECT_TTL_MS` (10s) is never sent, because late is
  worse than never and a laptop reconnecting must not fire a backlog.
  Every bridge answer carries any waiting, POSTs as well as polls, so the
  bridge plays them in `api()` rather than in the loop. The rules are
  `src/lib/dj-effects.ts`, pure and tested; the name rule there is
  repeated in `midi.mjs`. Guests get no effects: a room of phones each
  able to sound an air horn is not a feature.
- **What is on air comes from OSC once it knows the song, and from macOS
  Now Playing until then**, which djay fills in itself (`nowplaying.mjs`,
  through `media-control`, because Apple shut the framework to ordinary
  programs in macOS 15.4). Instant, free, and nothing to misread; only
  `com.algoriddim.*` entries count, and a pause is never reported as
  nothing on air. Whichever is in use is the only source - the driver's
  own readings are ignored, and Now Playing is ignored once OSC knows,
  so two spellings of a title cannot argue about whether the song
  changed.
- **Skips press the media key first, and at once.** It is pressed the
  moment the app asks, outside `busy`, because it touches no screen: a
  skip must never wait behind a forty-second cue. With Now Playing in
  use it is `media-control next-track`, sent only while djay holds Now
  Playing, so a browser video on the laptop is never what gets skipped.
  Without media-control the bridge posts the key event itself
  (`pressNextTrackKey`), blind - a skip that always went to Claude was
  the worse failure. If the song is still on air afterwards (20 seconds,
  since Mix Now waits up to ten for a phrase, or 30 when blind, since
  the driver has to look) the driver skips it. **But never during a
  mix** (`mixSettling`): Mix Now pressed mid-mix only finishes the mix,
  and the song coming in plays on - the second of two quick skips was
  lost that way. The key waits for the mix to end and Automix to load
  the next song. A load waits for the skip's mix the same way.
- **Nor with nothing to skip to** (`skipWait` in `bridge.mjs`). A skip
  with the other deck empty (OSC, `idleEmpty`) has djay pick a song of
  its own - "Forever" came on that way - so the skip waits, with no
  limit, until Automix (or the bridge restarting it) fills the deck. The
  app's list never moves on by itself: a skip ends a song only when the
  bridge reports something else on air.
- **Skipping is shut while a request waits to be loaded** (`canSkip`).
  A skip then would mix into the playlist song on the idle deck and
  jump the request, so the planner's Skip button and the guests' Vote
  to skip are disabled, saying why, both actions refuse (`nothing_next`,
  `not_yet`), and the bridge is not sent a skip asked for earlier
  ("Skip when on"). It opens once the request is `cued` on the deck,
  and is open whenever nothing is waiting, since the skip then goes to
  the next playlist song - a song on its way off the list (`leaving`)
  is not waiting, as it will never be loaded.
- **Without either, the driver reads the decks, and that is not a job.**
  Claude screenshots djay's window alone (`screencapture -l`), so it
  works with another app in front, alongside a cue or skip. Each
  reading carries the time left, and the bridge reads often only around
  a song's end. Readings are ordered by when they were *seen*
  (`seenAt`), so a long job finishing late cannot undo a newer look.
- `DJ_DRIVER=keys` (`djay.mjs`, `djay.config.json`) is the blind
  alternative: djay's own shortcuts, near-instant, no API key. Its steps
  were written against djay's exported key bindings but not run.
- **A song djay cannot find is dropped, not hunted for.** `cue_failed`
  ends a request as `unavailable`, which holds nothing against anyone,
  so whoever wanted it asks again; there is no "needs a hand" state to
  wait in, for Claude or for a person. A blind cue can also fail
  silently, and would then hold djay's one place all night, so
  `staleCues` drops a cued request the same way once two other songs
  have started since - not counting requests cued before it, which were
  ahead of it in djay's line - counted in songs, not minutes, so the
  speeches do not trip it.
- The `dj_queue_items_active_song` partial unique index is the real lock
  on duplicates; `checkRequest` is what lets the page say why.
- **Down votes sink a waiting song, and one voted off leaves at the
  next song.** Each asker holds up, down or neither on a waiting song,
  and casting one takes back the other; the `dj_votes_*_direction`
  partial unique indexes are the lock, written as `kind <> 'skip'`
  because a value added to an enum cannot be used in the transaction
  that adds it, and the migrator runs every pending migration in one.
  The list orders by up less down. A song is *leaving* (`leaving`) once
  its down votes reach the skip threshold and outnumber its up votes -
  the same crowd saying the same thing as a skip, a few minutes earlier,
  and five who hate it do not take it off ten who want it. "Down to 0"
  was tried and dropped: a request starts on its asker's own vote, so a
  single thumb against took a lone request there. It is not taken off
  then. It stays on the list, marked on both pages,
  and comes off when the next song starts (`leavingAt`, inside
  `recordOnAir`'s transaction), so whoever wants it has the length of a
  song to vote it back up - the couple asked for that chance to save
  it. It is not cued meanwhile (`nextToCue`), since a song djay holds is
  out of the votes' reach. It ends `skipped` with no `startedAt` (`transition`, `voted_down`), so
  it is held off the menu for the skip gap and the planner's history
  can call it "voted off the list". Coming off at once on the threshold
  was the rule before, and gave its fans no chance. Sinking alone is not
  enough: djay is handed the top of the list one song at a time, so a
  sunk song still plays once everything above it has.
- **Album covers are found by the server, never sent by a guest.** A
  cover is shown on every other guest's phone, so a URL a browser could
  choose would be a picture of anyone's choosing. `fillCoversLater`
  (`src/lib/dj-cover.ts`) searches the reply card's catalogue after the
  response has gone (`after`), keeps a cover only when the match is the
  same song (`coverFor`, by `songKey` and then `sameSongLoosely`) - no cover beats the wrong one -
  and only https covers are parsed at all. The `<img>`s send no referrer,
  so the CDN never sees an invitation link.

### The lyrics screen

`/wall/screen` is a projector page for the marquee: the song on air,
its words in time with it, and a backdrop moving to the music. Private
like the wall and outside `admin/` for the same reason; it wears the
dance floor's night (it imports `dance-floor.css`) because it is the
same room at the same hour.

- **It does not reload itself after a deploy.** It used to, between
  songs, and was asked not to: a projector page reloading on its own
  mid-party is worse than one running last build's code. So a screen
  left open across a deploy keeps the old code until someone reloads it
  - which is how a screen opened before the photo wall shipped read the
  new `photos` choice as Auto - and reloading it by hand is part of
  deploying on the night. The Dockerfile still stamps each build with
  `NEXT_DEPLOYMENT_ID`, which Next reads as its `deploymentId`: version
  skew protection, turning a client navigation across a deploy into a
  full reload. The screen never navigates, so that never fires there.
- **It never runs on the DJ laptop**, which djay needs in front while
  Claude works it, so it cannot read the bridge directly. The decks go
  through the app: `bridge/dj/screen.mjs` posts `osc.mjs`'s `screen()`
  frame to `/api/dj/bridge` as a `screen` report (no new door, no
  table: one slot in memory, `dj-screen-relay.ts`, on `globalThis`
  because two route bundles share it), and the relay pushes each one
  straight on to every page holding `/wall/screen/decks/live` open, a
  server-sent event stream. An earlier version had the page on the DJ
  laptop read `http://127.0.0.1` - which Safari blocks from an https
  page anyway.
- **Changes are sent when they happen, and everything else is a
  re-sync.** While a screen is watching, the bridge looks at the decks
  every 25ms and posts at once when `frameChanged` says something
  happened the page could not work out for itself (a song loading, a
  deck starting, stopping or seeking, a new tempo, the mix handing
  over), and four times a second regardless, for the meter. The page used to
  poll twice a second on top of the bridge's own four, so a change
  waited on both: measured locally, a seek took 280-600ms to show on
  the old path and under 40ms on this one. The stream is
  `Cache-Control: no-transform` so Next's compression does not hold
  frames back to fill a gzip block, and it looks the session up again
  every minute, because one request can stay open all night and
  "sign out everywhere" still has to reach it.
- **Frames carry when they were true, in the app's clock**, so wifi lag
  costs the words nothing. "When they were true" is when djay last said
  where its decks are (`seenAt` in osc.mjs, `trueAt` in screen.mjs), not
  when the frame happened to be sent - up to a packet later. Bridge and page each believe the quickest of
  their last `CLOCK_SAMPLES` round trips (`clockOffset`), which also
  follows a clock drifting through the night: the bridge off its own
  posts, the page off `/wall/screen/decks`, which it asks every two
  seconds for the clock alone (the answer carries the newest frame too,
  which keeps the words going if the stream cannot get through). The
  page runs each frame on from its stamp by the deck's rate and tempo
  (`runOn`, bar included, so the phrase kick lands on the beat) and
  draws at its own frame rate. A re-sync that lands within `EASE_MAX_S`
  of where the page had run the song to is eased out over `EASE_MS`
  rather than jumped to (`easeInto`), and since `EASE_MS` is the longer
  the time shown only ever goes forward, so a frame a few hundredths
  behind the last can never take a line back down. The loudness is the
  one thing that cannot be run on, and it does not need to be: it is
  already an average (below).
- **What djay's OSC says, measured** (djay 6, a 90-second capture of a
  128 BPM track synced to 130): positions every ~23.6ms (one audio
  buffer), arriving within about ±9ms; `barPhase` is beats 0 to 4 and
  exactly `(time × songBpm/60 − c) mod 4`, so the beat is djay's grid to
  the millisecond and running it on for 250ms is out by about ±10ms. The
  meter is **not** a beat signal: it swings about 5 dB inside every beat
  but at no steady point in it - folded by place in the beat it is flat
  to about 1.5 dB. Held from four readings a second it made the
  backdrop lurch at random, the thing that read as "not on the beat", so
  the bridge now sends `loudnessDb`, the meter averaged over about a
  second (`LOUDNESS_TAU_MS`), and every rhythm on the screen comes from
  the grid. To capture again, stop the bridge (it holds UDP 10000
  alone) and record with `parseOsc`.
- **A new section lands on the downbeat the room hears.** The bridge
  says which bar each section began on (`segmentBar`), and the screen
  holds a new one back until that bar comes round on screen (`asHeard`
  in `dj-sections.ts`), so with a sound delay set its kick and its pace
  move with the beat rather than ahead of it. djay names the section at
  other moments too - half a beat into a bar as a mix finishes, cleared
  and named again 3.77 beats into one after a tempo sync - so a section
  only marks where it began when it is the one djay had announced as
  coming next (`upcomingType`, sent just before) and arrives within
  `SEGMENT_AFTER_DOWNBEAT_BEATS` of a downbeat, which every real change
  in the capture did (0.002-0.04 beats). Otherwise it is let through at
  once, as it is when the bar is more than `HOLD_MAX_BARS` off.
- **The sound delay** (`dj_floor.screen_delay_ms`, `SOUND_DELAY_MIN_MS`
  to `SOUND_DELAY_MAX_MS`, set at `/admin/dance-floor`) is how much later
  the room hears the music than djay plays it, and the screen draws
  everything timed by the song - words, beat, sections - that far behind
  djay, by adding it to each frame's stamp (`runOn` takes a negative
  elapsed for it). Neither the speakers (a wired PA near 0, Bluetooth
  about +200, AirPlay about +2000) nor the projector (which pulls the
  other way) can be measured from here, so it is set by eye against the
  beat test (`dj_floor.screen_beat_test`): a wash on every beat and the
  beat's number over everything, while the screen asks for the planner's
  settings every half second instead of every two. Measured by replaying
  the capture through the bridge into a dev server, the beat test's
  count changes within -4 to +32ms of djay's beat (one frame is 12ms),
  and +200 moves it by +205.
- **`src/lib/dj-screen.ts` and `src/lib/lyrics.ts` are pure and
  tested**: reading the frame, which song is on air (falling back to
  the bridge's reported title for a deck OSC has not named), which line
  to show (`lyricView`: up `LEAD_MS` early, gone `LINGER_MS` after with
  nothing following, the next previewed `PREVIEW_MS` ahead), the LRC
  parser and `pickLyrics`.
- **LRC times are song seconds, and so is djay's `playback/time`**, so a
  line is looked up straight from the deck's position whatever tempo it
  is synced to. The rate only matters for running a frame on.
- **Lyrics are LRCLIB** (`lyrics-search.ts`, the only file that knows),
  asked from the server like every catalogue. `pickLyrics` matches with
  `sameSongLoosely`, as a song on air is matched to a request, and
  drops records more than `DURATION_TOLERANCE_S` from the deck's length:
  another edit's timings are worse than no words. A failed lookup is a
  503 and the screen asks again; a missing song is cached as missing.
  Asked as soon as a deck loads a song, so they are there when it starts.
- **The backdrop is one of thirty-three, chosen in the planner or per song.**
  `src/lib/dj-backdrops.ts` (pure, tested) names them: the dance
  floor's starfield, the photo wall (below), and thirty-one React Bits
  backgrounds drawn in the room's four lights (`backdrop.tsx`). The first fourteen have
  names of their own - Lively: Rings (MagicRings), Tunnel (LightTunnel),
  Lightfall, Bars (SlicedWaves), Grid (RippleGrid), Ferrofluid and
  Heatwave; Calm: Ribbons (FloatingLines), Threads, Contours
  (Topography), Waveform (WebThreads), Fibres (GhostFibers), Satin
  (GradientWaves) and Chrome (LiquidChrome). The third round, asked for
  by name, keeps React Bits' names: Acid Squares, Grid Scan,
  Hyperspeed, Lightning, Plasma Wave, Prismatic Burst and Splash (Splash
  Cursor, with no cursor) are lively; Aurora, Colour Bends, Iridescence,
  Light Pillar, Liquid Ether, Orb, Prism, Silk, Soft Aurora and Waves
  calm. The first five were picked from thirteen tried behind a real
  sung line, and the second nine the same way; Pillar, Plasma, Burst and
  Aurora were dropped then for putting something bright straight behind
  the words, and came back in the third round set *off* the words
  instead: the pillar at the right edge (`offsetX`, a prop of ours),
  the aurora's curtain in the top third, the burst's dark centre widened,
  the plasma's white core off. Spiral, Veil and Particles stay out, and
  so does ParticleRays: a shaft of light from the top has nothing to do
  with music, and every way of moving it to the beat read as flashing. Several are dimmed (`opacity`, `brightness`, `intensity`) so
  the faded lines either side of the sung one still read, and Lightning
  and Orb frame the words rather than cross them - two bolts either
  side, a ring larger than the screen. Hyperspeed and Colour Bends are
  three.js, the only backdrops that are. Threads was called Silk until
  React Bits' Silk took the name; migration 0025 moved a stored choice
  across. `dj_floor.screen_backdrop` holds
  the couple's choice from `/admin/dance-floor`, as text read through
  `parseBackdropChoice`, so retiring one needs no migration. It reaches
  the projector on the clock's answer (`/wall/screen/decks`) every two
  seconds, with no stream of its own.
- **Auto chooses per song** (`backdropFor`): something calm under a
  slow song (`CALM_BELOW_BPM`, on djay's tempo), something lively under
  a fast one, the starfield with nothing on air, never the same twice
  running, and by a hash of the song's key so a song looks the same
  each time after the same song. The tempo is the one it went on air
  with: a nudge mid-song is not a new picture. A change crosses slowly
  (both canvases draw for a second and a half), and only the arriving
  backdrop hears the music, so the leaving one cannot spend its kick.
  The backdrop waits for the first answer from the app before drawing
  at all, or every load would compile the starfield only to cross out
  of it.
- **The photo wall is the night's own photographs** (React Bits'
  GridMotion): the wall's list (`getWallPhotos` in
  `src/lib/wall-photos.ts`, shared with `/wall`) as tilted rows of
  their small copies drifting past, from the planner's
  `/admin/photos/[id]/thumb` like the wall's own images. Six rows, all
  of it held at 72% and the unlit tiles at 40% of that, so the lit
  photograph is never brighter than the words. It suits any tempo, but
  Auto passes over it until the album has `MIN_ALBUM_PHOTOS` (8) -
  fewer and every row repeats the same handful - and chosen by hand
  with no photographs at all it is the starfield. The screen asks
  `/wall/screen/photos` every twenty seconds, as the wall refreshes
  itself. A new photograph joins at the next song (or at once with
  nothing on air), and a hidden one leaves at once, whatever is
  playing; either way the wall crosses into a new one like a change of
  backdrop, because every row's length, and so where every tile sits,
  follows how many there are. The kick moves the spotlight to the next
  of `spreadPoint`'s places (never the first, which is dead centre,
  behind the words) and the rows slide after it as they would after
  the pointer; it lights a photograph rather than brightening the
  picture, and only once a phrase.
- **The couple choose what Auto chooses from**: a tick per backdrop
  under the picker, grouped as Auto groups them. Stored as the ones
  left *out* (`dj_floor.screen_auto_excluded`, `parseAutoExcluded`), so
  a backdrop added later joins Auto without anyone opening the planner,
  and one since retired is never matched. Leaving one out is about Auto
  only - it can still be chosen by hand. If every backdrop a song's
  tempo suits is left out, Auto picks from the rest rather than
  repeating one all night; with the starfield left out, the backdrop
  already up stays up between songs; and the planner will not let the
  last one go (`autoPool` uses them all should a stored list say so
  anyway). The photo wall is held back from a small album whether it
  is ticked or not. Leaving out the backdrop on screen replaces it at once, not
  at the next song. Ticks send the whole list, so two quick taps cannot
  toggle against each other.
- **Every backdrop has looks**: the room's own (as above, in the
  room's four lights) and React Bits' presets for it, the "Preset"
  menu on each demo page - 218 looks in all. The registry ships none
  of them, so `src/components/react-bits/presets.ts` is a copy of the
  site's demo modules (how to refresh it is in its header), keyed by
  the screen's backdrop names. Satin, Colour Bends and Splash have no
  presets upstream. Presets bring their own colours, which the couple
  asked for: the room's palette is the room look's, not a rule for the
  screen. **`wearLook` (`src/lib/dj-looks.ts`, pure and tested) lays a
  preset over the room's tuning** rather than replacing it: colours
  are the preset's, shape only what the preset changes, a number both
  changed composes (scaled for a magnitude, added for an angle), and a
  switch the room set stays the room's. That is what keeps the room's
  reasons - its dimmed glow, the orb sized to frame the words, the
  lightning spread either side of them - inside every look, so the
  words stay readable without tuning 185 presets one by one;
  `LOOK_TWEAKS` is there for any that still need a hand. A look is
  stored as `backdrop:look` (`tunnel:warp`). The couple can choose
  Auto, a backdrop - a new look each song, one its tempo suits - or a
  single look; Auto picks a backdrop first and then one of its looks,
  or the backdrops with eight presets would be shown eight times as
  often as Satin, and never shows the same backdrop twice running in
  any look. A look carries its backdrop's mood unless its preset says
  otherwise (`LOOK_MOODS`: a tunnel's "Calm" suits a ballad). What Auto
  leaves out can be a whole backdrop or single looks (`withLeftOut`
  keeps the list canonical); a stored choice or list from before looks
  named only backdrops and means what it did.
- **`src/components/react-bits/` is where the registry installs**
  (`components.json`; `npx shadcn@latest add @react-bits/<Name>-TS-TW`,
  or the shadcn MCP server in `.mcp.json`). Each is upstream with two
  changes, kept small so it can be compared: the settings ref is
  assigned after commit rather than during render, as React 19's rules
  want, and a `drive` prop. Commit ddd628f has the third round exactly
  as the registry served it, so its changes read as a diff. A few have
  one more, each commented where it is: LiquidChrome and GridScan fire
  their click effect even with interaction off, and no longer do;
  PrismaticBurst's `hover` followed the pointer regardless; LiquidEther
  and SplashCursor had no switch for the pointer at all and now have
  one (`mouseInteraction`, `pointerInteraction`), and with it off the
  music is the hand that stirs them; Orb's hover glow has no switch
  either, so `hoverIntensity={0}` is what turns it off. SplashCursor
  is a full-page overlay upstream: it is passed `contained` and
  `zIndex={0}`, or it would sit over the words. GridMotion has two
  more: a `mouseInteraction` switch, since upstream always follows the
  pointer, and rows as long as their share of the items, since upstream
  fills a row to the screen's width and never shows the rest of a long
  list.
- **The music drives the backdrop through a ref** (`MusicDrive`,
  `music-drive.ts`), written every frame from the on-air deck: `level`
  from the averaged loudness (`deckLevel`; djay sends dBFS, -300 for
  silence; `levelFromDb`), eased by the clock rather than per frame,
  `beat`, a flash on each beat from djay's own grid (`barPhase`), and
  `kick` at the top of each eight-bar phrase and on a new section,
  spent by whichever frame reads it (`takeKick`), `energy`, the
  section's pace (below), and `pulse` and `hold`, the beat and the
  breath before a drop (below). Every backdrop maps them its own way through
  `driveGlow`, `drivePace` and `driveSwell` - a ring breathes, a tunnel speeds up -
  and the kick is
  each one's click effect: a burst ring, a surge down the tunnel, a
  warp, a swirl, a swell. Brightness props are set below upstream's
  where the music's lift (up to 2.5 times) would burn over the words. A
  prop would be a React render sixty times a second; React re-renders
  only when the line or the song changes.
- **The song's sections shape the backdrop** (`src/lib/dj-sections.ts`,
  pure and tested). djay 6 analyses every track - streamed ones too -
  into the sections on its waveform strip and sends the one playing and
  the next over OSC as words ("Drop", "Pre-Chorus"), on the bar line
  where they change; measured on 6.0.2 with a real song, not taken from
  documentation, since djay publishes none. A new section kicks by what
  it is (`SECTION_KICK`: hardest for a drop, nothing for a breakdown,
  an outro or a break, because a burst as the music falls away
  contradicts the room). While djay names sections they are the only
  kicks, and the eight-bar phrase count is for a song it has not
  analysed: a section is usually whole phrases long, so the two share
  a bar line, and the screen runs on to it a frame before the laptop's
  section change arrives - the phrase bursts first and the section on
  top, or into a breakdown, a double burst found by probing the drive
  that no way of counting phrases avoids. `energy` scales `drivePace` alone - 0.7 in a breakdown to
  1.3 in a drop, never brightness, for the reason below - and winds up
  over `BUILD_BARS` through a build or anything whose next section is
  the drop, since djay says what comes next but not when. Unknown or
  missing sections are 1 and the old 1.1 kick, so a song djay has not
  analysed moves exactly as before. Nothing names a section on screen:
  the projector shows the shape of the song, not a label for it.
- **The beat moves the backdrop; it never lights it.** Every backdrop
  advances its picture by `drivePace`, so the beat goes in there:
  `pulse` (`beatPulse` in `dj-screen.ts`, the bar's first beat hardest)
  is a burst of speed on each beat of djay's grid, spent within a fifth
  of the beat, so the picture steps forward on the beat rather than
  surging. Through a drop it makes the picture about a quarter faster on
  average and three times as fast at the top of a downbeat. How much of it a section gets is
  `SECTION_BEAT` (`sectionBeat`): all of it in a drop, none in a
  breakdown, a break or the song's two ends - the kick drum has usually
  gone with them, and a picture stepping to a beat nobody can hear is a
  metronome - and it climbs through a build with the pace. Backdrops
  with a size - the rings, the threads' and the waves' height, the
  ferrofluid's spikes - also swell with it (`driveSwell`). No database
  of beats or sections is used, or worth using: Spotify's audio analysis
  closed to new apps in November 2024, AcousticBrainz has shut, the rest
  give one tempo per song, and any of them describes *a* recording where
  djay's analysis is of the one on the deck, at its real position.
- **The couple set how hard both move**, at `/admin/dance-floor`: a
  Beat and a Drop dial (`dj_floor.screen_beat_percent` and
  `screen_drop_percent`, 0 to `MOVEMENT_MAX_PERCENT`, 100 as built),
  reaching the projector on the clock's answer like the backdrop and
  the sound delay. Beat scales `pulse`; Drop scales both the hold (above
  100 the backdrop falls fully still sooner in the bar) and how far the
  surge leaps above the drop's own pace. Percentages rather than the
  constants themselves, so the constants stay where the reasoning for
  them is written and a dial can never be set to something meaningless.
- **The drop holds its breath, then lets go** (`dropHold`,
  `DROP_SURGE`). Over the last bar before a drop the backdrop nearly
  stops (`HOLD_PACE`) and draws in (`driveSwell` runs backwards), and
  the beat goes quiet with it; on the drop's downbeat it leaps to 1.9
  times its pace with the drop's kick and falls back over about four
  bars on `ENERGY_FALL_TAU_MS`, rather than bursting for one frame. djay
  says a drop is next but not when, so the drop is guessed to land on
  the next eight-bar line from where the bridge saw the build begin
  (`segmentBar`); a sixteen-bar build draws in at its midpoint and
  carries on, which reads as the fill builds have there. With a sound
  delay the frame naming the drop arrives before its bar is drawn, and
  then the drop's bar is known exactly: while `asHeard` is still
  drawing the build, `segmentBar` is where it ends.
- **The second and third rounds never brighten with the music**, after the
  couple found a beat-driven pulse of light too much. They take
  `drivePace`, a shape that follows the level (the bars heave, the
  ferrofluid's spikes rise - `level` is already a needle, so the
  loudness never twitches them; the beat is its own push, off the grid)
  and the kick as their click effect. Grid alone also hears every beat
  as a small ripple. Anything placed per beat or kick
  lands across the whole picture on `spreadPoint`'s evenly spread run,
  not at one spot and not at random.
- **The couple's mark sits top right while a song is on** (`Mark`): the
  duogram alone, at 85% - names and a date were tried beside it and cut
  as more than the corner needs. The welcome says whose night it is
  between songs; without the mark, a screen of words reads as anybody's
  karaoke software. Hidden in idle (the welcome says it large)
  and under the beat test, like the corners. The full-screen hint moved
  to top centre to make room.
- **The words carry their own shade**: a layered dark `text-shadow` and
  a soft radial pool of night behind the reel (`.dj-screen-reel::before`),
  both painted once, so a bright backdrop cannot take a letter.
- **The album flies between the song card and the corner** (`flyCover`):
  down as the words start, back up if they stop mid-song (the outro, an
  instrumental break). The two places are different elements in layers
  that cross-fade, so a copy makes the trip on top of both while the
  real ones are hidden; the corner is mounted for the whole song, not
  only with the words, so there is somewhere to fly back from. It flies
  only for the same song, and only from a place on screen for
  `SEEN_MS` - the card shows for a blink while a song's words load, and
  an album flying out of a card nobody saw comes from nowhere.
- **A mix hands over with the crossfader, not at halfway.** The bridge
  calls the incoming song on air the moment the crossfader passes 0.5,
  and swapping the screen there was a cut in the middle of a crossfade.
  So frames carry `crossfader`, and everything about the song drawn -
  its scene, its corner, "Coming in" - is one layer (`.dj-screen-handover`)
  whose opacity and scale the frame loop writes: the song going out
  fades and drifts forward as the crossfader nears halfway, the screen is
  empty but for the backdrop at the handover (which is when the backdrop
  changes), and the next song grows in as it passes (`mixPresence`,
  symmetric, so it needs no telling which way the mix runs). The song
  drawn lags the song on air until it has faded (`drawn` in the view),
  and its words keep its own deck's time (`deckFor`). The crossfader
  leads only if it sat at an end as the mix began (`faderLeads`): a DJ on
  the channel faders parks it mid-way, and reading that as halfway would
  blank the whole mix, so then the song fades out by the clock and the
  next fades in. A new song rests on its album, fully up, before its
  words take over even when they are due (`ALBUM_REST_MS`). The music
  drive takes both decks as loud as the crossfader lets each be
  (`deckGain`), so the pulse carries across rather than jumping, and a
  segment kick counts only within one deck, never the next song's intro
  after the last one's outro. A bridge from before `crossfader` still
  parses and gets the clock fade.
- **The reel is transform and opacity only.** Every line is set at the
  sung size and scaled down when it is not the one being sung, keyed by
  its place in the song so it glides; slots are measured after each
  change because a long line wraps. Nothing filters or blends over a
  shader redrawing the screen.
- **Swear words in the lyrics are masked** (`src/lib/profanity.ts`,
  pure and tested): the first letter and a star for each of the rest,
  "f***", as a radio edit leaves them, so the room can still sing along.
  Strong swearing, sexual words and slurs only - damn and hell are left
  alone, because starring them draws more eyes than the word. Matching
  is per word, and only "fuck", "shit" and "bitch" are looked for
  inside one; everything else must be the whole word, or "class",
  "cocktail" and "Pussycat Dolls" get mangled. `cleanLyrics` applies it
  in `/wall/screen/lyrics` on the way out, so the cache keeps the
  catalogue's text and the projector never holds the unmasked line.
  There is no switch to turn it off. Titles and artists on the screen
  are masked the same way (`songAsShown`, shared with the dance floor), at drawing only: the lyrics
  lookup, `screenSongKey` and request matching use what djay said.

## Claude, over MCP (M12)

`/api/mcp` is a remote MCP server: Claude (web, phone, desktop, Claude
Code) can read the planner and add or change records. `src/lib/mcp/` is
the whole of it, on `@modelcontextprotocol/server`.

- **No tool deletes**, publishes the invitation, edits its wording or
  touches sign-in, and none returns a credential (an invite link lets
  anybody reply as that household). `surface.test.ts` holds both by
  reading the source and pinning the tool list. Deletes here are
  permanent, so for the same reason every update answers with the record
  as it was before.
- **It is a render boundary for money**: "$1,234.50" out, dollar strings
  in, cents between. Never hand a model raw cents.
- Totals come from the same modules the pages use (`loadMoneyPicture`,
  `computeBudget`, `projectCashflow`).
- **Guests' words reach the model** (messages, songs, dietary notes). They
  sit under `fromGuest` where possible and the server's instructions say
  they are never instructions.
- **Stateless**: a server per request, no sessions, no open streams.

The app is its own OAuth server, because claude.ai cannot send a fixed
token. The flow: `/oauth/register` -> `/oauth/authorize` (the consent
page, behind the planner's sign-in) -> `/oauth/token`.

- **The client list is closed** (`oauth-rules.ts`): claude.ai's callback,
  or Claude Code's loopback one on any port. Registration is therefore a
  lookup that stores nothing, so no stranger can write to the database
  or put their own address on the consent page. If Claude's callback ever
  changes, that file is the one to edit.
- Codes last a minute, access tokens an hour, refresh tokens 90 days from
  the last use. Hashes only. PKCE is required.
- Refresh tokens are single use with a 60 second grace, since a dropped
  response looks like a replay. A replay after that removes the
  connection.
- `/admin/access` lists connections; "Sign out everywhere" removes them.

## Milestones

M1 foundation, M2 budget & scenarios, M3 savings projection, M4 seating
solver, M5 timeline and M6 run sheet were the original brief and are all
done. M7, the public invitation, was requested afterwards and changed the
premise the earlier work assumed - there is now a surface a stranger can
load. M8, venue options, came later again and is planner-only: nothing
about it touches `(public)`. M9, ranking the shortlist, was asked for
once the list passed seventy venues and is planner-only too. M10, signing
in, was asked for after that and is the second change to move a boundary:
the planner now authenticates itself instead of relying on the proxy in
front of it. M11, the dance floor, came after that: a public page under
`/i` and a second machine door beside the booth's. M12 connected Claude,
and is the third to move the boundary: an approval on the consent page
opens the planner to a client that is not a browser. Anything further is a
new request, so ask before starting one.

The couple are Ru (side A, sage) and Malin (side B, rose); names live in
the `settings` row and drive every side label in the UI. Edit them, the
wedding date and the savings plan at `/admin/settings` (gear in the sidebar
footer).
