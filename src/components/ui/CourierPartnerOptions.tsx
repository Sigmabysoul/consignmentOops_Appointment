import { CourierPresetItem } from "@/lib/types";

/**
 * <option> list for courier pickers that edit an order.
 *
 * Courier partners come only from the shared CourierPreset table, which the
 * Consignment app owns and seeds (it guarantees the "Local" system preset).
 * A stored value that matches no preset is kept as "(Legacy)" so opening a
 * picker never silently changes or hides it.
 */
export function CourierPartnerOptions({
  presets,
  stored,
  placeholder,
}: {
  presets: CourierPresetItem[];
  stored?: string | null;
  placeholder: string;
}) {
  const clean = (stored || "").trim();
  const matched = presets.some((cp) => cp.name.trim().toLowerCase() === clean.toLowerCase());
  return (
    <>
      <option value="">{placeholder}</option>
      {presets.map((cp) => (
        <option key={cp.id} value={cp.name}>
          {cp.name.trim().toLowerCase() === "local" ? `${cp.name} (No Shipping Label)` : cp.name}
        </option>
      ))}
      {clean && !matched && <option value={clean}>{clean} (Legacy)</option>}
    </>
  );
}

/** Select value for a stored courier: the preset's exact spelling when it matches case-insensitively. */
export function courierPickerValue(stored: string | null | undefined, presets: CourierPresetItem[]): string {
  const clean = (stored || "").trim();
  return presets.find((cp) => cp.name.trim().toLowerCase() === clean.toLowerCase())?.name ?? clean;
}
