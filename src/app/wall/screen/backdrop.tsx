"use client";

import { useEffect, useState } from "react";
import { Galaxy } from "@/app/(public)/_dance-floor/galaxy";
import Ferrofluid from "@/components/react-bits/Ferrofluid";
import FloatingLines from "@/components/react-bits/FloatingLines";
import GhostFibers from "@/components/react-bits/GhostFibers";
import GradientWaves from "@/components/react-bits/GradientWaves";
import Heatwave from "@/components/react-bits/Heatwave";
import Lightfall from "@/components/react-bits/Lightfall";
import LightTunnel from "@/components/react-bits/LightTunnel";
import LiquidChrome from "@/components/react-bits/LiquidChrome";
import MagicRings from "@/components/react-bits/MagicRings";
import type { MusicDriveRef } from "@/components/react-bits/music-drive";
import RippleGrid from "@/components/react-bits/RippleGrid";
import SlicedWaves from "@/components/react-bits/SlicedWaves";
import Threads from "@/components/react-bits/Threads";
import Topography from "@/components/react-bits/Topography";
import WebThreads from "@/components/react-bits/WebThreads";
import type { Backdrop as BackdropName } from "@/lib/dj-backdrops";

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

/** How long one backdrop takes to cross into the next. Slow, because the words are what is being read. */
const CROSS_MS = 1600;

/**
 * Each backdrop as the room wears it: the room's colours, and every
 * pointer and click interaction off, because nobody touches a projector
 * and the music stands in for the hand - its kick is each one's click.
 * Settings beyond colour are where the defaults put something bright
 * behind the words, or where the music lifting a brightness by up to
 * two and a half times (`driveGlow`) would burn over them on a loud beat.
 */
function Drawing({ backdrop, drive }: { backdrop: BackdropName; drive: MusicDriveRef }) {
  switch (backdrop) {
    case "starfield":
      return (
        <Galaxy
          className="dance-stars"
          starColors={[MOON, CHAMPAGNE, ROSE, LILAC]}
          density={1.15}
          glowIntensity={0.32}
          flareIntensity={0.55}
          starSpeed={0.5}
          mouseInteraction={false}
          mouseRepulsion={false}
          clickWarp={false}
          drive={drive}
        />
      );
    case "rings":
      return (
        <MagicRings
          color={CHAMPAGNE}
          colorTwo={ROSE}
          glow={0.45}
          followMouse={false}
          clickBurst={false}
          drive={drive}
        />
      );
    case "tunnel":
      return (
        <LightTunnel
          cableColor={LILAC}
          pulseColor={CHAMPAGNE}
          tunnelColor={NIGHT}
          mouseInteraction={false}
          clickSurge={false}
          drive={drive}
        />
      );
    case "lightfall":
      return (
        <Lightfall
          colors={[CHAMPAGNE, ROSE, LILAC]}
          backgroundColor={NIGHT}
          mouseInteraction={false}
          holdToWarp={false}
          drive={drive}
        />
      );
    case "ribbons":
      return (
        <FloatingLines
          linesGradient={[CHAMPAGNE, ROSE, LILAC]}
          interactive={false}
          clickSwirl={false}
          brightness={0.8}
          drive={drive}
        />
      );
    case "silk":
      return <Threads color={LILAC} accentColor={ROSE} enableMouseInteraction={false} drive={drive} />;
    case "bars":
      return (
        <SlicedWaves
          color1={CHAMPAGNE}
          color2={ROSE}
          color3={LILAC}
          brightness={1}
          mouseInteraction={false}
          drive={drive}
        />
      );
    case "grid":
      return (
        <RippleGrid
          color={LILAC}
          autoRipple="none"
          mouseInteraction={false}
          clickRipple={false}
          drive={drive}
        />
      );
    case "contours":
      return <Topography color={CHAMPAGNE} brightness={0.85} mouseInteraction={false} drive={drive} />;
    case "waveform":
      return (
        <WebThreads
          colors={[CHAMPAGNE, ROSE, LILAC]}
          coreColor={MOON}
          backgroundColor={NIGHT}
          mouseInteraction={false}
          pulseOnClick={false}
          drive={drive}
        />
      );
    case "ferrofluid":
      return (
        <Ferrofluid
          colors={[LILAC, ROSE, CHAMPAGNE]}
          brightness={1.5}
          mouseInteraction={false}
          clickPulse={false}
          drive={drive}
        />
      );
    case "heatwave":
      return (
        <Heatwave
          colors={[CHAMPAGNE, ROSE, LILAC]}
          backgroundColor={NIGHT}
          opacity={0.7}
          mouseInteraction={false}
          clickWave={false}
          drive={drive}
        />
      );
    case "fibres":
      return (
        <GhostFibers
          glowColor={ROSE}
          lineColor={CHAMPAGNE}
          secondaryColor={LILAC}
          mouseInteraction={false}
          pulseOnClick={false}
          drive={drive}
        />
      );
    case "satin":
      return (
        <GradientWaves
          horizonColor={ROSE}
          waveColor={LILAC}
          crestColor={CHAMPAGNE}
          backgroundColor={NIGHT}
          brightness={0.7}
          mouseInteraction={false}
          swellOnClick={false}
          drive={drive}
        />
      );
    case "chrome":
      return <LiquidChrome color={LILAC} interactive={false} drive={drive} />;
  }
}

type Layer = { backdrop: BackdropName; key: number };

/**
 * The backdrop behind the words, crossing slowly into the next when it
 * changes. While they cross both are drawing - two shaders for a second
 * and a half, at a song change, which the laptop can spare - and each
 * keeps its own canvas, so the one arriving starts with its own intro.
 * Only the newest reads the music: the kick is spent by whoever reads it
 * first, and that should be the one staying.
 */
export function Backdrop({ backdrop, drive }: { backdrop: BackdropName; drive: MusicDriveRef }) {
  const [layers, setLayers] = useState<Layer[]>([{ backdrop, key: 0 }]);
  const current = layers[layers.length - 1];
  // A new backdrop joins on top as the old one starts to leave. Set while
  // rendering rather than in an effect, so it never draws a frame late.
  if (current.backdrop !== backdrop) {
    setLayers([...layers.slice(-1), { backdrop, key: current.key + 1 }]);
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
            data-backdrop={layer.backdrop}
            data-leaving={newest ? undefined : ""}
            data-arriving={newest && layer.key > 0 ? "" : undefined}
          >
            <Drawing backdrop={layer.backdrop} drive={newest ? drive : NO_DRIVE} />
          </div>
        );
      })}
    </>
  );
}

/** A leaving backdrop hears nothing, so it cannot spend the kick meant for the one arriving. */
const NO_DRIVE: MusicDriveRef = { current: null };
