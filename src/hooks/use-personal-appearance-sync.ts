import { useEffect, useRef } from "react";
import { useTheme } from "@/hooks/use-theme";
import {
  DEFAULT_PERSONAL_APPEARANCE,
  isAppearanceDensity,
  personalAppearanceSyncChanges,
  type PersonalAppearancePreferences,
} from "@/lib/settings/personal-appearance";

export function applyPersonalAppearanceDensity(density: PersonalAppearancePreferences["density"]) {
  if (typeof document === "undefined") return;
  document.documentElement.dataset["uiDensity"] = density;
  try {
    localStorage.setItem("streakbooks-ui-density", density);
  } catch {
    // The account preference remains authoritative when local storage is unavailable.
  }
}

export function usePersonalAppearanceSync(preferences: {
  isSuccess: boolean;
  data: PersonalAppearancePreferences | undefined;
}) {
  const { preference, palette, customColors, setPreference, setPalette, setCustomColors } =
    useTheme();
  const applied = useRef<PersonalAppearancePreferences | undefined>(undefined);
  useEffect(() => {
    try {
      const cachedDensity = localStorage.getItem("streakbooks-ui-density");
      if (isAppearanceDensity(cachedDensity)) applyPersonalAppearanceDensity(cachedDensity);
    } catch {
      // The saved account preference will apply after the authenticated query resolves.
    }
  }, []);
  useEffect(() => {
    const saved = preferences.data;
    if (!preferences.isSuccess || !saved || applied.current === saved) return;
    applied.current = saved;
    applyPersonalAppearanceDensity(saved.density);
    const changes = personalAppearanceSyncChanges(
      {
        theme: preference,
        palette,
        customPalette: customColors,
        density: isAppearanceDensity(document.documentElement.dataset["uiDensity"])
          ? document.documentElement.dataset["uiDensity"]
          : DEFAULT_PERSONAL_APPEARANCE.density,
        navigationLayout: saved.navigationLayout,
      },
      saved,
    );
    if (changes.theme) setPreference(changes.theme);
    if (changes.palette) setPalette(changes.palette);
    if (changes.customPalette) setCustomColors(changes.customPalette);
  }, [
    preferences.isSuccess,
    preferences.data,
    preference,
    palette,
    customColors,
    setPreference,
    setPalette,
    setCustomColors,
  ]);
}
