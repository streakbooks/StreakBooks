import { createFileRoute } from "@tanstack/react-router";
import { PlatformIndustriesScreen } from "@/screens/platform/industries";

export const Route = createFileRoute("/_authenticated/platform/industries/")({
  head: () => ({ meta: [{ title: "Industries — StreakBooks Platform" }] }),
  component: PlatformIndustriesScreen,
});
