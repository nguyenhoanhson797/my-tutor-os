import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { QuestionCard } from "@/shared/ui";

afterEach(cleanup);

describe("question card", () => {
  it("shows the question and sends an option as the answer", async () => {
    const onAnswer = vi.fn();
    render(
      <QuestionCard
        question={{ text: "Which level should it start at?", options: ["Beginner", "Advanced"] }}
        onAnswer={onAnswer}
      />,
    );

    expect(screen.getByText("Which level should it start at?")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Your answer" })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Advanced" }));
    expect(onAnswer).toHaveBeenCalledWith("Advanced");
  });

  // A question without options is answered in the card's own free-text field,
  // so the learner never has to leave the card to reply.
  it("offers only a free-text answer when the question has no options", async () => {
    const onAnswer = vi.fn();
    render(
      <QuestionCard question={{ text: "What should it cover?", options: [] }} onAnswer={onAnswer} />,
    );

    expect(screen.getByText("What should it cover?")).toBeInTheDocument();
    expect(screen.queryAllByRole("button")).toHaveLength(1);
    await userEvent.type(screen.getByRole("textbox", { name: "Your answer" }), "Fractions");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(onAnswer).toHaveBeenCalledWith("Fractions");
  });

  // Once the card is answered it must not be able to send a second answer.
  it("disables every control once answered", async () => {
    const onAnswer = vi.fn();
    render(
      <QuestionCard
        question={{ text: "Which level?", options: ["Beginner"] }}
        onAnswer={onAnswer}
        disabled
      />,
    );

    const option = screen.getByRole("button", { name: "Beginner" });
    const input = screen.getByRole("textbox", { name: "Your answer" });
    const send = screen.getByRole("button", { name: "Send" });
    expect(option).toBeDisabled();
    expect(input).toBeDisabled();
    expect(send).toBeDisabled();
    await userEvent.click(option);
    expect(onAnswer).not.toHaveBeenCalled();
  });
});
