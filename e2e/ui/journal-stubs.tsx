import { forwardRef, useImperativeHandle } from "react";

// Attachments and notes are covered by the documents suites; the journal fixture isolates them.
export const DocumentRecordPanel = forwardRef(function DocumentRecordPanel(_props: unknown, ref) {
  useImperativeHandle(ref, () => ({ flush: async () => undefined }));
  return <p>Notes and files fixture</p>;
});
export type DocumentRecordHandle = { flush: (id: string) => Promise<void> };
