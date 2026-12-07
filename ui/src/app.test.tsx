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

it("shows the rail and loads the board", async () => {
  render(<App />);
  expect(screen.getByText("tg-dock")).toBeTruthy();
  expect(screen.getByRole("button", { name: /Merge Request/ })).toBeTruthy();
  await waitFor(() => expect(screen.getByText(/Đồng bộ/)).toBeTruthy());
});
