import { act, cleanup, render, renderHook, screen, fireEvent } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { platformFetch } from "@/shared/api/platform";
import type { PlatformFetchOptions } from "@/shared/api/platform";
import { ChatModelPicker } from "@/features/learner-home/ChatModelPicker";
import { useLearnerChat } from "@/features/learner-home/useLearnerChat";
import type { ChatModelOption } from "@/features/learner-home/chatTypes";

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

function option(profile: string, model: string, provider = "Acme"): ChatModelOption {
  return {
    profile_id: profile,
    model_id: model,
    profile_name: profile,
    model_name: model,
    model,
    provider,
    provider_label: provider,
    supported_reasoning_efforts: [],
  };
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

  it("shows the platform default when no saved choice resolves", () => {
    render(
      <ChatModelPicker
        options={[SAVED, OTHER]}
        defaultOption={null}
        choice={null}
        onChange={() => {}}
      />,
    );
    expect(screen.getByRole("option", { name: "Platform default" })).toBeTruthy();
  });

  it("names the saved CLI tutor as the answering backend instead of implying the pin answers", () => {
    const { unmount } = render(
      <ChatModelPicker
        options={[SAVED, OTHER]}
        defaultOption={SAVED}
        choice={{ profile_id: "p-other", model_id: "m-other", reasoning_effort: null }}
        onChange={() => {}}
        savedTutorBackendKind="cli"
      />,
    );
    expect(
      screen.getByText(
        "Your saved CLI tutor answers this conversation. The pinned model applies only when your saved tutor is a provider profile.",
      ),
    ).toBeTruthy();
    unmount();

    render(
      <ChatModelPicker
        options={[SAVED, OTHER]}
        defaultOption={SAVED}
        choice={{ profile_id: "p-other", model_id: "m-other", reasoning_effort: null }}
        onChange={() => {}}
        savedTutorBackendKind="provider"
      />,
    );
    expect(
      screen.queryByText(
        "Your saved CLI tutor answers this conversation. The pinned model applies only when your saved tutor is a provider profile.",
      ),
    ).toBeNull();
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

  it("offers the effort list only for a model that supports one", () => {
    const reasoning = option("p-r", "m-r", "Reason Co") ;
    reasoning.supported_reasoning_efforts = ["low", "high"];
    const { unmount } = render(
      <ChatModelPicker
        options={[reasoning, OTHER]}
        defaultOption={SAVED}
        choice={{ profile_id: "p-r", model_id: "m-r", reasoning_effort: null }}
        onChange={() => {}}
      />,
    );
    const effort = screen.getByRole("combobox", { name: "Reasoning effort" });
    expect(screen.getByRole("option", { name: "Model default" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "Low" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "High" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "Medium" })).toBeNull();
    expect((effort as HTMLSelectElement).value).toBe("");
    unmount();

    render(
      <ChatModelPicker
        options={[reasoning, OTHER]}
        defaultOption={SAVED}
        choice={{ profile_id: "p-other", model_id: "m-other", reasoning_effort: null }}
        onChange={() => {}}
      />,
    );
    expect(screen.queryByRole("combobox", { name: "Reasoning effort" })).toBeNull();
  });

  it("sends the picked effort with the same profile and model", () => {
    const reasoning = option("p-r", "m-r", "Reason Co") ;
    reasoning.supported_reasoning_efforts = ["low", "high"];
    const onChange = vi.fn();
    render(
      <ChatModelPicker
        options={[reasoning, OTHER]}
        defaultOption={SAVED}
        choice={{ profile_id: "p-r", model_id: "m-r", reasoning_effort: null }}
        onChange={onChange}
      />,
    );
    fireEvent.change(screen.getByRole("combobox", { name: "Reasoning effort" }), {
      target: { value: "high" },
    });
    expect(onChange).toHaveBeenLastCalledWith({
      profile_id: "p-r",
      model_id: "m-r",
      reasoning_effort: "high",
    });
  });

  it("turns an effort picked on Default into an explicit choice of the default model", () => {
    const reasoning = option("p-r", "m-r", "Reason Co") ;
    reasoning.supported_reasoning_efforts = ["low", "high"];
    const onChange = vi.fn();
    render(
      <ChatModelPicker
        options={[reasoning, OTHER]}
        defaultOption={reasoning}
        choice={null}
        onChange={onChange}
      />,
    );
    fireEvent.change(screen.getByRole("combobox", { name: "Reasoning effort" }), {
      target: { value: "low" },
    });
    expect(onChange).toHaveBeenLastCalledWith({
      profile_id: "p-r",
      model_id: "m-r",
      reasoning_effort: "low",
    });
  });

  it("hides the effort control on Default when the default model lists no effort", () => {
    render(
      <ChatModelPicker
        options={[SAVED, OTHER]}
        defaultOption={SAVED}
        choice={null}
        onChange={() => {}}
      />,
    );
    expect(screen.queryByRole("combobox", { name: "Reasoning effort" })).toBeNull();
  });

  it("drops the effort override when the person returns to Default", () => {
    const reasoning = option("p-r", "m-r", "Reason Co") ;
    reasoning.supported_reasoning_efforts = ["low", "high"];
    const onChange = vi.fn();
    render(
      <ChatModelPicker
        options={[reasoning, OTHER]}
        defaultOption={SAVED}
        choice={{ profile_id: "p-r", model_id: "m-r", reasoning_effort: "high" }}
        onChange={onChange}
      />,
    );
    expect((screen.getByRole("combobox", { name: "Reasoning effort" }) as HTMLSelectElement).value).toBe("high");
    fireEvent.change(screen.getByRole("combobox", { name: "Model for this conversation" }), {
      target: { value: "default" },
    });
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
