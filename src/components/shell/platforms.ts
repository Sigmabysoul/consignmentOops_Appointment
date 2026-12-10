import { channelsMatch } from "@/lib/channel-aliases";
import { channelsWith, type PermissionHolder } from "@/lib/permissions";

/** Platforms offered by the top bar's platform switcher ("ALL" = every platform you can see). */
export interface PlatformDef {
  code: string;
  name: string;
  /** Tailwind class for the platform's colour dot. */
  dot: string;
}

export const PLATFORMS: PlatformDef[] = [
  { code: "ALL", name: "All channels", dot: "bg-ink-400" },
  { code: "SWIGGY", name: "Swiggy Instamart", dot: "bg-orange-500" },
  { code: "BLINKIT_STO", name: "Blinkit", dot: "bg-yellow-400" },
  { code: "FLIPKART_MINUTES", name: "Flipkart Minutes", dot: "bg-blue-600" },
  { code: "FLIPKART_FBF", name: "Flipkart FBF", dot: "bg-sky-500" },
  { code: "FKSB_FLIPKART", name: "FKSB Flipkart", dot: "bg-indigo-500" },
  { code: "AMAZON_VC", name: "Amazon VC", dot: "bg-amber-500" },
  { code: "AMAZON_FBA", name: "Amazon FBA", dot: "bg-red-500" },
];

export function platformName(code: string | null | undefined): string {
  return PLATFORMS.find((p) => p.code === code)?.name || code || "All channels";
}

/**
 * Switcher entries for a user: only the platforms where they hold "Logistics app desks", plus
 * "All channels" when there is more than one. A user with a single platform gets just that one,
 * and the top bar shows it as a plain label instead of a dropdown.
 */
export function platformsForUser(user: PermissionHolder | null | undefined): PlatformDef[] {
  const desks = channelsWith(user, "logistics.desk");
  const mine = PLATFORMS.filter((p) => p.code !== "ALL" && desks.some((c) => channelsMatch(c, p.code)));
  // A desk on a platform this list does not know yet still counts towards "more than one"
  const unknown = desks.filter((c) => c !== "ALL" && !PLATFORMS.some((p) => p.code !== "ALL" && channelsMatch(c, p.code)));
  if (mine.length + unknown.length <= 1) return mine;
  return [PLATFORMS[0], ...mine];
}
