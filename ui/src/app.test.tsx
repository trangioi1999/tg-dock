import { render, screen, waitFor } from "@testing-library/preact";
import { beforeEach, expect, it } from "vitest";
import { setHandler } from "./api";
import { createMock } from "./api.mock";
import { App } from "./app";
import { navigate } from "./store";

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
