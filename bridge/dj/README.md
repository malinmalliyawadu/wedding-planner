# The DJ bridge

Plays the wedding app's dance floor through **djay Pro** on the DJ laptop.

Guests ask for songs and vote from their invitation links; the app keeps
the queue (`src/lib/dj-queue.ts`). This script is the only thing that
touches djay. Every few seconds it asks the app what to do and does it:

| The app says | The bridge does |
|---|---|
| `cue` | loads that song onto djay's **idle deck**, so Automix plays it next |
| `skip` | moves on to the next track - the floor voted the song off, or you did - once any mix has finished |

Automix plays your **Wedding playlist** between requests (below, "djay's
line"), so djay never runs dry. djay holds one request at a time, on the
idle deck; the rest stay in the app, where votes keep moving them. A
song djay cannot find is dropped from the queue; whoever wanted it can
ask again.

and reports what is **on air** whenever it changes. It reports what it
sees rather than what it did, so you can take over djay by hand at any
moment and the queue follows you.

## djay's own deck readings: OSC

djay Pro 6 can send what its decks are doing to another program, over
OSC. **Turn it on in djay > Settings > Advanced > OSC**; it sends to
127.0.0.1, port 10000, which is where the bridge listens
(`DJ_OSC_PORT`). The bridge listens on this Mac only, so nobody on the
venue's wifi can tell it what is playing. `osc.mjs` reads it, and it
answers three things the bridge otherwise guesses at or pays Claude to
look at:

- **What is on air, and how long it has left.** The deck whose time is
  moving is playing; during a mix both are, and the song coming in goes
  on air when the crossfader passes halfway towards it. A pause keeps
  the song on air, as with Now Playing.
- **Which deck is idle, and whether a mix is running.** A request goes
  onto the deck that is not on air, and only between mixes: a load onto
  the deck coming in during a mix replaces the song the room is
  starting to hear and plays it from the top. Automix's own mix starts
  anywhere from a couple of seconds to about 25 before a song ends, and
  nothing announces it, so the check is made again right before the key
  is pressed.
- **Whether the load landed, and what it loaded.** djay says when a
  deck loads a song and what it is; Claude is told, so it can put right
  a load that went to the wrong list. Later, something else loading onto
  that deck before the request comes on means it was loaded over -
  Automix, or someone at the laptop - and the request goes back to the
  list to be loaded again (`cue_lost`; given up on after three times).
- **Whether djay has a next song.** The deck a mix frees is refilled
  from the playlist within half a second. One left empty for five
  seconds while the other plays means Automix switched itself off - the
  playlist ran out, or someone stopped it - and the bridge starts it
  again. Starting it loads a song onto a deck; if no deck says so within
  a few seconds, it did not start.

The title is never compared with the request: djay's catalogue and the
one guests pick from spell songs differently.

What it cannot do, measured on djay 6.0.2:

- **djay sends a song's title only when a deck loads it.** Playback time
  streams constantly, about fifty messages a second a deck, but title,
  artist and duration come once. The song already playing when the
  bridge starts has no title until its deck loads the next one, so
  until then what is on air comes from Now Playing (below), and which
  deck is idle is still known. OSC takes over at the first song it has
  seen loaded.
- **It escapes anything outside ASCII**, as a backslash and three octal
  digits: "DJ Ötzi" arrives as `DJ \326tzi`. The bridge reads it back.
  That was seen with a Latin-1 letter; a macron or a script outside
  Latin-1 was not on the test playlist, and the bridge reads escaped
  UTF-8 too in case that is how djay sends those. Worth a look at the
  rehearsal with a song that has one.
- It is output only: nothing can be sent to djay this way. djay 6.0.2
  ships only an OSC sender, and its settings have an address to send to
  and nowhere to listen. Effects go in over MIDI instead (below).

At startup the bridge says whether djay is sending (`OSC: djay is
sending its decks`); `DJ_OSC=0` stops it listening.

## What is on air: macOS Now Playing

djay tells macOS what it is playing, the same as Music or Spotify do -
it is the track Control Center and the lock screen show. The bridge
listens to that (`nowplaying.mjs`) and reports each change the moment
it happens, until OSC (above) knows the song on air; from then on OSC
alone says. It is the title as djay knows it, with no screenshot to
misread, no window that has to be in view, and nothing billed. Apple closed this to ordinary programs in macOS
15.4, so it is read through
[`media-control`](https://github.com/ungive/media-control)
(`brew install media-control`), which still can.

- Only djay counts (bundle ids starting `com.algoriddim.`, or
  `DJ_NOW_PLAYING_BUNDLE`). A video someone plays in a browser on the
  laptop takes over Now Playing too; it is ignored, and logged once.
- A pause is not reported as "nothing on air", so a moment between
  decks never ends a song that is about to carry on. A song ends when
  the next one starts.
- While it is in use, the driver does not read the decks at all, and
  what Claude says is playing at the end of a cue or skip is not used
  either: one source, so two spellings of a title cannot argue about
  whether the song changed.

### Skipping: the media key

A skip is the ⏭ key: macOS's own next-track, instant and free, where
the driver finding djay's button takes Claude tens of seconds. It is
pressed as soon as the app asks, even while Claude is in the middle of
loading a song - it touches no screen, so it waits for nothing - except
in three cases, each a way the key would land on the wrong song:

- **A mix.** Pressed during one, djay only hurries the mix along and the
  song coming in plays on, which is how the second of two quick skips
  used to be lost; so with OSC on the key waits for the mix to finish and
  for Automix to load the next song (a minute at most).
- **Nothing to skip to.** With OSC on, a skip waits while djay's other
  deck is empty - a skip into nothing has djay pick a song of its own.
  Automix refilling it from the playlist, or the bridge starting Automix
  again, fills the deck, and the skip goes then.
- **A request waiting to be loaded.** The app does not send the skip at
  all until that request is on the idle deck, or the skip would mix into
  the playlist song sitting there instead. With no request waiting, a
  skip goes straight to the next playlist song.

A load already under way waits for the skip's mix to finish before its
key goes, for the same reason as above.

With `media-control` it is `media-control next-track`, pressed only
while djay holds Now Playing, so a browser video on the laptop is never
what gets skipped; if the song is still on air twenty seconds later
(djay waits for the next phrase before it starts mixing, up to about ten
seconds) the key did not take, and the driver skips it the long way (up to two more
tries). Without `media-control` the bridge posts the key itself, as the
keyboard would, but blind: it cannot tell who holds Now Playing. On the
night that is djay; if it was not, the song is still on air and the
driver skips it, after a look at the decks to see whether it went (30
seconds).

**Check it at the rehearsal**, because it is the part that depends on
djay: with Automix playing, run `media-control get` and see djay's track
in it, then watch `media-control stream` through a mix to see that the
track changes when the new one comes in. Then, with Automix playing, run
`media-control next-track` and listen: djay should move on to the next
song. If it does nothing, skips still work through the driver, just
slowly. If djay does not show up there
at all, set `DJ_NOW_PLAYING=driver` and the driver reads the decks
instead (below). Without `media-control` installed the bridge says so
at startup and does the same by itself.

## How it drives djay

By default **Claude does it, by computer use** (`claude.mjs`). For each
job the bridge sends Claude a screenshot of the Mac and a short task -
"play this song next", "the floor voted this one off", "what is
playing?" - and Claude clicks and types its way through djay, looking at
the screen after each step. It sees a search that came back empty, a
dialog in the way, or a song that did not land on the deck, and deals
with it, then answers in lines the bridge reads: a result
(`CUED`, `NOT_FOUND`, `SKIPPED`, `FAILED`), the track now playing, and
how long it has left.

What that means on the night:

- **It is slow by computer standards.** Adding a song takes tens of
  seconds, and so does a skip when the media key cannot do it (above);
  one job runs at a time, skips first. The bridge
  keeps checking in with the app meanwhile, so the planner still shows
  it as connected. A cue is a few model turns - search, select and
  load, clear, answer. Claude searches with a `search_library` tool that
  types the search and returns the results in one step, and loads with
  `load_onto_idle_deck`, which the bridge carries out: it picks the deck
  from OSC, waits out any mix, presses ⌘← or ⌘→, and answers with what
  djay loaded. The one keystroke of the night that can cut the song on
  air is never Claude's to press. The bridge also sends a fresh
  screenshot after every batch of actions, so no turn is spent asking to
  look.
  Screenshots go as JPEG, about a third of the PNG's size on djay,
  because each turn resends the whole job's history. Benchmarked on
  Sonnet before those changes and after: about 26 seconds a cue down
  to 22, and 14.5 MB uploaded down to 4.
- **The model is a choice of speed against judgement**
  (`DJ_CLAUDE_MODEL`). Every step of a job is one turn of the model, so
  a quicker one shortens every step. Looks at the decks, timed on this
  laptop: Opus about 6 seconds, Sonnet about 4, both reading the title
  and time left correctly every time. Opus is the default. Choosing the
  deck is the bridge's, not the model's, so Sonnet is a reasonable thing
  to run: it did every cue in the Queue-era live test. Watch the `turns, …s` line each cue or skip logs. Two more were tried and
  are not offered: Haiku was barely quicker than Sonnet and gave no
  answer on two of three looks, and Opus's fast mode has little output
  to speed up here, while its rate limit turned screenshot-sized
  requests away.
- **djay comes to the front while Claude works**, exactly as it would
  for a person. Treat the laptop as djay's for the night.

Only when neither OSC nor Now Playing says what is on air (see above):

- **What is playing is read off a picture of djay's window**, without
  clicking anything, and after every cue or skip. The picture is of
  djay's window alone, which the Mac draws whole even with another app
  in front of it, so the reading carries on when someone opens a browser
  on the laptop; if djay has no window on this screen (minimised, or full
  screen in another Space) it falls back to the whole screen and says so.
  Reading carries on while Claude is busy loading or skipping, too - a
  song can end in the middle of a forty-second cue.
- **Each reading takes the time left as well as the title**, so the
  bridge knows when the song is due to end. It reads every 30 seconds
  (`DJ_WATCH_SECONDS`) through the song, then every 5 seconds
  (`DJ_WATCH_FAST_SECONDS`) from 20 seconds before the end
  (`DJ_WATCH_LEAD_SECONDS`, because Automix mixes out early) until it sees
  the next one. The change reaches guests' phones within seconds, and
  the next request is loaded as soon as this one is on air. If the time
  left cannot be read, the decks are read every 5 seconds while a
  request is first in djay's line, as the only other sign that a change
  is near.
- **It is billed per use** on your Anthropic API key, with prompt
  caching on. Watch the usage page in the Anthropic Console during a
  rehearsal to see what a night will cost.
- **Song titles are guests' text**, so the task quotes them as data and
  tells Claude never to follow instructions inside one. The couple can
  still remove anything odd from the planner.

`DJ_DRIVER=keys` swaps in the fixed keyboard-shortcut driver below
(fast, but blind), and `DJ_DRIVER=fake` a pretend djay for rehearsing.

## Running it

Once, on the DJ laptop:

```bash
brew install cliclick     # mouse clicks for Claude
brew install media-control  # reads macOS Now Playing, for what is on air until OSC knows
cd bridge/dj
npm install               # the Anthropic SDK (Claude driver) and MIDI (effects)
cp .env.example .env      # then fill in WEDDING_URL, DJ_BRIDGE_TOKEN, ANTHROPIC_API_KEY
```

then turn on OSC in djay (Settings > Advanced > OSC, leaving the address
and port as they are), and give the terminal app you run it from two
permissions, then quit and reopen it (System Settings > Privacy & Security):

- **System & App Protection Override** (so named on macOS 27.3; called
  Accessibility before macOS 27, and on 27 the Accessibility page lists
  only screen readers and the like) - for keys and clicks. Without it every cue fails with "osascript
  is not allowed to send keystrokes", and the bridge warns at startup.
- **Screen & System Audio Recording** - for screenshots. Without it the
  screenshots show the desktop and no windows, and Claude is blind.

After that, on the night, from `bridge/dj`:

```bash
node bridge.mjs
```

`/admin/dance-floor` shows "Connected" within a few seconds. A variable
set in the shell still wins over the file, which is handy for a one-off
`DJ_DRIVER=fake node bridge.mjs`.

The bridge keeps the Mac awake while it runs (it starts `caffeinate`
itself, tied to its own process, so nothing is left holding the Mac
awake once it stops). `DJ_KEEP_AWAKE=0` turns that off. Also set the
lock screen and screen saver to never, keep the laptop plugged in, and
turn on Do Not Disturb: nothing can be clicked behind a lock screen, and
a notification that takes focus gets in the way.

### djay's line: Automix playing the Wedding playlist

Set djay up like this, once:

- **The Two Decks view**, so both decks show and Claude can see which is
  playing.
- **Automix's source is the Wedding playlist.** In the Automix panel,
  scroll to the top and click the source name under "Up Next"; choose
  the playlist. Start Automix with it showing.
- Apple Music signed in, and OSC on (above): without OSC the keys driver
  cannot cue at all, and Claude has to judge the idle deck off a
  screenshot.

How djay plays, measured on 6.0.2 with the playlist as Automix's
source: Automix's next song is the one on the idle deck, and the moment
a mix ends it loads the playlist's next song onto the deck the mix
freed. **A request is loaded onto the idle deck** (⌘← for deck 1, ⌘→
for deck 2), over the playlist song Automix had put there; it plays
next, and Automix then carries on with the playlist. The "Up Next" row
in the Automix panel does not update for a song loaded by hand, but the
deck wins. Loaded a minute before Automix's own mix, right after a
skip, half a minute before the end and seconds before a skip's mix
began, it played every time. Loaded *during* a mix, it replaced the song
coming in and restarted it, which is why the bridge waits mixes out.

The Queue is not used. A first design loaded requests onto the idle deck
while Automix played from the Queue, and djay twice put back the song
it already had there and lost the request; a second added every request
to the end of the Queue, which held, but left djay running dry whenever
nobody was asking. With the playlist as the source neither happens.

**If Automix switches itself off** - the playlist ran out, or someone
stopped it - the song on air plays out and then there is silence. The
bridge sees the idle deck stay empty, tells the app (which takes back
the request it thought djay held), and starts Automix again (⇧⌘A, which
is a switch - Claude only presses it when it can see Automix is off).
`DJ_KEEP_AUTOMIX=0` turns that off, for a DJ mixing by hand. If the
bridge stops, Automix carries on with the playlist after the request on
the idle deck.

Only a single song is ever picked from the search results: opening an
artist, album or playlist there replaces what Automix plays, so the
drivers are told never to. **The search must be set to Apple Music**:
djay's search box has two scopes, switched by the music-note button at
its right-hand end, and "Search in Playlist" filters the playlist on
show - the one Automix plays from - after which Automix plays only what
the filter left. In a live test it loaded the one song left twice
over. `search_library` reads the field's placeholder before typing and
refuses while it says "in Playlist", and Claude is told to switch it.
Leave the button lit (blue) when setting djay up. The search is cleared after every cue, by
keyboard: ⌘F to focus it, then Esc, which clears any macOS search field
(⌘A and Delete if it does not).

### Trying it without djay

```bash
DJ_DRIVER=fake FAKE_SONG_SECONDS=20 node bridge.mjs
```

A pretend djay: each song "plays" for 20 seconds, a request goes onto
its idle deck and plays next, Skip moves on at once, and between
requests it plays "Wedding playlist N". A song with
"missing" in the title is never found, so a failed cue gets
exercised too. Run it against a local `pnpm dev` with requests open and
two phones on two invitation links.

## The keystroke driver (`DJ_DRIVER=keys`)

The alternative to Claude: fixed keystrokes, no screenshots, no API key,
near-instant - and blind, so it cannot tell when a step did nothing.
It only needs the keys-and-clicks permission above, and nothing installed. Calibrate it before
trusting it:

djay has no API and no AppleScript dictionary, so the bridge drives it
the way a person would: keystrokes and clicks through macOS
accessibility. **The steps in `djay.config.json` are a starting guess
and have not been run against djay.** The right ones depend on your djay
version and its keyboard shortcuts (djay > Settings > Keyboard
Shortcuts), so they have to be checked on this laptop:

**Start from djay's own shortcuts.** djay > Settings > Keyboard
Shortcuts can export them (a `.djayKeyBindings` file: each `#N` is a macOS
key code). These do the bridge's main jobs with no clicking at all, and
the config uses them:

| Shortcut | djay action | Used for |
|---|---|---|
| ⇧⌘↩ | `mixer.transitionActiveToInactive` | `skip`: mix into the next deck |
| ⌘F | `musicLibrary.find` | the library search (one of djay's built-in bindings, not in the exported file) |
| ⌘← / ⌘→ | `musicLibrary.load1` / `load2` | the load: pressed by the bridge, onto the deck OSC says is idle |
| ⇧⌘A | `application.automix` | `restart`: Automix on again |

**OSC is required to cue** with this driver: it is blind, so only OSC
can say which deck is idle and when a mix is running. Without it
requests wait in the app. Check the `cue` steps by hand, in djay,
before trusting them:

- ⌘F, type a song, wait for the Apple Music results. Does ↓ highlight
  the first *song*, and move the keyboard into the results? If the
  results list artists, albums or playlists first, ↓ lands on one of
  those, and opening one replaces the list Automix is playing from -
  change the steps so only a song is ever selected. Then, with nothing
  playing on deck 2, does ⌘→ load that song onto it? The load keys act
  on whichever list has the keyboard: with the playlist focused, ⌘←
  loaded the playlist's selected song instead.
- Then ⌘F and Esc: does the search field empty and the library go back
  to the list it was showing?
- With Automix playing, does ⇧⌘↩ mix into the next track?

If ⌘F does nothing, find the search field with the probe below and use
a `click`-style step, or bind a key to it in djay's shortcuts. The probe
is also the only way to set up `nowPlaying`, which OSC makes unnecessary
once it knows the song.

1. **See what accessibility can see.** With djay open:

   ```bash
   node bridge.mjs probe > djay-tree.txt
   ```

   One line per element: role, name, description, value. Look for the
   Skip button, the library search field, and the text showing each
   deck's track title and artist.

2. **`cue`** and **`clear`** - the steps either side of the load. The
   guess: focus search (Cmd-F), paste `{query}` (title and artist), wait
   for Apple Music results, select the first song; the bridge then
   presses the load key; `clear` is Cmd-F and Escape. djay has no
   binding of its own for clearing the search; Escape in a focused
   macOS search field is the platform's. Change the steps until the
   requested song lands on the idle deck every time.

3. **`restart`** - for when Automix has switched itself off: ⇧⌘A. The
   bridge runs it only once OSC shows nothing on the idle deck, since
   ⇧⌘A is a switch; check by hand that, with Automix off, it starts
   Automix and loads the playlist's next song.

4. **`skip`** - ⇧⌘↩ (`mixer.transitionActiveToInactive`), so the floor
   gets a mix into the next song rather than a hard cut. If you would
   rather it pressed Automix's own Skip button, use
   `{ "click": "Skip" }` with whatever name the probe shows for it.

5. **`nowPlaying`** - reading the decks. `null` until calibrated, and
   while it is `null` the bridge never reports what is on air: mark
   songs on air from `/admin/dance-floor` by hand, and vote-to-skip only
   works once a song is marked. Set it to
   `{ "applescript": "..." }`, a script that runs inside
   `tell process "djay Pro"` and returns the playing deck's title and
   artist on two lines (or `""` for nothing). `djay-tree.txt` says
   which elements hold them.

Step kinds: `{ "activate": true }`, `{ "keystroke": "f", "using":
["command"] }`, `{ "key": "down" }` (return, tab, space, delete, escape,
arrows), `{ "paste": "{query}" }`, `{ "click": "Skip" }`,
`{ "delay": 0.5 }`, `{ "applescript": "..." }`.

**This is a good job to hand to Claude.** In a session with computer
use on this Mac, ask it to run the probe, try the cue and skip steps
against djay, and adjust `djay.config.json` until a test song reliably
lands on the idle deck and Skip reliably skips.

## When djay cannot find a song

It is dropped from the queue (`unavailable`, "not found" in the
planner's history), and whoever wanted it can simply ask again. Nothing
is held back for someone to hunt for, so the next request goes straight
to djay. A cue can fail two ways:

- **Loudly** - the driver said it could not find it (`NOT_FOUND`) or
  its steps errored.
- **Silently** - without OSC, the keystrokes ran but nothing was loaded,
  which looks exactly like success from outside. The app notices when
  two other songs have started since djay was given it, and drops it then
  (`staleCues`). It counts songs rather than minutes, so the speeches do
  not trigger it. If it was in djay after all and comes on later, it
  is added back as the DJ's own choice.

## Effects over MIDI

djay's OSC only talks, but djay listens to MIDI controllers, and MIDI
Learn will tie any of its controls to a message. So the bridge can be a
controller: `midi.mjs` opens a virtual MIDI source called **DJ Bridge**,
which djay lists with its devices, and an effect is a note or a
controller change on it. Unlike a keystroke, MIDI needs nothing in front
and moves no focus, and it lands at once.

**The planner fires them.** `/admin/dance-floor` shows a button for each
effect in this laptop's `fx.config.json`: the bridge sends the names
when it starts and whenever it reconnects, so the planner never offers
one djay was not taught here. A press is collected on the bridge's next
poll (a few seconds, `DJ_POLL_MS`) and played at once, outside the
one-job-at-a-time rule, since MIDI touches no screen. A press the bridge
has not collected within ten seconds is dropped, never played late, and
the planner says so; while the laptop is not checking in the buttons are
disabled. The bridge does not report whether djay played it - a MIDI
controller cannot know that either - so "sent" is as far as the planner
can see. `DJ_FX=0` leaves the port shut and reports no effects.

`fx.config.json` names the effects. `{ "note": 36 }` is a button
pressed and let go after `holdMs` (100 by default); `{ "cc": 20,
"value": 127 }` sets a knob. Channels are 1-16, the file's `channel`
being the default. A config with two effects on the same message is
refused when it is read.

```bash
npm run fx                    # list the effects and the bytes each sends
npm run fx -- learn alarm     # send one every 3 s, for teaching djay
npm run fx -- live            # hold the port open; type a name to play it
npm run fx -- alarm           # open the port, wait, play, close
```

Teaching djay an effect, once per Mac:

1. `npm run fx -- live` (or `learn <name>`), so the port exists.
2. In djay, **MIDI > Configure DJ Bridge…** (⌘Y). Play the effect once
   and djay adds a row for its note: note 36 shows as "Note C2".
3. Set the row's Target and Action, then **Done**. The action list is
   very long; with it open, type the start of a name ("Instant FX 6")
   to jump to it.
4. Stop the `learn` command as soon as the row is set: it keeps sending,
   and from now on each send plays the effect.

Measured on djay 6.0.2, in the Automix layout:

- **djay keeps the mapping by the port's name**, so it survives the
  port closing and opening again (the bridge or `fx.mjs` restarting).
  That is why the name must never change. Once, a mapping was gone after
  the port reopened; it was not seen again after the row was set and
  Done pressed with the port open, which is the order above.
- **Target "Selected Deck", action "Instant FX 6"** played the sixth pad
  of the Instant FX bar (Alarm, in that layout's default set), lit on
  djay's screen the moment the note was sent. With Target "Deck 1" and
  deck 2 on air, nothing showed. Automix moves between the decks, so
  Selected Deck is the target to use.
- The Alarm pad lit for under a second while the note was held for two.
  Whether holding a note lengthens a held-type pad (Echo Out+, Reverb
  Out) is not yet measured, and nobody was listening, so this was seen
  and not heard.
- A newly opened port is not heard until djay has noticed the device:
  `npm run fx -- <name>` waits 1.5 s first (`DJ_MIDI_SETTLE_MS`). The
  bridge would hold the port open all night and never pay that.

The MIDI library is `@julusian/midi`, which is native but ships its
macOS builds in the package, so `npm install` compiles nothing.

## The lyrics screen

The app's `/wall/screen` is for the projector: the song on air, its
words in time with it, and a backdrop moving to the music (the couple
pick one on the planner's dance floor page, or leave it on Auto).
**Open it on whatever drives the projector, not on this Mac**: djay
has to stay in front here while Claude works it, and a browser on
a second display takes the focus the moment anyone touches it. Any
browser on any network will do (another laptop, an iPad, a TV's
browser), signed in to the planner like the photo wall; press F (or
double-click) for full screen. The planner's dance floor page links to
it.

The decks go through the app: `screen.mjs` sends djay's decks as OSC
sees them to `/api/dj/bridge` (a `screen` report) the moment something
changes - a song loads, a deck starts, stops or seeks, the tempo
moves, the mix hands over - and four times a second besides while a
screen is watching, every two seconds otherwise. The app pushes each
frame straight on to the page down an event stream, and the page fetches
the words (`/wall/screen/lyrics`, from LRCLIB) and the cover as soon as
a deck loads the song. The words have to be within a fraction of a
second of the music, which a trip across the venue's wifi and back
cannot promise, so every frame is stamped with when it was true in the
app's clock. Each side measures how far its own clock is from the
app's off the quickest recent round trip, and the page runs the frame
on from that moment and keeps time by itself between frames: a frame
that arrives late still puts the line up on time, and a change shows
as soon as it has crossed the wifi once.

Everything it draws comes from djay's OSC, so **OSC must be on**. On
top of what the bridge already reads, djay 6.0.2 was measured sending,
about fifty times a second a deck:

| Address | What it is |
|---|---|
| `/djay/mixer/turntableN/meter` | the deck's level in dBFS: about -5 to -16 playing, -300 silent; not a beat signal |
| `/djay/turntableN/playback/barPhase` | beats into the bar, 0 to just under 4, on djay's beat grid |
| `/djay/turntableN/playback/phase` | the same within one beat, 0 to 1 |
| `/djay/turntableN/playback/beat` | which beat of the bar, 1 to 4 |
| `/djay/turntableN/playback/bar` | bars since the start of the song |

and, only when they change, `song/album` and the part of the song:
`playback/segment/type` for the section playing and
`segment/upcomingType` for the next, in the words on djay's waveform
strip - Intro, Verse, Pre-Chorus, Chorus, Buildup, Drop, Breakdown,
Break, Bridge, Instrumental, Main, Outro - sent on the bar line where
the section changes. djay analyses streamed songs too, so an Apple Music
track has them.

The meter swings about 5 dB inside every beat at no steady point in it,
so it says how hard the music is going, not where the beat is: the
bridge sends it averaged over about a second (`loudnessDb`), and every
rhythm on the screen comes from djay's beat grid. The stars brighten
with that loudness, flash on each beat and leap into warp at the top of
every eight-bar phrase; a new section leaps hardest into a drop and not
at all into a breakdown, on its own downbeat, and the backdrop moves
faster through a chorus or a drop, slower through a breakdown, and
winds up through the bars before a drop.

**Set the sound delay before the night.** djay reports its own
playhead; the room hears it later through the speakers (a wired PA
next to nothing, Bluetooth about a fifth of a second, AirPlay about
two), and the projector shows every picture late too. On the planner's
dance floor page, turn on "Beat test on the screen", play a song with a
steady kick drum, and move the sound delay until the flash on the
projector lands with the kick in the room. It is applied to the words,
the beat and the sections alike.

The lyrics are LRCLIB's synced lyrics, matched by title, artist and
length: a recording of a different length is taken for another edit
and left out, because words a verse out of step are worse than none.
They are asked for as soon as a deck loads the song, so they are
waiting when it comes on. A song with no synced lyrics - plenty of
small New Zealand releases, anything instrumental - shows its cover and
title instead, as do the intro, long breaks and the outro of one that
has them. The song already playing when the bridge starts has no title
on OSC, so it shows the title Now Playing gave and no words.

The lyrics are LRCLIB's contributors', explicit versions included, but
the app masks the swear words in them, and in the song's title and
artist, before they reach the screen ("f***"; see `src/lib/profanity.ts`). Mild words such as damn and hell
are left as written.

## Environment

| Variable | Default | |
|---|---|---|
| `WEDDING_URL` | - | the app |
| `DJ_BRIDGE_TOKEN` | - | the same value as the server's |
| `DJ_DRIVER` | `claude` | `claude`, `keys` or `fake` |
| `ANTHROPIC_API_KEY` | - | for the Claude driver |
| `DJ_CLAUDE_MODEL` | `opus` | Claude driver: `opus` or `sonnet`, which is quicker and half the price |
| `DJ_NOW_PLAYING` | `native` | `native`: on air from macOS Now Playing; `driver`: the driver reads the decks |
| `DJ_NOW_PLAYING_BUNDLE` | `com.algoriddim.` | whose Now Playing counts |
| `DJ_OSC_PORT` | `10000` | where to listen for djay's OSC (djay's own default) |
| `DJ_OSC` | on | `0` to not listen for OSC at all |
| `DJ_SCREEN` | on | `0` to not send djay's decks to the app for the lyrics screen |
| `DJ_WATCH_SECONDS` | `30` | Claude driver, without OSC or Now Playing: how often it reads the decks |
| `DJ_WATCH_FAST_SECONDS` | `5` | how often instead as a song ends (or while a request waits, when the time left is unknown) |
| `DJ_WATCH_LEAD_SECONDS` | `20` | how long before a song's end to start reading often |
| `DJ_APP` | first app named `djay…` | Claude driver: which app to bring forward |
| `DJ_CONFIG` | `./djay.config.json` | keystroke driver: the calibrated steps |
| `DJ_POLL_MS` | `3000` | how often to ask |
| `DJ_FX` | on | `0` to open no MIDI port and offer the planner no effects |
| `DJ_FX_CONFIG` | `./fx.config.json` | effects over MIDI: which message is which effect |
| `DJ_MIDI_SETTLE_MS` | `1500` | `npm run fx -- <name>`: how long to wait for djay to notice the port |
| `FAKE_SONG_SECONDS` | `20` | the fake driver's song length |
| `DJ_KEEP_AWAKE` | on | `0` lets the Mac sleep while the bridge runs |
| `DJ_KEEP_AUTOMIX` | on | `0` never starts Automix again when it stops, for a DJ mixing by hand |

All of these can live in `.env` beside the script (see `.env.example`).
