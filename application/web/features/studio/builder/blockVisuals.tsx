import {
  Code2,
  FileText,
  Heading1,
  HelpCircle,
  Image as ImageIcon,
  Layers,
  ListChecks,
  MessageSquare,
  Minus,
  NotebookPen,
  Paperclip,
  Quote,
  TextCursorInput,
  ToggleLeft,
  Video,
  Workflow,
} from "lucide-react";
import type { BlockType } from "@/features/platform/contracts";
import type { PaletteGroup } from "../model";

/** Short captions used by the Block Library tiles and the inspector header. */
export const BLOCK_TILE_LABELS: Record<BlockType, string> = {
  rich_text: "Text",
  heading: "Heading",
  callout: "Callout",
  divider: "Divider",
  quote: "Quote",
  image: "Image",
  video: "Video",
  file_embed: "File",
  code: "Code",
  diagram: "Diagram",
  "quiz.single_choice": "Quiz",
  "quiz.multiple_choice": "Multiple choice",
  "quiz.true_false": "True / false",
  "quiz.fill_blank": "Fill blank",
  flashcards: "Flashcards",
  reflection: "Reflection",
};

export const BLOCK_TILE_ICONS: Record<BlockType, React.ReactNode> = {
  rich_text: <FileText className="h-4 w-4" />,
  heading: <Heading1 className="h-4 w-4" />,
  callout: <MessageSquare className="h-4 w-4" />,
  divider: <Minus className="h-4 w-4" />,
  quote: <Quote className="h-4 w-4" />,
  image: <ImageIcon className="h-4 w-4" />,
  video: <Video className="h-4 w-4" />,
  file_embed: <Paperclip className="h-4 w-4" />,
  code: <Code2 className="h-4 w-4" />,
  diagram: <Workflow className="h-4 w-4" />,
  "quiz.single_choice": <HelpCircle className="h-4 w-4" />,
  "quiz.multiple_choice": <ListChecks className="h-4 w-4" />,
  "quiz.true_false": <ToggleLeft className="h-4 w-4" />,
  "quiz.fill_blank": <TextCursorInput className="h-4 w-4" />,
  flashcards: <Layers className="h-4 w-4" />,
  reflection: <NotebookPen className="h-4 w-4" />,
};

/** Block Library tab captions; "Basic" is the Content section. */
export const GROUP_FILTER_LABELS: Record<PaletteGroup, string> = {
  content: "Basic",
  interactive: "Interactive",
  media: "Media",
  advanced: "Advanced",
};

/** One-line explanation shown under the block name in the inspector. */
export const BLOCK_SUMMARIES: Record<BlockType, string> = {
  rich_text: "A paragraph of formatted text.",
  heading: "A section title inside the lesson.",
  callout: "A highlighted note, warning or definition.",
  divider: "A visual break between sections.",
  quote: "A quotation with an optional attribution.",
  image: "A picture with alt text and an optional caption.",
  video: "An embedded YouTube or Vimeo video.",
  file_embed: "A downloadable handout or attachment.",
  code: "A syntax-highlighted code sample.",
  diagram: "A Mermaid diagram rendered for learners.",
  "quiz.single_choice": "One correct answer out of several options.",
  "quiz.multiple_choice": "One or more correct answers, scored all-or-nothing.",
  "quiz.true_false": "A statement the learner marks true or false.",
  "quiz.fill_blank": "A prompt with accepted text answers.",
  flashcards: "A deck the learner flips and rates.",
  reflection: "A free-text prompt the learner answers for themselves.",
};
