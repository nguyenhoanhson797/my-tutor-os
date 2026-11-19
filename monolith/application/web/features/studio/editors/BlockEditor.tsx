"use client";

import type { AuthorBlock } from "@/shared/contracts/platform";
import { RichTextEditor } from "./RichTextEditor";
import { FlashcardsEditor } from "./FlashcardsEditor";
import { ImageEditor, FileEmbedEditor, VideoEditor } from "./mediaEditors";
import {
  CalloutEditor,
  CodeEditor,
  DiagramEditor,
  DividerEditor,
  HeadingEditor,
  QuoteEditor,
  ReflectionEditor,
  useBlockCommit,
} from "./textEditors";
import {
  FillBlankEditor,
  MultipleChoiceEditor,
  SingleChoiceEditor,
  TrueFalseEditor,
} from "./quizEditors";

export function BlockEditor({ block }: { block: AuthorBlock }) {
  switch (block.type) {
    case "heading":
      return <HeadingEditor block={block} />;
    case "rich_text":
      return <RichTextBlockEditor block={block} />;
    case "callout":
      return <CalloutEditor block={block} />;
    case "divider":
      return <DividerEditor />;
    case "quote":
      return <QuoteEditor block={block} />;
    case "image":
      return <ImageEditor block={block} />;
    case "file_embed":
      return <FileEmbedEditor block={block} />;
    case "video":
      return <VideoEditor block={block} />;
    case "code":
      return <CodeEditor block={block} />;
    case "diagram":
      return <DiagramEditor block={block} />;
    case "quiz.single_choice":
      return <SingleChoiceEditor block={block} />;
    case "quiz.multiple_choice":
      return <MultipleChoiceEditor block={block} />;
    case "quiz.true_false":
      return <TrueFalseEditor block={block} />;
    case "quiz.fill_blank":
      return <FillBlankEditor block={block} />;
    case "flashcards":
      return <FlashcardsEditor block={block} />;
    case "reflection":
      return <ReflectionEditor block={block} />;
  }
}

/** The rich_text surface, mounted inline on the canvas for the selected block. */
export function RichTextBlockEditor({
  block,
}: {
  block: Extract<AuthorBlock, { type: "rich_text" }>;
}) {
  const commit = useBlockCommit(block);
  return (
    <RichTextEditor
      value={block.data.markdown}
      onChange={markdown => commit({ ...block.data, markdown })}
    />
  );
}
