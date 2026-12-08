import { act, cleanup, render, renderHook, screen, fireEvent } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { platformFetch } from "@/shared/api/platform";
import type { PlatformFetchOptions } from "@/shared/api/platform";
import { ChatModelPicker } from "@/features/learner-home/ChatModelPicker";
import { useLearnerChat } from "@/features/learner-home/useLearnerChat";
import type { LLMOption } from "@/lib/llm-options";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, string>) =>
      values ? key.replace("{{model}}", values.model ?? "") : key,
    i18n: { language: "en" },
  }),
}));

vi.mock("@/shared/api/platform", async () => {
  const actual = await vi.importActual<typeof import("@/shared/api/platform")>(
    "@/shared/api/platform",
  );
  return { ...actual, platformFetch: vi.fn() };
});

const fetchMock = vi.mocked(platformFetch);

function option(profile: string, model: string, provider = "Acme"): LLMOption {
  return {
    profile_id: profile,
    model_id: model,
    profile_name: profile,
    model_name: model,
    model,
    provider,
    provider_label: provider,
    is_active_default: false,
  } as LLMOption;
}

const SAVED = option("p-saved", "m-saved", "Saved Co");
const OTHER = option("p-other", "m-other", "Other Co");

describe("ChatModelPicker", () => {
  afterEach(cleanup);

  it("shows the saved default by name while the conversation follows it", () => {
    render(
      <ChatModelPicker
        options={[SAVED, OTHER]}
        defaultOption={SAVED}
        choice={null}
        onChange={() => {}}
      />,
    );
    const select = screen.getByRole("combobox", { name: "Model for this conversation" });
    expect((select as HTMLSelectElement).value).toBe("default");
    expect(screen.getByRole("option", { name: "Default (Saved Co · m-saved)" })).toBeTruthy();
  });

  it("reports a model picked for this conversation and a return to the default", () => {
    const onChange = vi.fn();
    render(
      <ChatModelPicker
        options={[SAVED, OTHER]}
        defaultOption={SAVED}
        choice={null}
        onChange={onChange}
      />,
    );
    const select = screen.getByRole("combobox", { name: "Model for this conversation" });
    fireEvent.change(select, { target: { value: "p-other:m-other" } });
    expect(onChange).toHaveBeenLastCalledWith({
      profile_id: "p-other",
      model_id: "m-other",
      reasoning_effort: null,
    });
    fireEvent.change(select, { target: { value: "default" } });
    expect(onChange).toHaveBeenLastCalledWith(null);
  });
});

describe("conversation model on the run request", () => {
  beforeEach(() => {
    fetchMock.mockReset();
  });

  /** Captures the body of the task start, then ends the turn at once. */
  function captureStart() {
    const starts: unknown[] = [];
    fetchMock.mockImplementation((async (path: string, request?: PlatformFetchOptions) => {
      if (request?.method === "POST") {
        starts.push(request.body);
        return { id: "t1" };
      }
      if (path.includes("/events")) {
        return { events: [], next_seq: 0, done: true };
      }
      if (path.includes("/agent/tasks/")) {
        return { state: "succeeded", output: { text: "ok" }, error_code: null };
      }
      throw new Error(`unexpected request ${path}`);
    }) as unknown as typeof platformFetch);
    return starts;
  }

  it("sends the conversation's own choice with the turn, and nothing when it follows the default", async () => {
    const starts = captureStart();
    const { result, rerender } = renderHook(
      ({ model }: { model: { profile_id: string; model_id: string } | null }) =>
        useLearnerChat({
          taskType: "home_chat",
          conversationId: "conv-1",
          conversationModel: model,
        }),
      { initialProps: { model: { profile_id: "p-other", model_id: "m-other" } as { profile_id: string; model_id: string } | null } },
    );

    await act(async () => {
      await result.current.send("first");
    });
    rerender({ model: null });
    await act(async () => {
      await result.current.send("second");
    });

    expect((starts[0] as { inputs: Record<string, unknown> }).inputs.conversation_model).toEqual({
      profile_id: "p-other",
      model_id: "m-other",
    });
    expect((starts[1] as { inputs: Record<string, unknown> }).inputs).not.toHaveProperty(
      "conversation_model",
    );
  });
});
