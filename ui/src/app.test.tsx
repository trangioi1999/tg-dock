import { cleanup, render, screen, waitFor, within } from "@testing-library/preact";
import { beforeEach, expect, it } from "vitest";
import { setHandler } from "./api";
import { createMock } from "./api.mock";
import { App, registerScreen } from "./app";
import { Tasks } from "./screens/Tasks";
import { loadSettings, navigate, screen as current } from "./store";

// jsdom has no ResizeObserver; screens with a pane layout measure themselves with one.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;
registerScreen("tasks", Tasks);

beforeEach(() => {
  cleanup();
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

it("Tasks › Ready for test lists sprint issues in the chosen statuses", async () => {
  setHandler(createMock({ delayMs: 0 }));
  await loadSettings();
  navigate("tasks");
  const { container } = render(<App />);
  const tab = await within(container as HTMLElement).findByRole("tab", { name: /Ready for test/ });
  tab.click();
  await waitFor(() => expect(container.querySelector(".ready-list")).toBeTruthy());
  const keys = [...container.querySelectorAll(".ready-list .code")].map((x) => x.textContent);
  // Mock statuses: "Ready for test", "UAT testing" (case ignored); sorted by assignee.
  expect(keys).toEqual(["PAY-412", "BB-131", "PAY-419", "PAY-414"]);
});
