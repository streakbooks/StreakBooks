import { createFileRoute } from "@tanstack/react-router";
import { ManualJournalPanel } from "@/components/create-new/JournalPanels";

export const Route = createFileRoute("/_authenticated/accounting/journals/drafts/$draftId")({
  head: () => ({ meta: [{ title: "Journal draft — StreakBooks" }] }),
  component: JournalDraftRoute,
});

function JournalDraftRoute() {
  const { draftId } = Route.useParams();
  return <ManualJournalPanel draftId={draftId} />;
}
