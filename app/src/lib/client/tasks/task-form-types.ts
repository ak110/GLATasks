import type { DraftSubmission } from "#lib/client/ui/drafts.svelte.ts";
import type { RouterInputs } from "#lib/client/trpc.ts";

export type TaskAddSubmission = Required<
  Pick<RouterInputs["tasks"]["create"], "text" | "tags" | "kind">
> & {
  attachments: File[];
  missingFiles: string[];
  requestId?: string;
  draft: DraftSubmission;
};

export type TaskEditSubmission = Required<
  Pick<RouterInputs["tasks"]["update"], "text" | "tags" | "kind">
> & {
  moveTo: string;
  completed: boolean;
  closeAfter: boolean;
  draft: DraftSubmission;
};
