/**
 * Units an area measurement of a project / site / subtask can be entered in -
 * keep in sync with AREA_UNITS in server/src/config/areaUnits.js.
 */
export const AREA_UNIT_OPTIONS = [
  { value: 'ft', label: 'Feet', short: 'ft' },
  { value: 'm', label: 'Metres', short: 'm' },
  { value: 'sqft', label: 'Square Feet (sq. ft.)', short: 'sq. ft.' },
  { value: 'sqm', label: 'Square Metres (sq. m.)', short: 'sq. m.' },
  { value: 'rft', label: 'Running Feet (rft)', short: 'rft' },
  { value: 'rmt', label: 'Running Metres (rmt)', short: 'rmt' },
];

export const DEFAULT_AREA_UNIT = 'sqft';

/** "1,250 sq. ft." for an { value, unit } area, or '—' when none is recorded. */
export function formatArea(area) {
  if (!area || area.value === null || area.value === undefined || area.value === '') return '—';
  const unit = AREA_UNIT_OPTIONS.find((u) => u.value === area.unit);
  const n = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(Number(area.value));
  return unit ? `${n} ${unit.short}` : n;
}

/**
 * Size written in an area's name, e.g. "1521 Sqm" -> { value: 1521, unit: 'sqm' },
 * "Ground Floor 1,200 sq ft" -> { value: 1200, unit: 'sqft' }. Only a number followed by a unit counts.
 * Null otherwise ("Floor 1" is not a size). Keep in sync with server/src/config/areaUnits.js.
 */
export function parseAreaFromName(name) {
  const m = String(name || '').match(/(\d[\d,]*(?:\.\d+)?)\s*(sq\.?\s*f(?:ee|oo)?t|sq\.?\s*m(?:t|tr|etres?|eters?)?|sft|sqm|rft|rmt|r\.?\s*ft|r\.?\s*m(?:t|tr)?)(?![a-z])/i);
  if (!m) return null;
  const value = Number(m[1].replace(/,/g, ''));
  if (!(value > 0)) return null;
  const u = (m[2] || '').toLowerCase().replace(/[\s.]/g, '');
  let unit = DEFAULT_AREA_UNIT;
  if (/^sq?m/.test(u) || u.startsWith('sqm')) unit = 'sqm';
  else if (u.startsWith('rf')) unit = 'rft';
  else if (u.startsWith('rm')) unit = 'rmt';
  return { value, unit };
}
