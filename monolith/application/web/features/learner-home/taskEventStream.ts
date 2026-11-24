import { openEventStream } from "@/shared/api/platform";

/** One agent event as it arrives on the task stream. */
export interface StreamedTaskEvent {
  seq: number;
  type: string;
  payload: { text?: string; name?: string; success?: boolean };
}

export interface StreamOutcome {
  /** The highest seq read, so a cut-short stream resumes without a gap. */
  nextSeq: number;
  /** The server reached a terminal page; there is nothing left to poll for. */
  done: boolean;
}

interface Frame {
  name: string;
  data: string[];
}

function readFrame(frame: string): Frame | null {
  const parsed: Frame = { name: "message", data: [] };
  for (const line of frame.split("\n")) {
    if (!line || line.startsWith(":")) continue;
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "event") parsed.name = value;
    else if (field === "data") parsed.data.push(value);
  }
  return parsed.data.length ? parsed : null;
}

/**
 * Reads `GET /agent/tasks/{id}/stream` to the end of the response body.
 *
 * Returns `done: false` when the body ends before the server's `stream_done`
 * frame — a buffering proxy, the server's maximum duration, or a dropped
 * connection. The caller resumes from `nextSeq`, so a short stream is a pause,
 * not a lost turn.
 */
export async function readTaskEventStream(
  taskId: string,
  afterSeq: number,
  onEvent: (event: StreamedTaskEvent) => void,
  signal?: AbortSignal,
): Promise<StreamOutcome> {
  const response = await openEventStream(
    `/agent/tasks/${encodeURIComponent(taskId)}/stream?after_seq=${afterSeq}`,
    { signal },
  );
  if (!response.body) return { nextSeq: afterSeq, done: false };
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let nextSeq = afterSeq;
  let done = false;
  try {
    while (!done) {
      const chunk = await reader.read();
      if (chunk.done) break;
      // Frames end with a blank line. A chunk may split one frame, so the buffer
      // keeps the tail until its terminator arrives.
      buffer += decoder.decode(chunk.value, { stream: true }).replace(/\r/g, "");
      let boundary = buffer.indexOf("\n\n");
      while (boundary !== -1) {
        const frame = readFrame(buffer.slice(0, boundary));
        buffer = buffer.slice(boundary + 2);
        if (frame?.name === "stream_done") {
          const marker = JSON.parse(frame.data.join("\n")) as { next_seq?: number };
          nextSeq = Math.max(nextSeq, marker.next_seq ?? nextSeq);
          done = true;
          break;
        }
        if (frame) {
          const event = JSON.parse(frame.data.join("\n")) as StreamedTaskEvent;
          if (event.seq > nextSeq) nextSeq = event.seq;
          onEvent(event);
        }
        boundary = buffer.indexOf("\n\n");
      }
    }
  } finally {
    // Stops the request and lets the server close its side when we leave early.
    await reader.cancel().catch(() => undefined);
  }
  return { nextSeq, done };
}
