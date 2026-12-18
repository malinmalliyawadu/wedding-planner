"use client";

import { useEffect, useMemo, useState } from "react";
import { Galaxy } from "@/app/(public)/_dance-floor/galaxy";
import AcidSquares from "@/components/react-bits/AcidSquares";
import Aurora from "@/components/react-bits/Aurora";
import ColorBends from "@/components/react-bits/ColorBends";
import Ferrofluid from "@/components/react-bits/Ferrofluid";
import FloatingLines from "@/components/react-bits/FloatingLines";
import GhostFibers from "@/components/react-bits/GhostFibers";
import GradientWaves from "@/components/react-bits/GradientWaves";
import GridMotion from "@/components/react-bits/GridMotion";
import GridScan from "@/components/react-bits/GridScan";
import Heatwave from "@/components/react-bits/Heatwave";
import Hyperspeed from "@/components/react-bits/Hyperspeed";
import Iridescence from "@/components/react-bits/Iridescence";
import Lightfall from "@/components/react-bits/Lightfall";
import Lightning from "@/components/react-bits/Lightning";
import LightPillar from "@/components/react-bits/LightPillar";
import LightTunnel from "@/components/react-bits/LightTunnel";
import LiquidChrome from "@/components/react-bits/LiquidChrome";
import LiquidEther from "@/components/react-bits/LiquidEther";
import MagicRings from "@/components/react-bits/MagicRings";
import Orb from "@/components/react-bits/Orb";
import PlasmaWave from "@/components/react-bits/PlasmaWave";
import Prism from "@/components/react-bits/Prism";
import PrismaticBurst from "@/components/react-bits/PrismaticBurst";
import type { MusicDriveRef } from "@/components/react-bits/music-drive";
import RippleGrid from "@/components/react-bits/RippleGrid";
import Silk from "@/components/react-bits/Silk";
import SlicedWaves from "@/components/react-bits/SlicedWaves";
import SoftAurora from "@/components/react-bits/SoftAurora";
import SplashCursor from "@/components/react-bits/SplashCursor";
import Threads from "@/components/react-bits/Threads";
import Topography from "@/components/react-bits/Topography";
import Waves from "@/components/react-bits/Waves";
import WebThreads from "@/components/react-bits/WebThreads";
import { splitLook, type LookRef } from "@/lib/dj-backdrops";
import { wearLook } from "@/lib/dj-looks";

/**
 * The room's own lights, as on the guests' phones (`room.tsx`) - every
 * backdrop is drawn in these and nothing else, so changing one changes
 * the shapes on the wall and never the colour of the room.
 */
const MOON = "#fbf4ea";
const CHAMPAGNE = "#f3d9a4";
const ROSE = "#f2a7b4";
const LILAC = "#e3d6ff";
const NIGHT = "#17121f";
/** A photo wall's empty tile, a shade up from the night so the grid reads before its photographs load. */
const TILE = "#221a2d";

/** How long one backdrop takes to cross into the next. Slow, because the words are what is being read. */
const CROSS_MS = 1600;

/** The photographs on the photo wall, newest first, as their small copies from the planner's own route. */
export type Album = readonly number[];

const albumKey = (album: Album) => album.join(",");

/**
 * Each backdrop as the room wears it: the room's colours, and every
 * pointer and click interaction off, because nobody touches a projector
 * and the music stands in for the hand - its kick is each one's click.
 * Settings beyond colour are where the defaults put something bright
 * behind the words, or where the music lifting a brightness by up to
 * two and a half times (`driveGlow`) would burn over them on a loud beat.
 *
 * That is the room's look. Any other is one of React Bits' presets laid
 * over it by `wearLook`, which takes the preset's colours and shape but
 * keeps the room's dimming and leaves the pointer off.
 */
function Drawing({ look: ref, album, drive }: { look: LookRef; album: Album; drive: MusicDriveRef }) {
  const { backdrop, look } = splitLook(ref);
  const wear = <P extends object>(room: P) => wearLook(backdrop, look.id, room);
  switch (backdrop) {
    case "starfield":
      return (
        <Galaxy
          className="dance-stars"
          {...wear({
            starColors: [MOON, CHAMPAGNE, ROSE, LILAC],
            density: 1.15,
            glowIntensity: 0.32,
            flareIntensity: 0.55,
            starSpeed: 0.5,
            mouseInteraction: false,
            mouseRepulsion: false,
            clickWarp: false,
          })}
          drive={drive}
        />
      );
    case "rings":
      return (
        <MagicRings
          {...wear({ color: CHAMPAGNE, colorTwo: ROSE, glow: 0.45, followMouse: false, clickBurst: false })}
          drive={drive}
        />
      );
    case "tunnel":
      return (
        <LightTunnel
          {...wear({
            cableColor: LILAC,
            pulseColor: CHAMPAGNE,
            tunnelColor: NIGHT,
            mouseInteraction: false,
            clickSurge: false,
          })}
          drive={drive}
        />
      );
    case "lightfall":
      return (
        <Lightfall
          {...wear({
            colors: [CHAMPAGNE, ROSE, LILAC],
            backgroundColor: NIGHT,
            mouseInteraction: false,
            holdToWarp: false,
          })}
          drive={drive}
        />
      );
    case "ribbons":
      return (
        <FloatingLines
          {...wear({ linesGradient: [CHAMPAGNE, ROSE, LILAC], interactive: false, clickSwirl: false, brightness: 0.8 })}
          drive={drive}
        />
      );
    case "threads":
      return <Threads {...wear({ color: LILAC, accentColor: ROSE, enableMouseInteraction: false })} drive={drive} />;
    case "bars":
      return (
        <SlicedWaves
          {...wear({ color1: CHAMPAGNE, color2: ROSE, color3: LILAC, brightness: 1, mouseInteraction: false })}
          drive={drive}
        />
      );
    case "grid":
      return (
        <RippleGrid
          {...wear({ color: LILAC, autoRipple: "none", mouseInteraction: false, clickRipple: false })}
          drive={drive}
        />
      );
    case "contours":
      return <Topography {...wear({ color: CHAMPAGNE, brightness: 0.85, mouseInteraction: false })} drive={drive} />;
    case "waveform":
      return (
        <WebThreads
          {...wear({
            colors: [CHAMPAGNE, ROSE, LILAC],
            coreColor: MOON,
            backgroundColor: NIGHT,
            mouseInteraction: false,
            pulseOnClick: false,
          })}
          drive={drive}
        />
      );
    case "ferrofluid":
      return (
        <Ferrofluid
          {...wear({ colors: [LILAC, ROSE, CHAMPAGNE], brightness: 1.5, mouseInteraction: false, clickPulse: false })}
          drive={drive}
        />
      );
    case "heatwave":
      return (
        <Heatwave
          {...wear({
            colors: [CHAMPAGNE, ROSE, LILAC],
            backgroundColor: NIGHT,
            opacity: 0.7,
            mouseInteraction: false,
            clickWave: false,
          })}
          drive={drive}
        />
      );
    case "fibres":
      return (
        <GhostFibers
          {...wear({
            glowColor: ROSE,
            lineColor: CHAMPAGNE,
            secondaryColor: LILAC,
            mouseInteraction: false,
            pulseOnClick: false,
          })}
          drive={drive}
        />
      );
    case "satin":
      return (
        <GradientWaves
          {...wear({
            horizonColor: ROSE,
            waveColor: LILAC,
            crestColor: CHAMPAGNE,
            backgroundColor: NIGHT,
            brightness: 0.7,
            mouseInteraction: false,
            swellOnClick: false,
          })}
          drive={drive}
        />
      );
    case "chrome":
      return <LiquidChrome {...wear({ color: LILAC, interactive: false })} drive={drive} />;
    case "photos":
      return <PhotoWall look={look.id} album={album} drive={drive} />;
    case "hyperspeed":
      return (
        <Hyperspeed
          {...wear({
            tailColors: [ROSE, CHAMPAGNE],
            headColors: [MOON, LILAC],
            poleColors: [CHAMPAGNE],
            roadColor: NIGHT,
            lineColor: LILAC,
            background: NIGHT,
            glow: 0.35,
            reflections: 0.25,
            lightSize: 0.8,
            dust: 60,
            boostFov: 110,
            interactive: false,
          })}
          drive={drive}
        />
      );
    case "colour-bends":
      return (
        <ColorBends
          {...wear({ colors: [ROSE, LILAC, CHAMPAGNE], intensity: 0.6, noise: 0.08, mouseInfluence: 0, parallax: 0 })}
          drive={drive}
        />
      );
    case "acid-squares":
      return (
        <AcidSquares
          {...wear({
            color: NIGHT,
            accentColor: ROSE,
            secondaryColor: LILAC,
            brightness: 0.45,
            pulseSpacing: 6,
            mouseInteraction: false,
            pulseOnClick: false,
          })}
          drive={drive}
        />
      );
    case "grid-scan":
      return (
        <GridScan
          {...wear({
            linesColor: LILAC,
            scanColor: CHAMPAGNE,
            lineThickness: 0.5,
            depthFade: 0.85,
            glow: 0.35,
            clickEffect: "scan",
            interactive: false,
            enableWebcam: false,
            enableGyro: false,
          })}
          drive={drive}
        />
      );
    case "prism":
      return (
        <Prism
          {...wear({
            animationType: "rotate",
            colors: [LILAC, ROSE, CHAMPAGNE],
            glow: 0.4,
            saturation: 1,
            noise: 0,
            interactive: false,
          })}
          drive={drive}
        />
      );
    case "plasma-wave":
      return (
        <PlasmaWave
          {...wear({
            colors: [LILAC, ROSE],
            brightness: 0.3,
            glow: 0.5,
            core: 0,
            rotationDeg: -8,
            opacity: 0.6,
            mouseInteraction: false,
          })}
          drive={drive}
        />
      );
    case "prismatic-burst":
      return (
        <PrismaticBurst
          {...wear({
            colors: [CHAMPAGNE, ROSE, LILAC],
            animationType: "rotate3d",
            intensity: 0.85,
            centerFade: 1.6,
            glow: 0,
            mouseInteraction: false,
            clickBurst: false,
            mixBlendMode: "none",
          })}
          drive={drive}
        />
      );
    case "silk":
      return (
        <Silk
          {...wear({
            color: LILAC,
            sheenColor: ROSE,
            depth: 1,
            sheen: 0.3,
            glow: 0,
            mouseInteraction: false,
            clickRipple: false,
            style: { opacity: 0.55 },
          })}
          drive={drive}
        />
      );
    case "waves":
      return (
        <Waves
          {...wear({
            lineColor: LILAC,
            accentColor: ROSE,
            backgroundColor: "transparent",
            spacing: 14,
            opacity: 0.5,
            mouseInteraction: false,
            clickRipple: false,
          })}
          drive={drive}
        />
      );
    case "liquid-ether":
      return (
        <LiquidEther
          {...wear({ colors: [LILAC, ROSE, CHAMPAGNE], intensity: 0.85, mouseInteraction: false, clickBurst: false })}
          drive={drive}
        />
      );
    case "splash":
      return (
        <SplashCursor
          {...wear({
            colors: [CHAMPAGNE, ROSE, LILAC],
            rainbow: false,
            intensity: 0.8,
            contained: true,
            zIndex: 0,
            intro: false,
            pointerInteraction: false,
            clickSplash: false,
          })}
          drive={drive}
        />
      );
    case "light-pillar":
      return (
        <LightPillar
          {...wear({
            topColor: LILAC,
            bottomColor: ROSE,
            intensity: 0.7,
            bloom: 0.35,
            pillarWidth: 2.2,
            pillarRotation: 8,
            offsetX: 0.72,
            mixBlendMode: "normal",
            interactive: false,
            clickPulse: false,
          })}
          drive={drive}
        />
      );
    case "lightning":
      return (
        <Lightning
          {...wear({
            color: LILAC,
            bolts: 2,
            spread: 2.7,
            glow: 0.7,
            intensity: 0.75,
            flicker: 0.4,
            mouseInteraction: false,
            clickStrike: false,
          })}
          drive={drive}
        />
      );
    case "orb":
      return (
        <Orb
          {...wear({
            colors: [ROSE, LILAC, NIGHT],
            backgroundColor: NIGHT,
            size: 1.85,
            bleed: 0.5,
            opacity: 0.8,
            hoverIntensity: 0,
            rotateOnHover: false,
            forceHoverState: false,
            followCursor: false,
            clickPulse: false,
          })}
          drive={drive}
        />
      );
    case "aurora":
      return (
        <Aurora
          {...wear({
            colorStops: [LILAC, ROSE, CHAMPAGNE],
            direction: "top",
            height: 0.34,
            layers: 2,
            brightness: 1.1,
            opacity: 0.8,
            mouseInteraction: false,
          })}
          drive={drive}
        />
      );
    case "soft-aurora":
      return (
        <SoftAurora
          {...wear({
            color1: LILAC,
            color2: ROSE,
            bandHeight: 0.84,
            layerOffset: 0.6,
            spectrum: 0,
            brightness: 0.4,
            enableMouseInteraction: false,
            clickPulse: false,
          })}
          drive={drive}
        />
      );
    case "iridescence":
      return (
        <Iridescence
          {...wear({
            color: LILAC,
            hueShift: 60,
            saturation: 0.5,
            contrast: 1.3,
            brightness: 0.25,
            speed: 0.4,
            mouseReact: false,
            clickSwirl: false,
          })}
          drive={drive}
        />
      );
  }
}

/**
 * The photo wall: the night's photographs in tilted rows drifting past,
 * one lit and the rest held back so the words stay the brightest thing
 * on the screen. Six rows, so it reads as a wall of the night rather
 * than a few big prints. The small copies (640px on the long edge),
 * because a tile is a couple of hundred pixels and there may be a
 * hundred of them.
 * The planner's route rather than the album's, like the wall: the
 * screen is signed in, and the list it draws from has left out anything
 * hidden already.
 */
/**
 * The whole wall held back, so the lit photograph is never brighter than
 * the words: lit, a photograph is at this; the rest are at 40% of it.
 */
const WALL_STYLE = { opacity: 0.72 };

function PhotoWall({ look, album, drive }: { look: string; album: Album; drive: MusicDriveRef }) {
  const items = useMemo(() => album.map((id) => ({ src: `/admin/photos/${id}/thumb`, alt: "" })), [album]);
  const wall = wearLook("photos", look, {
    rows: 6,
    gap: 14,
    radius: 8,
    angle: -10,
    speed: 18,
    spotlight: 0.2,
    dim: 0.6,
    fade: 0.55,
    tileColor: TILE,
    mouseInteraction: false,
  });
  return <GridMotion items={items} {...wall} drive={drive} style={WALL_STYLE} />;
}

type Layer = { look: LookRef; album: Album; key: number };

/**
 * The backdrop behind the words, crossing slowly into the next when it
 * changes. While they cross both are drawing - two shaders for a second
 * and a half, at a song change, which the laptop can spare - and each
 * keeps its own canvas, so the one arriving starts with its own intro.
 * Only the newest reads the music: the kick is spent by whoever reads it
 * first, and that should be the one staying.
 *
 * A photo wall whose photographs change crosses into a new one the same
 * way, rather than reshuffling under the words: every row's length, and
 * so where every tile sits, follows how many there are.
 */
export function Backdrop({ look, album, drive }: { look: LookRef; album: Album; drive: MusicDriveRef }) {
  const [layers, setLayers] = useState<Layer[]>([{ look, album, key: 0 }]);
  const current = layers[layers.length - 1];
  // A new look joins on top as the old one starts to leave - another
  // backdrop, or the same one in another look, each its own canvas. Set
  // while rendering rather than in an effect, so it never draws a frame late.
  const photos = splitLook(look).backdrop === "photos";
  if (current.look !== look || (photos && albumKey(current.album) !== albumKey(album))) {
    setLayers([...layers.slice(-1), { look, album, key: current.key + 1 }]);
  }

  const leaving = layers.length > 1;
  useEffect(() => {
    if (!leaving) return;
    const timer = setTimeout(() => setLayers((all) => all.slice(-1)), CROSS_MS);
    return () => clearTimeout(timer);
  }, [leaving, current.key]);

  return (
    <>
      {layers.map((layer, index) => {
        const newest = index === layers.length - 1;
        return (
          <div
            key={layer.key}
            className="dj-screen-backdrop"
            data-backdrop={splitLook(layer.look).backdrop}
            data-look={layer.look}
            data-leaving={newest ? undefined : ""}
            data-arriving={newest && layer.key > 0 ? "" : undefined}
          >
            <Drawing look={layer.look} album={layer.album} drive={newest ? drive : NO_DRIVE} />
          </div>
        );
      })}
    </>
  );
}

/** A leaving backdrop hears nothing, so it cannot spend the kick meant for the one arriving. */
const NO_DRIVE: MusicDriveRef = { current: null };
