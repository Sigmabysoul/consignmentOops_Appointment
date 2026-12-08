export interface WarehousePresetLite {
  id: string;
  code: string;
  name: string;
  channel: string;
  city: string | null;
  address: string | null;
}

export interface Stop {
  stopKey: string;
  label: string;
  presetIds: string[];
  channels: string[];
  address: string | null;
  presetNames: string[];
}

/** Lower-case, non-alphanumerics collapsed to a single space, trimmed. */
export function normalizeAddress(address: string | null | undefined): string {
  return (address ?? "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Groups the local presets into stops: presets sharing an address are one stop. */
export function buildStops(presets: WarehousePresetLite[], localPresetIds: string[]): Stop[] {
  const local = new Set(localPresetIds);
  const groups = new Map<string, WarehousePresetLite[]>();
  for (const preset of presets) {
    if (!local.has(preset.id)) continue;
    const norm = normalizeAddress(preset.address);
    const key = norm ? `addr:${norm}` : `preset:${preset.id}`;
    const group = groups.get(key);
    if (group) group.push(preset);
    else groups.set(key, [preset]);
  }

  const stops: Stop[] = [];
  for (const [stopKey, group] of groups) {
    const ordered = [...group].sort((a, b) => byText(a.name, b.name) || byText(a.id, b.id));
    const first = ordered[0];
    stops.push({
      stopKey,
      label: first.name,
      presetIds: group.map((g) => g.id).sort(byText),
      channels: [...new Set(group.map((g) => g.channel))].sort(byText),
      address: stopKey.startsWith("preset:") ? null : first.address,
      presetNames: [...new Set(group.map((g) => g.name))].sort(byText),
    });
  }
  return stops.sort((a, b) => byText(a.label, b.label) || byText(a.stopKey, b.stopKey));
}

/** Finds the stop an order belongs to, or null when it is not local or ambiguous. */
export function stopKeyForOrder(
  order: { clientId?: string | null; warehouseName?: string | null },
  stops: Stop[],
  presets: WarehousePresetLite[],
): string | null {
  const clientId = order.clientId?.trim();
  if (clientId && presets.some((p) => p.id === clientId)) {
    return stops.find((s) => s.presetIds.includes(clientId))?.stopKey ?? null;
  }
  const wanted = normalizeAddress(order.warehouseName);
  if (!wanted) return null;
  const byId = new Map(presets.map((p) => [p.id, p]));
  const matches = new Set<string>();
  for (const stop of stops) {
    for (const id of stop.presetIds) {
      const preset = byId.get(id);
      if (!preset) continue;
      if (normalizeAddress(preset.name) === wanted || normalizeAddress(preset.code) === wanted) {
        matches.add(stop.stopKey);
      }
    }
  }
  return matches.size === 1 ? [...matches][0] : null;
}
