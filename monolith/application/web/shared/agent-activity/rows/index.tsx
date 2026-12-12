"use client";

/**
 * One row kind -> one component (memo §1, §3). The tree's single dispatch point,
 * so a new kind is added to `shared/agent-activity/rows` and every surface that
 * opens the drawer gets it; chat, build and teach cannot drift apart.
 */

import { BuildLessonRow } from "./BuildLessonRow";
import { InputRow } from "./InputRow";
import { MessageRow } from "./MessageRow";
import { ModelRow } from "./ModelRow";
import { ProposalRow } from "./ProposalRow";
import { RunRow } from "./RunRow";
import { SubagentRow } from "./SubagentRow";
import { ToolRow } from "./ToolRow";
import type { RowKindProps } from "./RowLine";

export { RowLine, RowMeta } from "./RowLine";
export type { RowKindProps, RowLineProps } from "./RowLine";

/** The component for one row kind. */
export function RowFor(props: RowKindProps) {
  switch (props.row.kind) {
    case "run":
      return <RunRow {...props} />;
    case "input":
      return <InputRow {...props} />;
    case "tool":
      return <ToolRow {...props} />;
    case "proposal":
      return <ProposalRow {...props} />;
    case "build.lesson":
      return <BuildLessonRow {...props} />;
    case "subagent":
      return <SubagentRow {...props} />;
    case "model":
      return <ModelRow {...props} />;
    case "message":
    default:
      return <MessageRow {...props} />;
  }
}
