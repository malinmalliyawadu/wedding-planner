# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Three audiences, one deployment. No audience wins by default: each surface is
judged against the people who use it.

- **The couple, Ru (side A) and Malin (side B)** - the only planner users.
  They share one account (a passkey records a device, not a person) and plan
  as much on their phones as on a laptop, often together and sometimes
  disagreeing. Their job is to decide what the wedding costs, whether they can
  pay for it on time, who comes, where everyone sits, and what happens when.
- **Guests (~100, around 120 at most)** - strangers to the app who arrive from
  a link sent to their household, on whatever phone and browser they own, to
  read the invitation, reply for their household, request songs and add
  photographs. They come once to open it and return for a single fact (when,
  where, what to wear, reply by) late at night.
- **The room on the night** - guests in a dark marquee, drink in hand, scanning
  a table QR code to queue and vote songs for the DJ; a projector laptop
  showing the photo wall; the photo booth and DJ laptop as machine clients.

## Product Purpose

A private wedding planner with a public invitation attached. The planner
exists for budget scenario modelling and the savings projection: what the
wedding costs under each set of choices, what one more guest costs, which cuts
to make first, and whether the balance is ever negative on a day a payment
falls due. Seating, timeline, run sheet, venue comparison and ranking are
supporting structure around those two questions.

The public half is the invitation itself: an addressed card per household,
the reply, the day's programme, the album and the dance floor.

Success is a wedding on Saturday 20 March 2027 that was paid for without a
missed payment, decided by the two of them with the numbers in front of them,
and an invitation guests remember opening. After the day the invitation and
photo album stay up as a keepsake; the planner goes quiet.

## Positioning

Built for exactly one wedding and exactly two people, so it can be opinionated
where a general wedding product cannot:

- Money is modelled, not listed: scenarios, tier choices, marginal guest cost,
  ranked compromises and a solvency check on every due date.
- Taste is recorded, never computed. Venue comparison states only checkable
  facts and marks estimates as estimates; preference comes from the couple's
  own head-to-head answers.
- One source of truth per fact: the run sheet is the guests' programme, the
  invitation's date is the planner's date, so the two audiences can never be
  told different things.

## Operating Context

- Planner: phones (390px must hold up) and laptops, signed in with a passkey;
  shared views via URL (`?s=` scenario selection).
- Invitation: opened from a link in a message chat, previewed as a link card,
  read on any phone including Firefox and older system browsers; guests may be
  on marquee wifi on the day.
- Printed and exported artefacts: run sheet PDFs per supplier, a subscribable
  calendar feed, QR codes printed for tables and the photo booth.
- On the night: a projector wall, a photo booth uploading to the album, and a
  DJ laptop running djay driven by a bridge script.

## Capabilities and Constraints

- Planner modules: budget and scenarios, compromise ranking, savings
  projection, guests and households (CSV import), seating solver, timeline with
  calendar feed, run sheet with PDFs, venue comparison, import and ranking,
  invitations and playlist, photo moderation, dance floor control, access and
  settings.
- Public surfaces: the front door at `/`, the household invitation at
  `/i/<token>`, the album, the booth print page, the dance floor at both its
  doors.
- All money is integer NZD cents; dates are Pacific/Auckland calendar dates.
- The invitation link is the guest's only credential. No guest accounts,
  logins or email.
- The public site is unpublished by default; going live is a deliberate act.
- Guests see what they need and no more: the front door shows names, date and
  town only; song "already asked" never says by whom; supplier notes are never
  published; link previews carry no names, date or address.
- Non-goals: guest accounts, a vendor directory, place cards, email sending,
  native apps, per-person planner accounts.
- Open: how long the invitation and album stay up after the day, and whether
  anything changes on them once the wedding has happened.

## Brand Commitments

- The couple's names come from settings and drive every side label; side A is
  Ru, side B is Malin.
- The duogram (two interlocked rings) is the couple's mark; it is the app icon
  and is struck into the invitation's wax seal.
- The venue is Pencarrow Lodge; its drawing and the cocktail dress-code
  illustration only show while settings still say so.
- Voice to guests: warm and formal like an engraved card, never stiff. Facts a
  guest must act on (date, time) are given in figures, never spelled out.
- Voice in the planner: plain, factual, and honest about estimates and blanks
  (an unknown is shown as unknown, never as zero).

## Evidence on Hand

- Real: the couple's names, wedding date, venue, the couple photograph for the
  link preview (`src/assets/og/couple.jpg`), licensed watercolour florals
  (`src/assets/florals`), pen-and-ink sketches (`src/assets/sketches`),
  vendored fonts (`src/assets/fonts`), a real venue shortlist of seventy-plus.
- The seed (`pnpm db:seed`) is a realistic but fake wedding for development;
  its households, guests and venue are not real.
- Absent and not to be fabricated: guest testimonials, real guest names in
  examples, stock photographs of other couples.

## Product Principles

1. Never silently produce a bad answer. Budget, seating, venues and the
   projection all report what is estimated, blocked or unknown rather than
   hiding it behind a confident number.
2. The safe state is the default. Unpublished, closed, private-by-default; a
   stranger can reach only what was deliberately opened.
3. Two audiences, one truth. Anything both the couple and guests see comes
   from one record, so they cannot disagree.
4. Record the couple's judgement, do not infer it. The app does the arithmetic
   and leaves taste to the two of them.
5. Phones are first-class for everyone: the couple plan on them, guests open
   the invitation on them, and the night runs on them.

## Accessibility & Inclusion

WCAG AA across both halves. Reduced motion must leave every page complete.
Macrons (te reo Māori place and household names) must render correctly
everywhere, including generated PDFs.
