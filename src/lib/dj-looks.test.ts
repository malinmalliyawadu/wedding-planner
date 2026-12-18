import { describe, expect, it } from "vitest";
import { REACT_BITS_PRESETS } from "@/components/react-bits/presets";
import { BACKDROP_LOOKS, LOOK_REFS, splitLook } from "./dj-backdrops";
import { LOOK_TWEAKS, isColourProp, wearLook } from "./dj-looks";

describe("wearLook", () => {
  const room = {
    colors: ["#e3d6ff"],
    glow: 0.4,
    saturation: 1,
    animationType: "rotate",
    interactive: false,
    scale: 3.6,
  };

  it("leaves the room's look as the room tuned it", () => {
    expect(wearLook("prism", "room", room)).toBe(room);
  });

  it("leaves a look the backdrop does not have as the room's", () => {
    expect(wearLook("prism", "nowhere", room)).toBe(room);
    expect(wearLook("satin", "classic", room)).toBe(room);
  });

  it("takes the preset's colours, including those it inherits from upstream's defaults", () => {
    expect(wearLook("prism", "ember", room).colors).toEqual(["#ff4d1a", "#ff8a3d", "#ffc078"]);
    // Ferrofluid's "Calm" names no colour of its own: it is drawn in upstream's.
    expect(wearLook("ferrofluid", "calm", { colors: ["#e3d6ff"] }).colors).toEqual(["#ffffff", "#ffffff", "#ffffff"]);
  });

  it("keeps the room's value for anything the preset does not change", () => {
    expect(wearLook("prism", "tumble", room).glow).toBe(0.4);
  });

  it("takes the preset's value for anything the room left at upstream's", () => {
    const look: Record<string, unknown> = wearLook("prism", "spire", room);
    expect(look.height).toBe(6);
    expect(wearLook("prism", "tumble", room).animationType).toBe("3drotate");
  });

  it("scales a magnitude both changed, so the room's dimming carries into the look", () => {
    // Room 0.4 of upstream's glow of 1; Spire's is 1.5.
    expect(wearLook("prism", "spire", room).glow).toBeCloseTo(0.6);
    // Room 3.6 is upstream's scale; Spire's 3.2 then stands.
    expect(wearLook("prism", "spire", room).scale).toBeCloseTo(3.2);
    expect(wearLook("orb", "halo", { size: 1.85 }).size).toBeCloseTo(1.85 * 1.35);
  });

  it("adds an angle both changed", () => {
    // Room turns the pillar to 8 degrees from upstream's 25; Ice turns upstream's to -15.
    expect(wearLook("light-pillar", "ice", { pillarRotation: 8 }).pillarRotation).toBe(-32);
  });

  it("keeps a count a whole number", () => {
    expect(wearLook("lightning", "storm", { bolts: 2 }).bolts).toBe(6);
    expect(wearLook("lightning", "storm", { bolts: 1 }).bolts).toBe(3);
  });

  it("never lets a preset turn back on a switch the room turned off", () => {
    expect(wearLook("threads", "classic", { enableMouseInteraction: false }).enableMouseInteraction).toBe(false);
    expect(wearLook("starfield", "classic", { mouseRepulsion: false, mouseInteraction: false })).toMatchObject({
      mouseRepulsion: false,
      mouseInteraction: false,
    });
  });

  it("applies a hand adjustment last", () => {
    for (const [ref, tweak] of Object.entries(LOOK_TWEAKS)) {
      const { backdrop, look } = splitLook(ref as keyof typeof LOOK_TWEAKS);
      expect(wearLook(backdrop, look.id, {})).toMatchObject(tweak!);
    }
  });
});

describe("the presets", () => {
  it("are all for looks the screen offers, and hand adjustments only for real looks", () => {
    for (const [backdrop, { looks }] of Object.entries(REACT_BITS_PRESETS)) {
      for (const { id } of looks) expect(LOOK_REFS).toContain(`${backdrop}:${id}`);
    }
    for (const ref of Object.keys(LOOK_TWEAKS)) expect(LOOK_REFS).toContain(ref);
  });

  it("change something about every look that is not the room's", () => {
    for (const [backdrop, looks] of Object.entries(BACKDROP_LOOKS)) {
      const preset = REACT_BITS_PRESETS[backdrop as keyof typeof REACT_BITS_PRESETS];
      if (!preset) continue;
      for (const { id } of looks.slice(1)) {
        const changes = preset.looks.find((look) => look.id === id)!.changes;
        const colours = Object.keys(preset.base).some(isColourProp);
        expect(colours || Object.keys(changes).length > 0, `${backdrop}:${id}`).toBe(true);
      }
    }
  });
});
