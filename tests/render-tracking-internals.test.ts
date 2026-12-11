import { afterEach, describe, expect, it, vi } from "vitest";
import { notifyListener } from "../src/core/render-tracking.js";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("render tracking internals", () => {
  it("contains a failing notification listener and still calls the next one", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const following = vi.fn();
    notifyListener(() => {
      throw new Error("direct notification");
    });
    notifyListener(following);
    expect(log).toHaveBeenCalledTimes(1);
    expect(following).toHaveBeenCalledTimes(1);
  });
});
