import { describe, expect, it } from "vitest";
import { lineIndexAt, parseLrc, parseLyricsRecords, pickLyrics, type LyricsRecord } from "./lyrics";

describe("parseLrc", () => {
  it("reads each line's time, to the hundredth or thousandth", () => {
    expect(parseLrc("[00:17.48]Ooh, you can dance\n[01:02.5]Having the time\n[01:03.125]Of your life")).toEqual([
      { atMs: 17_480, text: "Ooh, you can dance" },
      { atMs: 62_500, text: "Having the time" },
      { atMs: 63_125, text: "Of your life" },
    ]);
  });

  it("puts a line sung more than once at each of its times, in order", () => {
    expect(parseLrc("[00:10.00][00:30.00]Chorus\n[00:20.00]Verse").map((l) => [l.atMs, l.text])).toEqual([
      [10_000, "Chorus"],
      [20_000, "Verse"],
      [30_000, "Chorus"],
    ]);
  });

  it("drops metadata and untimed lines, and the word timings of enhanced LRC", () => {
    expect(parseLrc("[ar:ABBA]\n[ti:Dancing Queen]\nnot a line\n[00:01.00]<00:01.00>You <00:01.40>can  dance")).toEqual([
      { atMs: 1000, text: "You can dance" },
    ]);
  });

  it("honours an offset, written before or after the lines it moves", () => {
    expect(parseLrc("[00:10.00]A\n[offset:+500]")[0].atMs).toBe(9500);
    expect(parseLrc("[offset:-250]\n[00:10.00]A")[0].atMs).toBe(10_250);
    expect(parseLrc("[offset:+5000]\n[00:01.00]A")[0].atMs).toBe(0);
  });

  it("keeps one gap between lines, and none before the first words", () => {
    expect(parseLrc("[00:01.00]\n[00:02.00]First\n[00:03.00]\n[00:04.00]\n[00:05.00]Second")).toEqual([
      { atMs: 2000, text: "First" },
      { atMs: 3000, text: "" },
      { atMs: 5000, text: "Second" },
    ]);
  });

  it("reads Windows line endings and an indented stamp", () => {
    expect(parseLrc("  [00:01.00]A\r\n[00:02.00]B\r\n").map((l) => l.text)).toEqual(["A", "B"]);
  });
});

describe("lineIndexAt", () => {
  const lines = parseLrc("[00:01.00]A\n[00:02.00]B\n[00:03.00]C");

  it("is the last line that has started", () => {
    expect(lineIndexAt(lines, 0)).toBe(-1);
    expect(lineIndexAt(lines, 1000)).toBe(0);
    expect(lineIndexAt(lines, 2999)).toBe(1);
    expect(lineIndexAt(lines, 3000)).toBe(2);
    expect(lineIndexAt(lines, 999_999)).toBe(2);
    expect(lineIndexAt([], 5000)).toBe(-1);
  });
});

describe("parseLyricsRecords", () => {
  it("takes one record or a list, and skips what does not fit", () => {
    const record = { trackName: "Jai Ho", artistName: "A. R. Rahman", duration: 320, syncedLyrics: null };
    expect(parseLyricsRecords(record)).toHaveLength(1);
    expect(parseLyricsRecords([record, { id: 3 }, null])).toHaveLength(1);
    expect(parseLyricsRecords(null)).toEqual([]);
  });
});

describe("pickLyrics", () => {
  const record = (overrides: Partial<LyricsRecord>): LyricsRecord => ({
    trackName: "Dancing Queen",
    artistName: "ABBA",
    duration: 230,
    instrumental: false,
    plainLyrics: "You can dance",
    syncedLyrics: "[00:17.48]You can dance",
    ...overrides,
  });
  const want = { title: "Dancing Queen", artist: "ABBA", durationS: 230.4 };

  it("takes synced lyrics for the same song", () => {
    expect(pickLyrics([record({})], want)).toEqual({ kind: "synced", lines: [{ atMs: 17_480, text: "You can dance" }] });
  });

  it("matches the catalogue's credit to djay's loosely, as a song on air is matched", () => {
    const jaiHo = record({ trackName: "Jai Ho!", artistName: "A. R. Rahman", duration: 222 });
    const djays = { title: "Jai Ho! (You Are My Destiny)", artist: "A.R. Rahman & The Pussycat Dolls", durationS: 222 };
    expect(pickLyrics([jaiHo], djays).kind).toBe("synced");
    expect(pickLyrics([jaiHo], { ...djays, artist: "The Pussycat Dolls" }).kind).toBe("missing");
  });

  it("never hands back another song's words", () => {
    expect(pickLyrics([record({ trackName: "Waterloo" })], want)).toEqual({ kind: "missing" });
  });

  it("drops another recording's timings, and prefers the closest length", () => {
    const radio = record({ duration: 199, syncedLyrics: "[00:05.00]Radio" });
    expect(pickLyrics([radio], want)).toEqual({ kind: "missing" });
    const close = record({ duration: 233, syncedLyrics: "[00:05.00]Close" });
    const closer = record({ duration: 231, syncedLyrics: "[00:05.00]Closer" });
    const picked = pickLyrics([close, closer], want);
    expect(picked.kind === "synced" && picked.lines[0].text).toBe("Closer");
  });

  it("trusts any length when one side does not know it", () => {
    expect(pickLyrics([record({ duration: null })], want).kind).toBe("synced");
    expect(pickLyrics([record({ duration: 199 })], { ...want, durationS: null }).kind).toBe("synced");
  });

  it("prefers synced lyrics to closer plain ones", () => {
    const plain = record({ duration: 230, syncedLyrics: null });
    const synced = record({ duration: 232 });
    expect(pickLyrics([plain, synced], want).kind).toBe("synced");
  });

  it("says unsynced, instrumental or missing when there is nothing to follow", () => {
    expect(pickLyrics([record({ syncedLyrics: null })], want)).toEqual({ kind: "unsynced" });
    expect(pickLyrics([record({ syncedLyrics: "[00:01.00]" })], want)).toEqual({ kind: "unsynced" });
    expect(pickLyrics([record({ syncedLyrics: null, plainLyrics: null, instrumental: true })], want)).toEqual({
      kind: "instrumental",
    });
    expect(pickLyrics([], want)).toEqual({ kind: "missing" });
  });
});
