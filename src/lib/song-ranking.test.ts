import { describe, expect, it } from "vitest";
import { rankingWords, rankSongs, splitTitle, type Candidate } from "./song-ranking";

/** A catalogue hit; popularity is the catalogue's rank over a million. */
const song = (title: string, artist: string, rank: number, album: string | null = null): Candidate => ({
  title,
  artist,
  album,
  popularity: rank / 1_000_000,
});

const order = (query: string, pool: Candidate[], limit?: number) =>
  rankSongs(query, pool, limit).map((c) => `${c.title} / ${c.artist}`);

describe("rankingWords", () => {
  it("drops case, diacritics and punctuation, and joins across an apostrophe", () => {
    expect(rankingWords("Can’t Help Falling in Love")).toEqual(["cant", "help", "falling", "in", "love"]);
    expect(rankingWords("Beyoncé & JAŸ-Z")).toEqual(["beyonce", "and", "jay", "z"]);
    expect(rankingWords("  ")).toEqual([]);
  });
});

describe("splitTitle", () => {
  it("takes every bracket, a feat. credit and a version suffix off the name", () => {
    expect(splitTitle("I Wanna Dance with Somebody (Who Loves Me)").main).toBe("I Wanna Dance with Somebody");
    expect(splitTitle("Shallow [Radio Edit] (Live)").main).toBe("Shallow");
    expect(splitTitle("Uptown Funk feat. Bruno Mars").main).toBe("Uptown Funk");
    expect(splitTitle("Hallelujah - Remastered 2011").main).toBe("Hallelujah");
    expect(splitTitle("Can't Help Falling in Love - Single").main).toBe("Can't Help Falling in Love");
  });

  it("keeps a dash that is part of the name, and a title that is only brackets", () => {
    expect(splitTitle("ABBA - Dancing Queen").main).toBe("ABBA - Dancing Queen");
    expect(splitTitle("(I've Had) The Time of My Life").main).toBe("The Time of My Life");
    expect(splitTitle("(Untitled)").main).toBe("(Untitled)");
  });

  it("hands back what it took off, for spotting versions", () => {
    expect(splitTitle("Dancing Queen (Piano Karaoke Version)").extras).toContain("Piano Karaoke Version");
  });
});

describe("rankSongs", () => {
  it("puts the most played song of that name ahead of the catalogue's order", () => {
    // Deezer's own order for "dancing queen", near enough.
    const pool = [
      song("Dancing Queen (From 'Mamma Mia!' Original Motion Picture Soundtrack)", "Meryl Streep", 649986),
      song("Dancing Queen", "Bikini Bandits", 576208),
      song("Dancing Queen", "Hannah Grace", 609586),
      song("Dancing Queen", "ABBA", 497951, "Arrival"),
      song("Dancing Queen", "ABBA", 908295, "ABBA Gold"),
    ];
    expect(order("dancing queen", pool)[0]).toBe("Dancing Queen / ABBA");
  });

  it("collapses one recording's releases into the best of them", () => {
    const pool = [
      song("Dancing Queen", "ABBA", 497951, "Arrival"),
      song("Dancing Queen (Live)", "ABBA", 418068, "Live At Wembley Arena"),
      song("Dancing Queen", "ABBA", 908295, "ABBA Gold"),
      song("Dancing Queen", "Cher", 344184),
    ];
    const out = rankSongs("dancing queen", pool);
    expect(out.map((c) => [c.artist, c.album])).toEqual([
      ["ABBA", "ABBA Gold"],
      ["Cher", null],
    ]);
  });

  it("collapses the same title spelled with and without an apostrophe", () => {
    const pool = [
      song("Can't Help Falling In Love", "Elvis Presley", 796010),
      song("Cant Help Falling In Love", "Elvis Presley", 495294),
    ];
    expect(rankSongs("cant help", pool)).toHaveLength(1);
  });

  it("sinks a song that does not have the words typed, however popular", () => {
    // Matched on its lyrics, presumably.
    const pool = [
      song("Bad Liar", "Imagine Dragons", 934282),
      song("Perfect Strangers", "Jonas Blue", 760051),
      song("Perfect", "Ed Sheeran", 930170),
    ];
    expect(order("perfect", pool)).toEqual([
      "Perfect / Ed Sheeran",
      "Perfect Strangers / Jonas Blue",
      "Bad Liar / Imagine Dragons",
    ]);
  });

  it("prefers the whole title typed, unless the half-typed one is far more played", () => {
    const exactObscure = song("Perfect", "Someone", 100000);
    const partialFamous = song("Perfect Man", "Teddy Swims", 803854);
    const partialObscure = song("Perfect Girl", "Nobody", 100000);
    expect(order("perfect", [partialObscure, exactObscure])[0]).toBe("Perfect / Someone");
    expect(order("perfect", [exactObscure, partialFamous])[0]).toBe("Perfect Man / Teddy Swims");
  });

  it("does not hold a parenthetical against the song", () => {
    const pool = [
      song("I Wanna Dance With Somebody", "Hi_Tack", 416838),
      song("I Wanna Dance with Somebody (Who Loves Me)", "Whitney Houston", 841880),
    ];
    expect(order("i wanna dance with somebody", pool)[0]).toBe(
      "I Wanna Dance with Somebody (Who Loves Me) / Whitney Houston",
    );
  });

  it("matches a half-typed last word, as the picker searches while you type", () => {
    const pool = [song("Dancing Days", "Led Zeppelin", 500000), song("Dancing Queen", "ABBA", 400000)];
    expect(order("dancing que", pool)[0]).toBe("Dancing Queen / ABBA");
  });

  it("treats naming the artist as naming the song", () => {
    const pool = [song("BEYONCÉ", "Timar", 893000), song("Halo", "Beyoncé", 944434)];
    expect(order("beyonce", pool)[0]).toBe("Halo / Beyoncé");
  });

  it("uses the artist typed alongside the title", () => {
    const pool = [
      song("Hallelujah", "Jeff Buckley", 830899),
      song("Hallelujah", "Pentatonix", 980148),
      song("Hallelujah", "Leonard Cohen", 719008),
    ];
    expect(order("hallelujah leonard cohen", pool)[0]).toBe("Hallelujah / Leonard Cohen");
  });

  it("puts karaoke, cover-mill and novelty tracks behind the song", () => {
    const pool = [
      song("Thinking out Loud (Violin Version)", "Marya Violinista", 600000),
      song("Thinking out Loud", "Boyce Avenue", 600000, "Cover Sessions, Vol. 3"),
      song("Thinking out Loud", "Ed Sheeran Karaoke Tribute", 600000),
      song("Thinking out Loud (sped up)", "Sped Up Hits", 600000),
      song("Thinking out Loud", "Jasmine Thompson", 305401),
    ];
    expect(order("thinking out loud", pool)[0]).toBe("Thinking out Loud / Jasmine Thompson");
  });

  it("puts a live or remixed version behind a studio one", () => {
    const pool = [
      song("Mr. Brightside (Jacques Lu Cont's Thin White Duke Mix)", "The Killers", 600000),
      song("Mr. Brightside (Live)", "Someone Else", 600000),
      song("Mr. Brightside", "Part Time Killer", 400000),
    ];
    expect(order("mr brightside", pool)[0]).toBe("Mr. Brightside / Part Time Killer");
  });

  it("does not count a remaster or a soundtrack credit as another version", () => {
    const pool = [
      song("Perfect (2015 Remaster)", "Alanis Morissette", 444210),
      song("Perfect", "Someone", 400000),
    ];
    expect(order("perfect", pool)[0]).toBe("Perfect (2015 Remaster) / Alanis Morissette");
  });

  it("offers the version asked for when it is asked for", () => {
    const pool = [
      song("September", "Earth, Wind & Fire", 903969),
      song("September (Live)", "Earth, Wind & Fire", 102215, "Live in Tokyo"),
      song("September (Karaoke Version)", "Karaoke Hits", 90000),
    ];
    expect(rankSongs("september live", pool)[0].album).toBe("Live in Tokyo");
    expect(order("september karaoke", pool)[0]).toBe("September (Karaoke Version) / Karaoke Hits");
  });

  it("caps after collapsing, so reissues do not crowd out other songs", () => {
    const pool = [
      ...Array.from({ length: 5 }, (_, i) => song("Shallow", "Lady Gaga", 968000 - i)),
      song("Shallow", "Pentatonix", 500000),
      song("Shallow", "2CELLOS", 486000),
    ];
    expect(order("shallow", pool, 2)).toEqual(["Shallow / Lady Gaga", "Shallow / Pentatonix"]);
  });

  it("keeps the catalogue's order between equals, and copes with nothing", () => {
    const pool = [song("A", "X", 100000), song("A", "Y", 100000)];
    expect(order("a", pool)).toEqual(["A / X", "A / Y"]);
    expect(rankSongs("anything", [])).toEqual([]);
    expect(order("", [song("B", "X", 1), song("A", "Y", 2)])).toEqual(["A / Y", "B / X"]);
  });

  it("returns the caller's own objects, extra fields and all", () => {
    const hit = { ...song("Halo", "Beyoncé", 944434), externalId: "1" };
    expect(rankSongs("halo", [hit])[0]).toBe(hit);
  });
});
