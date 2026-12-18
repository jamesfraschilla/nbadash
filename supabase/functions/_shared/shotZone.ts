// Hoopology-style zones: shot type plus logged location, with rounded-foot
// layup thresholds. The dashboard's three-bucket view folds non-rim paint
// into Mid so Rim + Mid + Three remain an exhaustive shot distribution.
export type ShotZone = "rim" | "paint" | "shortMid" | "longMid" | "three" | "unknown";
const numeric = (value: unknown): number | null => {
  if (value == null || String(value).trim() === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

export function detailedShotZone(action: Record<string, unknown>): ShotZone {
  if (String(action.actionType || "").toLowerCase() === "3pt") return "three";
  const distance = numeric(action.shotDistance);
  if (distance == null || distance < 0) return "unknown";
  const text = [action.descriptor, action.subType, action.description, action.shotType].filter(Boolean).join(" ");
  const feet = Math.round(distance);
  if (distance <= 4) return "rim";
  if (/\b(dunk|alley|tip|putback)/i.test(text) && distance <= 12) return "rim";
  if (/layup|finger\s*roll/i.test(text) && !/float|hook/i.test(text)) {
    const limit = /cutting/i.test(text) ? 6 : /driving|running/i.test(text) ? 5 : 4;
    if (feet <= limit) return "rim";
  }
  if (feet >= 16) return "longMid";
  // NBA PBP x/y are full-court percentages; LOC_X/Y are basket-relative
  // tenths of a foot. Never interpret a missing coordinate as court center.
  const lx = numeric(action.LOC_X), ly = numeric(action.LOC_Y);
  const x = numeric(action.x), y = numeric(action.y);
  const lateral = lx != null ? Math.abs(lx / 10) : y != null ? Math.abs(y / 100 * 50 - 25) : null;
  const depth = ly != null ? ly / 10 : x != null ? Math.min(x / 100 * 94, 94 - x / 100 * 94) - 5.25 : null;
  const inPaint = lateral != null && depth != null ? lateral <= 8 && depth <= 13.75 : null;
  const jumper = /jump|fadeaway|step\s*back|turnaround\s+shot/i.test(text)
    && !/float|hook|layup|finger|dunk|alley|tip|putback|turnaround\s+bank/i.test(text);
  if (inPaint === false || (jumper && feet >= 6)) return "shortMid";
  return inPaint === true ? "paint" : "unknown";
}

export function classifyShotZone(action: Record<string, unknown>): "three" | "rim" | "mid" | "unknown" {
  const zone = detailedShotZone(action);
  // Coarse views need distance, not paint coordinates, for non-rim twos.
  if (zone === "three" || zone === "rim") return zone;
  const distance = numeric(action.shotDistance);
  return distance != null && distance >= 0 ? "mid" : "unknown";
}
