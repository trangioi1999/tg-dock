import { describe, expect, it } from "vitest";
import { avatarSrc } from "./avatar";

describe("avatarSrc", () => {
  it("asks GitLab for a small upload", () => {
    expect(avatarSrc("https://gitlab.acme.vn/uploads/-/system/user/avatar/12/avatar.png", 28)).toBe("https://gitlab.acme.vn/uploads/-/system/user/avatar/12/avatar.png?width=60");
    expect(avatarSrc("https://gl/uploads/-/system/user/avatar/12/a.png?width=400", 32)).toBe("https://gl/uploads/-/system/user/avatar/12/a.png?width=64");
  });
  it("sizes Gravatar and GitHub pictures", () => {
    expect(avatarSrc("https://secure.gravatar.com/avatar/abc?s=800&d=identicon", 32)).toBe("https://secure.gravatar.com/avatar/abc?s=64&d=identicon");
    expect(avatarSrc("https://avatars.githubusercontent.com/u/1?v=4", 20)).toBe("https://avatars.githubusercontent.com/u/1?v=4&s=40");
  });
  it("leaves other URLs alone", () => {
    expect(avatarSrc("https://cdn.example.com/me.png", 32)).toBe("https://cdn.example.com/me.png");
    expect(avatarSrc("not a url", 32)).toBe("not a url");
  });
});
