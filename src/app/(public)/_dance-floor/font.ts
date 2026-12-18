import { Sofia_Sans_Extra_Condensed } from "next/font/google";

/*
 * Song titles are the loudest thing here and some are long ("I Wanna
 * Dance with Somebody (Who Loves Me)"), so they are set in an extra
 * condensed face that can stay large on a phone without breaking every
 * word. Loaded on the dance floor and nowhere else - its page and its
 * error screen both take it from here.
 */
export const danceDisplay = Sofia_Sans_Extra_Condensed({
  subsets: ["latin", "latin-ext"],
  variable: "--font-dance",
  display: "swap",
});
