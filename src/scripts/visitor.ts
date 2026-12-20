// The visitor's ID, kept in localStorage as "uuid". It's created on the first
// page view, so analytics can count unique visitors, and it's the player ID
// saved with every game (users.uuid, stats.uuid).

import type { DeviceInfo } from "../../shared/types.ts";

const ID_KEY = "uuid";
const PLAYED_KEY = "played";

export function visitorId(): string {
  let id = localStorage.getItem(ID_KEY);
  if (!id) {
    id = import.meta.env.DEV ? randomUUIDDev() : crypto.randomUUID();
    localStorage.setItem(ID_KEY, id);
  }
  return id;
}

/**
 * Whether this browser has finished a game (first-time players see easy parts
 * first). Before full IDs, the ID itself was only created at the end of the
 * first game, so an old 8-character ID also means "has played".
 * src/pages/index.astro repeats this check in an inline script.
 */
export const hasPlayed = () => localStorage.getItem(PLAYED_KEY) === "1" || localStorage.getItem(ID_KEY)?.length === 8;

export const markPlayed = () => localStorage.setItem(PLAYED_KEY, "1");

export const deviceInfo = (): DeviceInfo => ({
  lang: navigator.language,
  mobile: "ontouchstart" in window,
  screenSize: `${window.innerWidth} x ${window.innerHeight}`,
  userAgent: navigator.userAgent,
});

export const connectionType = (): string | null =>
  (navigator as Navigator & { connection?: { effectiveType?: string } }).connection?.effectiveType ?? null;

/**
 * Dev only. crypto.randomUUID() exists only on secure pages (HTTPS or
 * localhost), so it's missing when a phone opens the dev server by LAN IP
 * (http://192.168.x.x). crypto.getRandomValues() works on any page. Same
 * format: a version 4 UUID.
 */
function randomUUIDDev(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40; // version 4
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // variant 10xx
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
