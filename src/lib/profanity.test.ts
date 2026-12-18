import { describe, expect, it } from "vitest";
import { cleanLyrics } from "./lyrics";
import { isProfane, maskProfanity, songAsShown } from "./profanity";

describe("maskProfanity", () => {
  it("keeps the first letter and stars the rest, case and punctuation intact", () => {
    expect(maskProfanity("Oh shit, what the fuck?")).toBe("Oh s***, what the f***?");
    expect(maskProfanity("FUCK it")).toBe("F*** it");
  });

  it("leaves a sung apostrophe where it was", () => {
    expect(maskProfanity("fuckin' around")).toBe("f*****' around");
    expect(maskProfanity("don't give a fuck")).toBe("don't give a f***");
  });

  it("finds the strong stems inside compounds and sung spellings", () => {
    for (const word of ["motherfucker", "muthafucka", "bullshit", "shitty", "bitches", "sonofabitch", "fuuuuck"]) {
      expect(isProfane(word), word).toBe(true);
    }
    expect(maskProfanity("Muthafucka")).toBe("M*********");
  });

  it("masks slurs, including their spellings in lyrics", () => {
    for (const word of ["nigga", "niggas", "niggaz", "faggot", "retarded"]) {
      expect(isProfane(word), word).toBe(true);
    }
  });

  it("sees through diacritics and curly apostrophes", () => {
    expect(isProfane("fück")).toBe(true);
    expect(maskProfanity("fuckin’")).toBe("f*****’");
  });

  it("never mangles an innocent word that contains a short one", () => {
    const innocent = [
      "class", "pass", "assassin", "assume", "cocktail", "peacock", "Hancock",
      "Pussycat", "Dickens", "Scunthorpe", "title", "document", "hoedown",
      "niggle", "shiitake", "therapist", "button", "Sussex", "spice", "cumulus",
    ];
    for (const word of innocent) expect(isProfane(word), word).toBe(false);
  });

  it("leaves the mild words alone, on purpose", () => {
    expect(maskProfanity("Damn, it's a hell of a crappy bloody night")).toBe(
      "Damn, it's a hell of a crappy bloody night",
    );
  });

  it("leaves words already starred in the source as written", () => {
    expect(maskProfanity("f**k this sh*t")).toBe("f**k this sh*t");
  });

  it("changes nothing on a clean line, an empty one or a gap", () => {
    expect(maskProfanity("Ooh, you can dance")).toBe("Ooh, you can dance");
    expect(maskProfanity("")).toBe("");
  });
});

describe("cleanLyrics", () => {
  it("masks every synced line and keeps its time", () => {
    expect(
      cleanLyrics({
        kind: "synced",
        lines: [
          { atMs: 1000, text: "Shake that ass" },
          { atMs: 2000, text: "" },
          { atMs: 3000, text: "Having the time of your life" },
        ],
      }),
    ).toEqual({
      kind: "synced",
      lines: [
        { atMs: 1000, text: "Shake that a**" },
        { atMs: 2000, text: "" },
        { atMs: 3000, text: "Having the time of your life" },
      ],
    });
  });

  it("passes the other answers through untouched", () => {
    expect(cleanLyrics({ kind: "missing" })).toEqual({ kind: "missing" });
    expect(cleanLyrics({ kind: "instrumental" })).toEqual({ kind: "instrumental" });
  });
});

describe("songAsShown", () => {
  it("masks swear words in the title and artist", () => {
    expect(songAsShown({ title: "Fuck You", artist: "CeeLo Green" })).toEqual({ title: "F*** You", artist: "CeeLo Green" });
    expect(songAsShown({ title: "Bitches Ain't Shit", artist: "Dr. Dre" })).toEqual({
      title: "B****** Ain't S***",
      artist: "Dr. Dre",
    });
  });

  it("leaves a clean song and a missing artist as they were", () => {
    expect(songAsShown({ title: "Dancing Queen", artist: null })).toEqual({ title: "Dancing Queen", artist: null });
    expect(songAsShown({ title: "Buttons", artist: "The Pussycat Dolls" })).toEqual({
      title: "Buttons",
      artist: "The Pussycat Dolls",
    });
  });
});
