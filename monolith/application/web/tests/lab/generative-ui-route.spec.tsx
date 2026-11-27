import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// The A2UI lab is a design-review surface. A production build must serve it as
// a 404 unless the build opts in, so the spike can never reach users. The page
// is a Server Component: it calls notFound() before rendering the client
// component, and these tests pin both the decision and the wiring.

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

vi.mock("@/features/generative-ui-lab/GenerativeUILab", () => ({
  GenerativeUILab: () => <p data-testid="generative-ui-lab">lab</p>,
}));

import { labRouteEnabled } from "@/features/generative-ui-lab/lab-access";
import GenerativeUILabRoute from "../../app/lab/generative-ui/page";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("labRouteEnabled", () => {
  it("is on in development and under the test runner", () => {
    expect(labRouteEnabled({ NODE_ENV: "development" })).toBe(true);
    expect(labRouteEnabled({ NODE_ENV: "test" })).toBe(true);
  });

  it("is off in a production build with no flag", () => {
    expect(labRouteEnabled({ NODE_ENV: "production" })).toBe(false);
    expect(labRouteEnabled({ NODE_ENV: "production", MYTUTOROS_UI_LAB: "" })).toBe(false);
    expect(labRouteEnabled({ NODE_ENV: "production", MYTUTOROS_UI_LAB: "0" })).toBe(false);
  });

  it("turns on for a production review build that sets the flag", () => {
    for (const flag of ["1", "true", "yes", "on", " TRUE "]) {
      expect(labRouteEnabled({ NODE_ENV: "production", MYTUTOROS_UI_LAB: flag })).toBe(true);
    }
  });
});

describe("the lab route", () => {
  it("renders the lab outside production", () => {
    vi.stubEnv("NODE_ENV", "development");
    render(GenerativeUILabRoute());
    expect(screen.getByTestId("generative-ui-lab")).toBeTruthy();
  });

  it("404s in a production build that did not opt in", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("MYTUTOROS_UI_LAB", "");
    expect(() => GenerativeUILabRoute()).toThrow("NEXT_NOT_FOUND");
  });

  it("renders in a production build that set the flag", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("MYTUTOROS_UI_LAB", "1");
    render(GenerativeUILabRoute());
    expect(screen.getByTestId("generative-ui-lab")).toBeTruthy();
  });
});
