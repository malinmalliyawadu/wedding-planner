-- The backdrop drawn by React Bits' Threads was called "silk" until React
-- Bits' own Silk joined the lyrics screen and took the name. A couple who
-- had chosen it keep the drawing they chose, not the new one.
UPDATE "dj_floor" SET "screen_backdrop" = 'threads' WHERE "screen_backdrop" = 'silk';
