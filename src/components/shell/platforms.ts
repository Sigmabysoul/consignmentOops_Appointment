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
