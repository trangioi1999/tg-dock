import { render, screen, waitFor } from "@testing-library/preact";
import { beforeEach, expect, it } from "vitest";
import { setHandler } from "./api";
import { createMock } from "./api.mock";
import { App } from "./app";
import { loadSettings, navigate, screen as current } from "./store";

beforeEach(() => {
  setHandler(createMock({ delayMs: 0 }));
  navigate("tasks");
});

it("shows the side nav and loads the board", async () => {
  const { container } = render(<App />);
  expect(container.querySelector(".brand b")?.textContent).toBe("TG Dock");
  expect(screen.getAllByRole("button", { name: /Merge requests/ }).length).toBeGreaterThan(0);
  expect(container.querySelector('.side .nav[aria-current="page"]')?.textContent).toContain("Tasks");
  await waitFor(() => expect(screen.getByText(/^Synced /)).toBeTruthy());
});

it("jira only: no GitLab screens in the sidebar", async () => {
  setHandler(createMock({ delayMs: 0, setup: "jira" }));
  const { container } = render(<App />);
  await waitFor(() => expect(container.querySelector(".side .nav")).toBeTruthy());
  const labels = () => [...container.querySelectorAll(".side .nav .lb")].map((b) => b.textContent);
  await waitFor(() => expect(labels()).toEqual(["Home", "Tasks", "Sprint", "Releases", "Settings"]));
});

it("a screen that gets hidden sends you home", async () => {
  const mock = createMock({ delayMs: 0 });
  setHandler(mock);
  await loadSettings(); // the store is shared between tests: start from this mock's settings
  navigate("mr");
  render(<App />);
  await waitFor(() => expect(current.value).toBe("mr"));
  await mock("token_clear", { source: "gitlab" });
  await loadSettings();
  await waitFor(() => expect(current.value).toBe("home"));
});
