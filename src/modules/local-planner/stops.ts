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

type StopOrderRef = { clientId?: string | null; warehouseName?: string | null };

/**
 * Builds the order -> stop lookup once (maps by preset id, by stop and by normalized name/code), so
 * resolving thousands of orders does not rescan the presets for each one.
 */
export function createStopResolver(stops: Stop[], presets: WarehousePresetLite[]): (order: StopOrderRef) => string | null {
  const presetIds = new Set(presets.map((p) => p.id));
  const stopByPresetId = new Map<string, string>();
  const byId = new Map(presets.map((p) => [p.id, p]));
  const stopsByName = new Map<string, Set<string>>();
  for (const stop of stops) {
    for (const id of stop.presetIds) {
      if (!stopByPresetId.has(id)) stopByPresetId.set(id, stop.stopKey);
      const preset = byId.get(id);
      if (!preset) continue;
      for (const text of [preset.name, preset.code]) {
        const key = normalizeAddress(text);
        if (!key) continue;
        const set = stopsByName.get(key);
        if (set) set.add(stop.stopKey);
        else stopsByName.set(key, new Set([stop.stopKey]));
      }
    }
  }
  return (order) => {
    const clientId = order.clientId?.trim();
    if (clientId && presetIds.has(clientId)) return stopByPresetId.get(clientId) ?? null;
    const wanted = normalizeAddress(order.warehouseName);
    if (!wanted) return null;
    const matches = stopsByName.get(wanted);
    return matches && matches.size === 1 ? [...matches][0] : null;
  };
}

/** Finds the stop an order belongs to, or null when it is not local or ambiguous. */
export function stopKeyForOrder(order: StopOrderRef, stops: Stop[], presets: WarehousePresetLite[]): string | null {
  return createStopResolver(stops, presets)(order);
}
