import { render, screen } from "@testing-library/preact";
import { it, expect } from "vitest";
import { App } from "./app";

it("shows the app name", () => {
  render(<App />);
  expect(screen.getByRole("heading", { name: "tg-dock" })).toBeTruthy();
});
