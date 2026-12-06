import { useSyncExternalStore } from "react";
import { QueryClient } from "@tanstack/react-query";
import { permissionsForRole, type Permission } from "@/lib/permissions";
import { computeFeatureState, FEATURE_CATALOG } from "@/lib/settings/feature-catalog";

type FixtureState = {
  userId: string;
  companyId: string | null;
  role: "owner" | "read_only";
  permissions: readonly Permission[];
  enabled: boolean;
  featureError: boolean;
};
declare global {
  interface Window {
    voiceFixture: { setContext(patch: Partial<FixtureState>): void };
  }
}
let state: FixtureState = {
  userId: "fixture-user",
  companyId: "company-a",
  role: "owner",
  permissions: permissionsForRole("owner"),
  enabled: true,
  featureError: false,
};
const listeners = new Set<() => void>();
export const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
window.voiceFixture = {
  setContext(patch) {
    state = { ...state, ...patch };
    listeners.forEach((listener) => listener());
    void queryClient.invalidateQueries({ queryKey: ["organisation-features"] });
  },
};

export function useActiveCompany() {
  const current = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => state,
  );
  return {
    userId: current.userId,
    company: current.companyId
      ? {
          id: current.companyId,
          role: current.role,
          permissions: current.permissions,
          base_currency: "GBP",
          timezone: "UTC",
        }
      : null,
  };
}

export async function listOrganisationFeatures() {
  if (state.featureError) throw new Error("Fixture feature lookup failed");
  const voice = FEATURE_CATALOG.find((feature) => feature.key === "voice_commands")!;
  return [computeFeatureState(voice, { enabled: state.enabled, canEdit: true })];
}

export async function getOrganisationConfig(input: { data: { category?: string } }) {
  return {
    document: input.data.category === "purchases" ? { requisitions_enabled: true } : {},
  };
}
