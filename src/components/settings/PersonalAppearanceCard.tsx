import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { useTheme } from "@/hooks/use-theme";
import { applyPersonalAppearanceDensity } from "@/hooks/use-personal-appearance-sync";
import { PALETTE_OPTIONS, isPaletteId, isThemePreference } from "@/lib/theme";
import {
  DEFAULT_PERSONAL_APPEARANCE,
  isAppearanceDensity,
  isNavigationLayout,
  type PersonalAppearancePreferences,
} from "@/lib/settings/personal-appearance";
import {
  getPersonalAppearancePreferences,
  savePersonalAppearancePreferences,
} from "@/lib/settings/personal-appearance.functions";
import { friendlyAuthError } from "@/lib/auth-helpers";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export function PersonalAppearanceCard({ userId }: { userId: string }) {
  const theme = useTheme();
  const queryClient = useQueryClient();
  const fetchPreferences = useServerFn(getPersonalAppearancePreferences);
  const savePreferences = useServerFn(savePersonalAppearancePreferences);
  const queryKey = ["personal-appearance", userId] as const;
  const preferencesQuery = useQuery({
    queryKey,
    queryFn: () => fetchPreferences({ data: {} }),
  });
  const [density, setDensity] = useState(DEFAULT_PERSONAL_APPEARANCE.density);
  useEffect(() => {
    if (preferencesQuery.isSuccess && preferencesQuery.data) {
      setDensity(preferencesQuery.data.density);
    }
  }, [preferencesQuery.data, preferencesQuery.isSuccess]);
  const persistedPreferences = preferencesQuery.data;
  const customColors = theme.customColors;
  const customPaletteValue = JSON.stringify(customColors);
  const savedCustomPaletteValue = persistedPreferences
    ? JSON.stringify(persistedPreferences.customPalette)
    : "";
  const mutation = useMutation({
    mutationFn: (preferences: PersonalAppearancePreferences) => {
      return savePreferences({ data: preferences });
    },
    onSuccess: (preferences) => queryClient.setQueryData(queryKey, preferences),
    onError: (error) => toast.error(friendlyAuthError(error)),
  });

  const currentPreferences = (): PersonalAppearancePreferences => ({
    theme: theme.preference,
    palette: theme.palette,
    customPalette: theme.customColors,
    density,
    navigationLayout:
      preferencesQuery.data?.navigationLayout ?? DEFAULT_PERSONAL_APPEARANCE.navigationLayout,
  });
  const savingDisabled = preferencesQuery.isPending || mutation.isPending;

  const updateTheme = (value: string) => {
    if (!isThemePreference(value)) return;
    theme.setPreference(value);
    mutation.mutate({ ...currentPreferences(), theme: value });
  };

  const updatePalette = (value: string) => {
    if (!isPaletteId(value)) return;
    theme.setPalette(value);
    mutation.mutate({ ...currentPreferences(), palette: value });
  };

  const updateDensity = (value: string) => {
    if (!isAppearanceDensity(value)) return;
    setDensity(value);
    applyPersonalAppearanceDensity(value);
    mutation.mutate({ ...currentPreferences(), density: value });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Appearance</CardTitle>
        <CardDescription>
          Colour mode, palette, and display density sync for your account across organisations and
          devices.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {preferencesQuery.isError ? (
          <Alert variant="destructive">
            <AlertDescription>
              StreakBooks could not load saved appearance preferences. Your current navigation
              layout stays in place until account preferences can be loaded.
            </AlertDescription>
          </Alert>
        ) : null}
        <fieldset className="space-y-3">
          <legend className="text-sm font-medium">Navigation layout</legend>
          <p className="text-sm text-muted-foreground">
            Choose how you move between StreakBooks workspaces. Your choice follows your account
            across organisations and devices.
          </p>
          <RadioGroup
            value={
              persistedPreferences?.navigationLayout ?? DEFAULT_PERSONAL_APPEARANCE.navigationLayout
            }
            onValueChange={(value) => {
              if (!isNavigationLayout(value) || !persistedPreferences) return;
              mutation.mutate({ ...currentPreferences(), navigationLayout: value });
            }}
            disabled={!preferencesQuery.isSuccess || savingDisabled}
            aria-label="Navigation layout"
            className="grid gap-3 sm:grid-cols-2"
          >
            {(
              [
                ["top", "Top navigation", "Grouped menus across the header"],
                ["sidebar", "Sidebar navigation", "Expandable workspace groups"],
              ] as const
            ).map(([value, label, description]) => (
              <Label
                key={value}
                htmlFor={`navigation-layout-${value}`}
                className="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-4 hover:bg-accent/50"
              >
                <RadioGroupItem
                  id={`navigation-layout-${value}`}
                  value={value}
                  className="mt-0.5"
                />
                <span className="space-y-1">
                  <span className="block font-medium">{label}</span>
                  <span className="block text-xs font-normal text-muted-foreground">
                    {description}
                  </span>
                </span>
              </Label>
            ))}
          </RadioGroup>
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="profile-theme">Colour mode</Label>
            <Select value={theme.preference} onValueChange={updateTheme}>
              <SelectTrigger id="profile-theme" aria-label="Colour mode" disabled={savingDisabled}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="system">Use device setting</SelectItem>
                <SelectItem value="light">Light</SelectItem>
                <SelectItem value="dark">Dark</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="profile-palette">Colour palette</Label>
            <Select value={theme.palette} onValueChange={updatePalette}>
              <SelectTrigger
                id="profile-palette"
                aria-label="Colour palette"
                disabled={savingDisabled}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {/* lookup-fixed-enum: Theme palettes are a short display preference enumeration. */}
                {PALETTE_OPTIONS.map((palette) => (
                  <SelectItem key={palette.id} value={palette.id}>
                    {palette.name}
                  </SelectItem>
                ))}
                <SelectItem value="custom">Custom palette</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="profile-density">Display density</Label>
            <Select value={density} onValueChange={updateDensity}>
              <SelectTrigger
                id="profile-density"
                aria-label="Display density"
                disabled={savingDisabled}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="comfortable">Comfortable</SelectItem>
                <SelectItem value="compact">Compact</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
        {mutation.isPending ? (
          <p role="status" className="text-xs text-muted-foreground">
            Saving appearance preferences…
          </p>
        ) : null}
        {theme.palette === "custom" ? (
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              variant="link"
              className="h-auto p-0 text-xs"
              onClick={() => theme.resetCustomColors()}
            >
              Reset custom colours
            </Button>
            {customPaletteValue !== savedCustomPaletteValue ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={savingDisabled}
                onClick={() => mutation.mutate(currentPreferences())}
              >
                Save custom palette
              </Button>
            ) : null}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
