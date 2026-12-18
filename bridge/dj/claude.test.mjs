import assert from "node:assert/strict";
import { test } from "node:test";
import { filtersPlaylist, parseVerdict } from "./claude.mjs";

test("a search scoped to the playlist on show is refused, the catalogue's is not", () => {
  assert.equal(filtersPlaylist("Search in Playlist"), true);
  assert.equal(filtersPlaylist("search in playlist"), true);
  assert.equal(filtersPlaylist("Search Apple Music"), false);
  // Unreadable: let through, and Claude's own look is the check.
  assert.equal(filtersPlaylist(""), false);
  assert.equal(filtersPlaylist(undefined), false);
});

test("the closing lines of a reply are read", () => {
  const verdict = parseVerdict("Done.\nRESULT: CUED\nNOW_PLAYING: Lover || Taylor Swift\nREMAINING: 3:41");
  assert.deepEqual(verdict, { result: "CUED", onAir: { title: "Lover", artist: "Taylor Swift" }, remainingMs: 221_000 });
});
