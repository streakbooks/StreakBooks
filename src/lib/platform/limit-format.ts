import { FEATURE_REGISTRY } from "./feature-registry";

const byteMetered = new Set(
  FEATURE_REGISTRY.filter((f) => f.metering === "bytes").map((f) => f.key),
);

/** 1073741824 → "1 GB"; 1536 MB → "1.5 GB"; small values in MB or KB. */
export function formatBytes(bytes: number): string {
  const units = ["bytes", "KB", "MB", "GB", "TB"] as const;
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const rounded = Math.round(value * 10) / 10;
  return `${rounded.toLocaleString("en-GB")} ${units[unit]}`;
}

/**
 * A plan or add-on limit as people read it: storage in GB rather than raw bytes, counts with
 * thousands separators, and null as "unlimited".
 */
export function formatFeatureLimit(featureKey: string, value: number | null | undefined): string {
  if (value == null) return "unlimited";
  return byteMetered.has(featureKey) ? formatBytes(value) : value.toLocaleString("en-GB");
}

export function isByteMetered(featureKey: string): boolean {
  return byteMetered.has(featureKey);
}
