import {
  boolean,
  check,
  date,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  serial,
  smallint,
  text,
  time,
  timestamp,
  unique,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { relations, sql } from "drizzle-orm";

export const inviteStageEnum = pgEnum("invite_stage", [
  "not_invited",
  "save_the_date",
  "invited",
  "confirmed",
]);

export const sideEnum = pgEnum("side", ["a", "b", "both"]);

export const ageBracketEnum = pgEnum("age_bracket", ["adult", "child", "infant"]);

export const rsvpStatusEnum = pgEnum("rsvp_status", [
  "pending",
  "attending",
  "declined",
]);

export const taskOwnerEnum = pgEnum("task_owner", ["a", "b", "both"]);

export const constraintKindEnum = pgEnum("constraint_kind", ["together", "apart"]);

export const venueStatusEnum = pgEnum("venue_status", [
  "considering",
  "shortlisted",
  "booked",
  "ruled_out",
]);

/**
 * Which of the two of you answered a head-to-head. Side A and B as
 * everywhere else, but with no "both" member: a preference is one
 * person's, and the pair you agree on is two rows rather than one.
 */
export const venueJudgeEnum = pgEnum("venue_judge", ["a", "b"]);

/**
 * Single-row table (id is always 1, enforced by check) holding the few
 * global facts the app needs: who the couple are and when the wedding is.
 */
export const settings = pgTable(
  "settings",
  {
    id: integer("id").primaryKey().default(1),
    partnerAName: text("partner_a_name").notNull(),
    partnerBName: text("partner_b_name").notNull(),
    weddingDate: date("wedding_date"),
    monthlyContributionCents: integer("monthly_contribution_cents")
      .notNull()
      .default(0),
    /** Day of the month the monthly saving lands; clamped in short months. */
    contributionDayOfMonth: integer("contribution_day_of_month")
      .notNull()
      .default(1),
    /**
     * What an outside caterer charges a head. Used to price venues that
     * do not cater, so a dry hire and an all-in venue can be compared on
     * the same bill. It is an assumption, labelled as one wherever it is
     * spent; the default is a plausible NZ figure to start from.
     */
    cateringPerHeadCents: integer("catering_per_head_cents")
      .notNull()
      .default(14_500),
    /** Null charges children at the adult rate, as everywhere else. */
    cateringPerChildCents: integer("catering_per_child_cents").default(7_000),
  },
  (t) => [
    check("settings_singleton", sql`${t.id} = 1`),
    check(
      "settings_contribution_day_range",
      sql`${t.contributionDayOfMonth} between 1 and 31`,
    ),
  ],
);

/**
 * A household is also the unit of invitation. `inviteToken` is the whole
 * of the public site's access control: the link is the credential, so it
 * is long, unguessable and unique. Null means no link has been minted
 * yet, which is a real state - it is what "not invited" looks like from
 * the guest's side - so it is deliberately not defaulted.
 */
export const households = pgTable("households", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  address: text("address"),
  inviteStage: inviteStageEnum("invite_stage").notNull().default("not_invited"),
  notes: text("notes"),
  inviteToken: text("invite_token").unique(),
  /** Set the first time the household submits; edits after that keep it. */
  rsvpRespondedAt: timestamp("rsvp_responded_at", { withTimezone: true }),
  /** Free text left for the couple on the RSVP card. */
  rsvpMessage: text("rsvp_message"),
});

/**
 * The songs a household asked for on the reply card, collected into
 * one playlist. Up to three per household (`MAX_SONG_REQUESTS` in
 * `src/lib/songs.ts`), replaced whole every time the card is sent, and
 * kept in the order they were entered - the first one is the one they
 * thought of first.
 *
 * `externalId` is the search provider's track id when the song was
 * picked from the autocomplete, and null when it was typed. It is what
 * lets two households' picks be recognised as the same song without
 * comparing spellings; the title and artist are stored as well because
 * the playlist must not depend on a third party still answering.
 */
export const songRequests = pgTable("song_requests", {
  id: serial("id").primaryKey(),
  householdId: integer("household_id")
    .notNull()
    .references(() => households.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  /** Null when the request was typed and did not split into two halves. */
  artist: text("artist"),
  externalId: text("external_id"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const tables = pgTable(
  "tables",
  {
    id: serial("id").primaryKey(),
    name: text("name").notNull(),
    capacity: integer("capacity").notNull(),
  },
  (t) => [check("tables_capacity_positive", sql`${t.capacity} > 0`)],
);

export const guests = pgTable("guests", {
  id: serial("id").primaryKey(),
  householdId: integer("household_id")
    .notNull()
    .references(() => households.id, { onDelete: "cascade" }),
  firstName: text("first_name").notNull(),
  lastName: text("last_name").notNull(),
  side: sideEnum("side").notNull().default("both"),
  ageBracket: ageBracketEnum("age_bracket").notNull().default("adult"),
  dietaryNotes: text("dietary_notes"),
  rsvpStatus: rsvpStatusEnum("rsvp_status").notNull().default("pending"),
  tableId: integer("table_id").references(() => tables.id, {
    onDelete: "set null",
  }),
  /** Placed by hand; the seating solver will not move them. */
  pinned: boolean("pinned").notNull().default(false),
});

/**
 * Costs are split into a fixed component and a per-head component so a
 * guest-count change recalculates the whole budget correctly.
 * perChildCostCents: null means children are charged at the adult rate;
 * a value (including 0) overrides it. Infants are never charged.
 */
export const budgetItems = pgTable(
  "budget_items",
  {
    id: serial("id").primaryKey(),
    category: text("category").notNull(),
    name: text("name").notNull(),
    fixedCostCents: integer("fixed_cost_cents").notNull().default(0),
    perHeadCostCents: integer("per_head_cost_cents").notNull().default(0),
    perChildCostCents: integer("per_child_cost_cents"),
    priorityA: smallint("priority_a").notNull().default(3),
    priorityB: smallint("priority_b").notNull().default(3),
    notes: text("notes"),
  },
  (t) => [
    check("budget_items_priority_a_range", sql`${t.priorityA} between 1 and 5`),
    check("budget_items_priority_b_range", sql`${t.priorityB} between 1 and 5`),
  ],
);

export const itemOptions = pgTable("item_options", {
  id: serial("id").primaryKey(),
  budgetItemId: integer("budget_item_id")
    .notNull()
    .references(() => budgetItems.id, { onDelete: "cascade" }),
  label: text("label").notNull(),
  fixedCostCents: integer("fixed_cost_cents").notNull().default(0),
  perHeadCostCents: integer("per_head_cost_cents").notNull().default(0),
  perChildCostCents: integer("per_child_cost_cents"),
  sortOrder: integer("sort_order").notNull().default(0),
});

/**
 * Guest counts are stored per bracket because per-head costs differ:
 * adults pay full rate, children pay perChildCostCents where set,
 * infants are free (and therefore not stored).
 */
export const scenarios = pgTable("scenarios", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  adultCount: integer("adult_count").notNull(),
  childCount: integer("child_count").notNull().default(0),
  notes: text("notes"),
});

/**
 * A scenario includes every budget item at its base cost by default.
 * A row here overrides that: either selecting a tier (itemOptionId)
 * or excluding the item entirely (excluded = true).
 */
export const scenarioChoices = pgTable(
  "scenario_choices",
  {
    scenarioId: integer("scenario_id")
      .notNull()
      .references(() => scenarios.id, { onDelete: "cascade" }),
    budgetItemId: integer("budget_item_id")
      .notNull()
      .references(() => budgetItems.id, { onDelete: "cascade" }),
    itemOptionId: integer("item_option_id").references(() => itemOptions.id, {
      onDelete: "set null",
    }),
    excluded: boolean("excluded").notNull().default(false),
  },
  (t) => [primaryKey({ columns: [t.scenarioId, t.budgetItemId] })],
);

/**
 * A venue under consideration, before one of them becomes *the* venue.
 *
 * Costs use the same fixed + per-head split as budget items, so what a
 * venue actually costs at your real guest count falls out of the same
 * arithmetic as the rest of the budget rather than a second, subtly
 * different one. `minimumSpendCents` is the mechanic budget items do not
 * have: a floor on the catering spend that a small wedding pays whether
 * it eats it or not.
 *
 * Everything here is a fact that can be checked - seats, money, whether
 * the date is free. How a place *feels* is deliberately not a column:
 * it belongs in `notes`, not in a number that would let a spreadsheet
 * appear to settle the one decision that is least about arithmetic.
 *
 * Venues are their own record and write nothing into budget items or
 * scenarios. The comparison is useful long before the budget is settled,
 * and a venue you later delete must not tear a hole in a saved scenario.
 */
export const venues = pgTable(
  "venues",
  {
    id: serial("id").primaryKey(),
    name: text("name").notNull(),
    status: venueStatusEnum("status").notNull().default("considering"),
    /** The town, as you would say it out loud. */
    locality: text("locality"),
    address: text("address"),
    url: text("url"),
    /** Null means not found out yet, which is different from zero. */
    seatedCapacity: integer("seated_capacity"),
    standingCapacity: integer("standing_capacity"),
    /**
     * The hire fee, which a minimum spend does not count towards.
     *
     * Null means nobody has been quoted one yet, and unlike the per-head
     * rate there is nothing sensible to fill the gap with - so a venue
     * with no figure is blocked rather than estimated. Zero is a real
     * quote and stays one: plenty of places roll the room into a
     * per-head package and charge no separate hire at all.
     */
    hireFixedCostCents: integer("hire_fixed_cost_cents"),
    /**
     * Null means no per-head figure from this venue - either they do not
     * cater or nobody has asked yet. The comparison then prices an
     * outside caterer at the assumed rate in `settings`, so a dry hall
     * cannot win on a blank field. Zero would mean they genuinely feed
     * everyone for nothing, which is not a quote anyone receives.
     */
    perHeadCostCents: integer("per_head_cost_cents"),
    /** Null means children are charged at the adult rate, as in budget items. */
    perChildCostCents: integer("per_child_cost_cents"),
    /** Floor on the per-head spend. Null means there is no minimum. */
    minimumSpendCents: integer("minimum_spend_cents"),
    /** Is our date free: null until somebody has actually asked. */
    dateAvailable: boolean("date_available"),
    /** Door-to-door from town, in minutes. */
    travelMinutes: integer("travel_minutes"),
    /** When the music has to stop. A deal-breaker that hides in a PDF. */
    curfew: time("curfew"),
    siteVisitDate: date("site_visit_date"),
    /** What the hire fee covers, in their words. */
    hireIncludes: text("hire_includes"),
    notes: text("notes"),
  },
  (t) => [
    check(
      "venues_seated_capacity_positive",
      sql`${t.seatedCapacity} is null or ${t.seatedCapacity} > 0`,
    ),
    check(
      "venues_standing_capacity_positive",
      sql`${t.standingCapacity} is null or ${t.standingCapacity} > 0`,
    ),
    check(
      "venues_travel_minutes_non_negative",
      sql`${t.travelMinutes} is null or ${t.travelMinutes} >= 0`,
    ),
  ],
);

/**
 * One person's answer to "which of these two would you rather get
 * married at". The whole of the venue ranking is built from this table
 * and nothing else - see `src/lib/venue-ranking.ts`.
 *
 * Three constraints carry the shape:
 *
 * - **The pair is stored one way round**, lower id first. Without that,
 *   the same two venues could be judged twice under two spellings and
 *   the ranking would count one opinion as two.
 * - **One verdict per pair per person**, so re-answering replaces rather
 *   than stacks. A comparison is what you think of that pair, not an
 *   event that happened - clicking the same way twice must not weigh
 *   double.
 * - **The winner has to be one of the two**, or null for "cannot split
 *   them", which is a real answer and not a missing one.
 */
export const venueComparisons = pgTable(
  "venue_comparisons",
  {
    id: serial("id").primaryKey(),
    venueAId: integer("venue_a_id")
      .notNull()
      .references(() => venues.id, { onDelete: "cascade" }),
    venueBId: integer("venue_b_id")
      .notNull()
      .references(() => venues.id, { onDelete: "cascade" }),
    /** Null means the two could not be split, which is a verdict. */
    winnerId: integer("winner_id").references(() => venues.id, {
      onDelete: "cascade",
    }),
    judge: venueJudgeEnum("judge").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("venue_comparisons_pair_judge").on(t.venueAId, t.venueBId, t.judge),
    check("venue_comparisons_ordered_pair", sql`${t.venueAId} < ${t.venueBId}`),
    check(
      "venue_comparisons_winner_in_pair",
      sql`${t.winnerId} is null or ${t.winnerId} in (${t.venueAId}, ${t.venueBId})`,
    ),
  ],
);

export const payments = pgTable("payments", {
  id: serial("id").primaryKey(),
  budgetItemId: integer("budget_item_id")
    .notNull()
    .references(() => budgetItems.id, { onDelete: "cascade" }),
  amountCents: integer("amount_cents").notNull(),
  dueDate: date("due_date").notNull(),
  paidDate: date("paid_date"),
  notes: text("notes"),
});

export const contributions = pgTable("contributions", {
  id: serial("id").primaryKey(),
  date: date("date").notNull(),
  amountCents: integer("amount_cents").notNull(),
  source: text("source").notNull(),
  notes: text("notes"),
});

export const seatingConstraints = pgTable(
  "seating_constraints",
  {
    id: serial("id").primaryKey(),
    guestAId: integer("guest_a_id")
      .notNull()
      .references(() => guests.id, { onDelete: "cascade" }),
    guestBId: integer("guest_b_id")
      .notNull()
      .references(() => guests.id, { onDelete: "cascade" }),
    kind: constraintKindEnum("kind").notNull(),
    weight: smallint("weight").notNull(),
  },
  (t) => [
    check("seating_constraints_weight_range", sql`${t.weight} between 1 and 10`),
    check(
      "seating_constraints_distinct_guests",
      sql`${t.guestAId} <> ${t.guestBId}`,
    ),
  ],
);

export const tasks = pgTable("tasks", {
  id: serial("id").primaryKey(),
  title: text("title").notNull(),
  dueDate: date("due_date"),
  owner: taskOwnerEnum("owner").notNull().default("both"),
  done: boolean("done").notNull().default(false),
  category: text("category"),
  notes: text("notes"),
  /**
   * The due date is a placeholder that depends on something outside this
   * app - local marriage law, most obviously - and needs checking.
   */
  needsConfirmation: boolean("needs_confirmation").notNull().default(false),
});

/**
 * The day itself. One canonical run sheet; each recipient gets the
 * moments that concern them, never a separate rewritten timeline.
 */
export const runSheetItems = pgTable("run_sheet_items", {
  id: serial("id").primaryKey(),
  startTime: time("start_time").notNull(),
  /** Null for a moment rather than a stretch. */
  endTime: time("end_time"),
  title: text("title").notNull(),
  detail: text("detail"),
  location: text("location"),
  /** Who is running this moment, in plain words. */
  lead: text("lead"),
  /**
   * Shown on the public invitation's schedule. Guests are just another
   * audience for the one canonical timeline - there is no second, guest
   * copy of the day that could drift out of step with this one. Off by
   * default: load-ins and supplier calls are nobody else's business.
   */
  guestVisible: boolean("guest_visible").notNull().default(false),
  /**
   * What guests are told about this moment. Separate from `detail`
   * because that is written for suppliers - "signing needs two
   * witnesses", "power is on the north wall" - and publishing it would
   * be publishing the couple's operational notes.
   *
   * The time, the title and the place stay canonical and shared: those
   * are the facts that must never disagree between the two audiences.
   * Only the wording around them differs.
   */
  guestNote: text("guest_note"),
});

export const runSheetRecipients = pgTable("run_sheet_recipients", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  /** e.g. "Photographer", "Celebrant" - what they are to the day. */
  role: text("role").notNull(),
  notes: text("notes"),
  sortOrder: integer("sort_order").notNull().default(0),
});

export const runSheetItemRecipients = pgTable(
  "run_sheet_item_recipients",
  {
    itemId: integer("item_id")
      .notNull()
      .references(() => runSheetItems.id, { onDelete: "cascade" }),
    recipientId: integer("recipient_id")
      .notNull()
      .references(() => runSheetRecipients.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.itemId, t.recipientId] })],
);

/**
 * Everything the invitation says, in one singleton row (id always 1) to
 * match the settings table.
 *
 * `published` is the master switch and defaults to off: until it is
 * turned on, every invite link 404s. A wedding site that is live before
 * anyone means it to be is the failure mode worth engineering against,
 * so the safe state is the default rather than something to remember.
 */
export const publicSite = pgTable(
  "public_site",
  {
    id: integer("id").primaryKey().default(1),
    published: boolean("published").notNull().default(false),
    /** Standfirst on the opened card, in the couple's own words. */
    welcomeMessage: text("welcome_message"),
    venueName: text("venue_name"),
    venueAddress: text("venue_address"),
    /** Straight to the map app rather than making guests retype an address. */
    venueMapUrl: text("venue_map_url"),
    arrivalTime: time("arrival_time"),
    ceremonyTime: time("ceremony_time"),
    dressCode: text("dress_code"),
    giftNote: text("gift_note"),
    travelNotes: text("travel_notes"),
    accommodationNotes: text("accommodation_notes"),
    rsvpDeadline: date("rsvp_deadline"),
    photosEnabled: boolean("photos_enabled").notNull().default(true),
    /** Held back until the seating plan is final, then flipped on. */
    tableRevealEnabled: boolean("table_reveal_enabled").notNull().default(false),
  },
  (t) => [check("public_site_singleton", sql`${t.id} = 1`)],
);

/** Answers to the questions that otherwise arrive as texts at 11pm. */
export const faqItems = pgTable("faq_items", {
  id: serial("id").primaryKey(),
  question: text("question").notNull(),
  answer: text("answer").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  published: boolean("published").notNull().default(true),
});

/**
 * Guest photographs. The file itself lives in object storage; this row
 * is the index, so the database stays the thing you query and the bucket
 * stays the thing you stream from.
 *
 * householdId is nullable and set null on delete: removing a household
 * from the guest list must not delete photographs of the day.
 */
export const photos = pgTable("photos", {
  id: serial("id").primaryKey(),
  householdId: integer("household_id").references(() => households.id, {
    onDelete: "set null",
  }),
  /** Whoever typed their name on the upload screen; not a guest record. */
  uploaderName: text("uploader_name"),
  /**
   * Set when the photo booth sent it (`/api/booth/photos`): the booth's
   * own ID for the session, which is also what the guest's QR code
   * carries to `/i/booth/[id]`. Unique, so the booth sending a session
   * twice (a retry, a resend from its admin page) replaces the photo
   * rather than adding one. Null for everything guests upload.
   */
  boothSessionId: text("booth_session_id").unique(),
  /** Key within the bucket. Opaque, random, never guessable from the id. */
  storageKey: text("storage_key").notNull().unique(),
  /**
   * A small copy, made on the guest's phone at the same time as the
   * full one.
   *
   * The album could have leaned on next/image instead, but that would
   * mean exposing `/_next/image` to unauthenticated guests - and the
   * optimiser fetches any same-origin path it is given, which turns it
   * into a way around the sign-in for every private route that returns an
   * image. Shipping our own thumbnail keeps the public surface to `/i`.
   */
  thumbStorageKey: text("thumb_storage_key").unique(),
  contentType: text("content_type").notNull(),
  byteSize: integer("byte_size").notNull(),
  width: integer("width"),
  height: integer("height"),
  caption: text("caption"),
  /** Hidden by the couple. The row and the object both stay. */
  hidden: boolean("hidden").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/**
 * The dance floor's request queue (see `src/lib/dj-queue.ts`, where the
 * statuses are explained). Guests add songs and vote from their phones;
 * the bridge on the DJ laptop hands them to djay Pro one at a time.
 */
export const djItemStatusEnum = pgEnum("dj_item_status", [
  "queued",
  "cued",
  "playing",
  "played",
  "skipped",
  "removed",
  "unavailable",
]);

export const djVoteKindEnum = pgEnum("dj_vote_kind", ["up", "skip", "down"]);

/** Who the floor takes requests from: `FLOOR_ACCESS` in dj-queue.ts. */
export const djFloorAccessEnum = pgEnum("dj_floor_access", ["closed", "venue", "everyone"]);

/**
 * The dance floor's switches. A singleton like `public_site`, and shut by
 * default for the same reason: a request page that opens before anyone
 * meant it to is a queue full of jokes by the time the DJ arrives.
 */
export const djFloor = pgTable(
  "dj_floor",
  {
    id: integer("id").primaryKey().default(1),
    /**
     * Who may ask and vote: nobody, the venue's QR code only, or every
     * invitation link as well (`floorIsOpen`).
     */
    access: djFloorAccessEnum("access").notNull().default("closed"),
    /** Households that must vote to skip before the bridge presses Skip. */
    skipVotesNeeded: integer("skip_votes_needed").notNull().default(5),
    /** When the bridge last asked what to do: is the laptop still there? */
    bridgeSeenAt: timestamp("bridge_seen_at", { withTimezone: true }),
    /**
     * The secret in the venue's QR code (`/i/dance/<code>`), which opens
     * the dance floor without an invitation link. Same shape and strength
     * as an invite token. Null until the couple make one; replacing it
     * retires every printed copy of the old one.
     */
    shareCode: text("share_code"),
    /**
     * The effects the laptop says djay has been taught (`fx.config.json`,
     * reported by the bridge), in its order: the planner's buttons. Kept
     * when the laptop goes, so the panel does not empty itself during a
     * dropped connection; the buttons are disabled instead.
     */
    bridgeEffects: text("bridge_effects")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /**
     * The lyrics screen's background: a backdrop from `dj-backdrops.ts`
     * (in a look per song), one look of one (`tunnel:warp`), or `auto` to
     * choose one per song. Text rather than an enum, read through
     * `parseBackdropChoice`, so retiring a backdrop or a look needs no
     * migration and a stored one that has gone simply reads as Auto.
     */
    screenBackdrop: text("screen_backdrop").notNull().default("auto"),
    /**
     * The backdrops and looks Auto never picks (`parseAutoExcluded`). The
     * ones left out rather than the ones kept in, so a backdrop or look
     * added later joins Auto by itself; text for the same reason as
     * `screen_backdrop`.
     */
    screenAutoExcluded: text("screen_auto_excluded")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /**
     * How much later the room hears the music than djay plays it, in
     * milliseconds, and so how far behind djay the lyrics screen draws
     * the words, the beat and the surges (`SOUND_DELAY_MIN_MS` in
     * `dj-screen.ts`). Negative when the projector is the later of the two.
     */
    screenDelayMs: integer("screen_delay_ms").notNull().default(0),
    /** Whether the lyrics screen shows the beat test, for setting the delay by eye. */
    screenBeatTest: boolean("screen_beat_test").notNull().default(false),
    /**
     * How hard the lyrics screen's backdrop moves to the beat, and how
     * big a drop's hold and surge are, as percentages of how they were
     * built: 100 as built, 0 off, 200 twice (`MOVEMENT_MAX_PERCENT` in
     * `dj-screen.ts`). Whole percentages, so no float is stored.
     */
    screenBeatPercent: integer("screen_beat_percent").notNull().default(100),
    screenDropPercent: integer("screen_drop_percent").notNull().default(100),
  },
  (t) => [
    check("dj_floor_singleton", sql`${t.id} = 1`),
    check("dj_floor_skip_votes_positive", sql`${t.skipVotesNeeded} > 0`),
    check("dj_floor_screen_delay_range", sql`${t.screenDelayMs} between -500 and 2500`),
    check("dj_floor_screen_beat_range", sql`${t.screenBeatPercent} between 0 and 200`),
    check("dj_floor_screen_drop_range", sql`${t.screenDropPercent} between 0 and 200`),
  ],
);

/**
 * Effects the couple asked djay to play (`src/lib/dj-effects.ts`). The
 * bridge collects a press on its next poll, which stamps `sent_at`; one
 * it does not collect within `EFFECT_TTL_MS` is never sent. A press is a
 * row rather than a flag so two in quick succession are two effects.
 */
export const djEffects = pgTable("dj_effects", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().defaultNow(),
  sentAt: timestamp("sent_at", { withTimezone: true }),
});

export const djQueueItems = pgTable(
  "dj_queue_items",
  {
    id: serial("id").primaryKey(),
    title: text("title").notNull(),
    artist: text("artist"),
    /** The catalogue's track id when picked, for provenance. Never looked up. */
    externalId: text("external_id"),
    /** `songKey(title, artist)`: what "the same song" means. */
    songKey: text("song_key").notNull(),
    /**
     * The album cover, found by the server after the row is written
     * (`fillCover`) - never taken from a guest's browser, since every
     * other guest sees it. Null when the catalogue had nothing it was
     * sure was the same song.
     */
    coverUrl: text("cover_url"),
    /**
     * Who asked: a household through its invitation link, or a phone
     * through the venue's QR code (see `Asker` in dj-queue.ts). Both null
     * for the couple, or a song the DJ played unasked.
     */
    householdId: integer("household_id").references(() => households.id, {
      onDelete: "set null",
    }),
    /** SHA-256 of the phone's cookie, never the cookie itself. */
    phoneKey: text("phone_key"),
    status: djItemStatusEnum("status").notNull().default("queued"),
    /**
     * The couple pressed skip, or removed it once djay already had it.
     * The bridge presses Skip as soon as it is on air.
     */
    skipRequested: boolean("skip_requested").notNull().default(false),
    /** Why the bridge (or Claude) could not cue it, in their words. */
    note: text("note"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    /** When djay was given it; see `staleCues` for why it is kept. */
    cuedAt: timestamp("cued_at", { withTimezone: true }),
    startedAt: timestamp("started_at", { withTimezone: true }),
    endedAt: timestamp("ended_at", { withTimezone: true }),
  },
  (t) => [
    // A song is on the list once at a time. Two phones adding the same
    // song in the same second is exactly the race this settles.
    uniqueIndex("dj_queue_items_active_song")
      .on(t.songKey)
      .where(sql`${t.status} in ('queued', 'cued', 'playing')`),
    check(
      "dj_queue_items_one_asker",
      sql`${t.householdId} is null or ${t.phoneKey} is null`,
    ),
  ],
);

/**
 * One asker's vote on one request: a household (per household, not per
 * guest, as with song requests - the link is the identity and it is
 * shared) or a phone that came in through the venue's QR code.
 *
 * Exactly one of the two is set. The two unique constraints are the lock
 * on voting twice; Postgres treats nulls as distinct, so a phone's vote
 * never collides with a household's on the first, nor the other way round.
 *
 * The two `_direction` indexes are the lock on voting a waiting song both
 * up and down: one row per asker per song among everything that is not a
 * skip. Written as `<> 'skip'` rather than naming `up` and `down`, because
 * a value added to an enum cannot be used in the transaction that adds it,
 * and the migrator runs every pending migration in one.
 */
export const djVotes = pgTable(
  "dj_votes",
  {
    itemId: integer("item_id")
      .notNull()
      .references(() => djQueueItems.id, { onDelete: "cascade" }),
    householdId: integer("household_id").references(() => households.id, {
      onDelete: "cascade",
    }),
    /** SHA-256 of the phone's cookie, as on `dj_queue_items`. */
    phoneKey: text("phone_key"),
    kind: djVoteKindEnum("kind").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("dj_votes_household").on(t.itemId, t.householdId, t.kind),
    unique("dj_votes_phone").on(t.itemId, t.phoneKey, t.kind),
    uniqueIndex("dj_votes_household_direction")
      .on(t.itemId, t.householdId)
      .where(sql`${t.kind} <> 'skip'`),
    uniqueIndex("dj_votes_phone_direction")
      .on(t.itemId, t.phoneKey)
      .where(sql`${t.kind} <> 'skip'`),
    check(
      "dj_votes_one_asker",
      sql`(${t.householdId} is null) <> (${t.phoneKey} is null)`,
    ),
  ],
);

/**
 * A passkey that opens the planner.
 *
 * There is one account here, not two. The planner has no per-person data
 * to own - every page is written for both of you - so a passkey records
 * *a device*, not a user, and both of you register your own. That is why
 * there is no user table for these to hang off: the WebAuthn user handle
 * is a constant (see `src/lib/auth/webauthn.ts`).
 *
 * `public_key` and `credential_id` are base64url, exactly as the browser
 * and `@simplewebauthn/server` exchange them, so nothing has to be
 * re-encoded on the way in or out.
 */
export const adminCredentials = pgTable("admin_credentials", {
  id: serial("id").primaryKey(),
  /** The authenticator's own id for this credential. Not a secret. */
  credentialId: text("credential_id").notNull().unique(),
  publicKey: text("public_key").notNull(),
  /**
   * The authenticator's use count, for spotting a cloned credential.
   * Many passkeys report 0 forever, which is not an error - the check
   * only bites once a device has reported a non-zero count.
   */
  counter: integer("counter").notNull().default(0),
  /** Comma-joined hints ("internal,hybrid") the browser gives back. */
  transports: text("transports"),
  /** What you called it: "Malin's iPhone". The only human handle on it. */
  label: text("label").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
});

/**
 * A signed-in browser.
 *
 * Only the SHA-256 of the cookie's token is stored. The database goes to
 * off-site backups alongside the photo bucket, and a table of live
 * session tokens is not a thing to have sitting in a `pg_dump`.
 *
 * `credential_id` cascades, which is the point of storing it: removing a
 * passkey on the access page signs out the browsers that used it, so
 * revoking a lost phone is one action rather than two. A session opened
 * with the app password has no credential and survives on its own.
 */
export const adminSessions = pgTable("admin_sessions", {
  id: serial("id").primaryKey(),
  tokenHash: text("token_hash").notNull().unique(),
  credentialId: integer("credential_id").references(
    () => adminCredentials.id,
    { onDelete: "cascade" },
  ),
  /** Recorded so the access page can say what each session is. */
  userAgent: text("user_agent"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  /** Absolute, never extended. See `src/lib/auth/session.ts`. */
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

/**
 * One in-flight WebAuthn challenge.
 *
 * The challenge has to be *the server's* choice, single-use, and still
 * available when the browser comes back with a signature - which is a
 * row, not a cookie. A cookie the client can set is a challenge the
 * client can choose, and a chosen challenge lets a captured assertion be
 * replayed. Verifying deletes the row, so it works exactly once.
 */
export const adminChallenges = pgTable("admin_challenges", {
  challenge: text("challenge").primaryKey(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

/**
 * Claude, connected to the planner over MCP (M12, `src/lib/mcp/`).
 *
 * Three tables, and only ever hashes of the secrets, for the reason
 * `admin_sessions` gives: backups leave the machine.
 *
 * An authorization code is the ticket the consent page hands Claude to
 * swap for tokens. It lives a minute and is deleted by being used.
 */
export const mcpCodes = pgTable("mcp_codes", {
  codeHash: text("code_hash").primaryKey(),
  clientId: text("client_id").notNull(),
  redirectUri: text("redirect_uri").notNull(),
  /** PKCE, S256: only whoever started the flow can finish it. */
  codeChallenge: text("code_challenge").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

/** One approval on the consent page. Deleting it disconnects Claude. */
export const mcpConnections = pgTable("mcp_connections", {
  id: serial("id").primaryKey(),
  clientId: text("client_id").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
});

export const mcpTokenKindEnum = pgEnum("mcp_token_kind", ["access", "refresh"]);

export const mcpTokens = pgTable("mcp_tokens", {
  tokenHash: text("token_hash").primaryKey(),
  connectionId: integer("connection_id")
    .notNull()
    .references(() => mcpConnections.id, { onDelete: "cascade" }),
  kind: mcpTokenKindEnum("kind").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  /**
   * When a refresh token was first swapped for a new pair. Kept rather
   * than deleted so that a later replay is recognised as one.
   */
  usedAt: timestamp("used_at", { withTimezone: true }),
});

export const householdsRelations = relations(households, ({ many }) => ({
  guests: many(guests),
  photos: many(photos),
  songRequests: many(songRequests),
}));

export const songRequestsRelations = relations(songRequests, ({ one }) => ({
  household: one(households, {
    fields: [songRequests.householdId],
    references: [households.id],
  }),
}));

export const photosRelations = relations(photos, ({ one }) => ({
  household: one(households, {
    fields: [photos.householdId],
    references: [households.id],
  }),
}));

export const runSheetItemsRelations = relations(runSheetItems, ({ many }) => ({
  recipients: many(runSheetItemRecipients),
}));

export const runSheetRecipientsRelations = relations(
  runSheetRecipients,
  ({ many }) => ({
    items: many(runSheetItemRecipients),
  }),
);

export const runSheetItemRecipientsRelations = relations(
  runSheetItemRecipients,
  ({ one }) => ({
    item: one(runSheetItems, {
      fields: [runSheetItemRecipients.itemId],
      references: [runSheetItems.id],
    }),
    recipient: one(runSheetRecipients, {
      fields: [runSheetItemRecipients.recipientId],
      references: [runSheetRecipients.id],
    }),
  }),
);

export const guestsRelations = relations(guests, ({ one }) => ({
  household: one(households, {
    fields: [guests.householdId],
    references: [households.id],
  }),
  table: one(tables, { fields: [guests.tableId], references: [tables.id] }),
}));

export const tablesRelations = relations(tables, ({ many }) => ({
  guests: many(guests),
}));

export const budgetItemsRelations = relations(budgetItems, ({ many }) => ({
  options: many(itemOptions),
  payments: many(payments),
}));

export const itemOptionsRelations = relations(itemOptions, ({ one }) => ({
  budgetItem: one(budgetItems, {
    fields: [itemOptions.budgetItemId],
    references: [budgetItems.id],
  }),
}));

export const scenariosRelations = relations(scenarios, ({ many }) => ({
  choices: many(scenarioChoices),
}));

export const scenarioChoicesRelations = relations(scenarioChoices, ({ one }) => ({
  scenario: one(scenarios, {
    fields: [scenarioChoices.scenarioId],
    references: [scenarios.id],
  }),
  budgetItem: one(budgetItems, {
    fields: [scenarioChoices.budgetItemId],
    references: [budgetItems.id],
  }),
  option: one(itemOptions, {
    fields: [scenarioChoices.itemOptionId],
    references: [itemOptions.id],
  }),
}));

export const paymentsRelations = relations(payments, ({ one }) => ({
  budgetItem: one(budgetItems, {
    fields: [payments.budgetItemId],
    references: [budgetItems.id],
  }),
}));
