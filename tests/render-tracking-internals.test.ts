import { afterEach, describe, expect, it, vi } from "vitest";
import {
  executionContext,
  UNTRACKED_OWNER,
  withSynchronousExecutionOwner,
  type GraphExecutionOwner,
} from "../src/core/execution-owner.js";
import { notifyListener, untrackedRender } from "../src/core/render-tracking.js";

afterEach(() => {
  executionContext.owner = undefined;
  executionContext.frames.length = 0;
  vi.restoreAllMocks();
});

describe("render tracking internals", () => {
  it("installs the untracked owner for a render pause while preserving a graph owner", () => {
    expect(
      untrackedRender(() => {
        expect(executionContext.owner).toBe(UNTRACKED_OWNER);
        return 1;
      }),
    ).toBe(1);
    expect(executionContext.owner).toBeUndefined();

    const graphOwner: GraphExecutionOwner = {
      kind: "graph",
      runtimeToken: {},
    };
    withSynchronousExecutionOwner(graphOwner, () => {
      expect(
        untrackedRender(() => {
          expect(executionContext.owner).toBe(graphOwner);
          return 2;
        }),
      ).toBe(2);
    });
    expect(executionContext.owner).toBeUndefined();
  });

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
