export type ProcurementProfile = "small_business" | "professional" | "advanced" | "enterprise";

export type ProcurementProfileSettings = {
  requisitions_enabled: boolean;
  three_way_matching: boolean;
  four_way_matching: boolean;
};

const PROFILE_PRESETS: Record<ProcurementProfile, ProcurementProfileSettings> = {
  small_business: {
    requisitions_enabled: false,
    three_way_matching: false,
    four_way_matching: false,
  },
  professional: {
    requisitions_enabled: true,
    three_way_matching: false,
    four_way_matching: false,
  },
  advanced: { requisitions_enabled: true, three_way_matching: true, four_way_matching: false },
  enterprise: { requisitions_enabled: true, three_way_matching: true, four_way_matching: true },
};

export function procurementProfilePreset(profile: ProcurementProfile): ProcurementProfileSettings {
  return { ...PROFILE_PRESETS[profile] };
}

export function isProcurementProfile(value: unknown): value is ProcurementProfile {
  return typeof value === "string" && Object.hasOwn(PROFILE_PRESETS, value);
}
