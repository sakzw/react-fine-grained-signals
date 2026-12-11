import { afterEach, describe, expect, it, vi } from "vitest";
import { createAlienDerivedRenderAdapter } from "../src/core/render-runtime.mjs";
import { createReactiveRuntime } from "../src/core/reactive-runtime.js";
import { executionContext } from "../src/core/execution-owner.js";
import { subscribeToReads } from "../src/core/render-tracking.js";

const renderRuntimes: ReturnType<typeof createReactiveRuntime>[] = [];

function createRenderRuntime() {
  const runtime = createReactiveRuntime();
  runtime.initializeRenderAdapter(createAlienDerivedRenderAdapter);
  renderRuntimes.push(runtime);
  return runtime;
}

interface GraphNodeInspection {
  kind?: string;
  renderRevision?: number;
  foreignDependent?: boolean;
  live?: boolean;
  subscription?: { unsubscribe(): void } | undefined;
  unsubscribe?: (() => void) | undefined;
  deps?: GraphLinkInspection;
  subs?: GraphLinkInspection;
}

interface GraphLinkInspection {
  dep: GraphNodeInspection;
  sub: GraphNodeInspection;
  nextDep?: GraphLinkInspection;
  nextSub?: GraphLinkInspection;
}

function graphNodeOf(readable: { readonly value: unknown }): GraphNodeInspection {
  for (const runtime of renderRuntimes) {
    const node = runtime.getNodeForReadable(readable as { readonly value: unknown; peek(): unknown });
    if (node !== undefined) return node as GraphNodeInspection;
  }
  throw new Error("Readable was not created by a test runtime");
}

function graphNodeFrom(
  runtime: ReturnType<typeof createReactiveRuntime>,
  readable: { readonly value: unknown; peek(): unknown },
): GraphNodeInspection {
  return runtime.getNodeForReadable(readable) as GraphNodeInspection;
}

function renderVersionOf(readable: { readonly value: unknown }): number {
  for (const runtime of renderRuntimes) {
    const node = runtime.getNodeForReadable(readable as { readonly value: unknown; peek(): unknown });
    if (node !== undefined) return node.renderRevision;
  }
  throw new Error("Readable was not created by a test runtime");
}

/**
 * Subscribes through the production read-subscription path. Like the render
 * revision it guards, the listener only runs when the readable's render
 * revision actually moved (an Object.is-equal computed result does not).
 */
function subscribeOnRevisionChange(
  runtime: ReturnType<typeof createReactiveRuntime>,
  readable: { readonly value: unknown },
  listener: () => void,
): () => void {
  let seen: number | undefined;
  const dispose = subscribeToReads(
    runtime.detachedEffect,
    () => {
      void readable.value;
    },
    () => {
      const current = renderVersionOf(readable);
      if (current === seen) return;
      seen = current;
      listener();
    },
  );
  seen = renderVersionOf(readable);
  return dispose;
}

describe("private reactive runtime", () => {
  it("does not allocate long-lived owner frames for synchronous graph scopes", () => {
    const runtime = createRenderRuntime();
    const source = runtime.signal(1);
    const derived = runtime.computed(() => source.value + 1);
    const framesBefore = executionContext.frames.length;
    const dispose = runtime.effect(() => {
      derived.value;
    });
    expect(executionContext.frames).toHaveLength(framesBefore);

    const attempt = runtime.renderAdapter.createRenderAttempt();
    runtime.renderAdapter.withRenderScope(attempt, () => {
      const framesInRender = executionContext.frames.length;
      expect(derived.value).toBe(2);
      const nestedDispose = runtime.effect(() => {
        derived.value;
      });
      expect(executionContext.frames).toHaveLength(framesInRender);
      nestedDispose();
    });
    dispose();
    expect(executionContext.frames).toHaveLength(framesBefore);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("implements writable source reads, peeks, and Object.is changes natively", () => {
    const runtime = createRenderRuntime();
    const source = runtime.signal(0);
    const seen: number[] = [];
    const dispose = runtime.effect(() => {
      seen.push(source.value);
    });

    source.value = 0;
    expect(renderVersionOf(source)).toBe(0);
    source.value = -0;
    expect(renderVersionOf(source)).toBe(1);
    source.value = Number.NaN;
    expect(renderVersionOf(source)).toBe(2);
    source.value = Number.NaN;
    expect(renderVersionOf(source)).toBe(2);

    expect(Object.is(source.peek(), Number.NaN)).toBe(true);
    expect(seen).toHaveLength(3);
    expect(Object.is(seen[0], 0)).toBe(true);
    expect(Object.is(seen[1], -0)).toBe(true);
    expect(Number.isNaN(seen[2])).toBe(true);
    dispose();
  });

  it("evaluates computeds lazily, caches them, and composes derived nodes", () => {
    const runtime = createRenderRuntime();
    const source = runtime.signal(2);
    let firstCalls = 0;
    let secondCalls = 0;
    const doubled = runtime.computed(() => {
      firstCalls += 1;
      return source.value * 2;
    });
    const plusOne = runtime.computed(() => {
      secondCalls += 1;
      return doubled.value + 1;
    });

    expect(firstCalls).toBe(0);
    expect(plusOne.value).toBe(5);
    expect(plusOne.value).toBe(5);
    expect([firstCalls, secondCalls]).toEqual([1, 1]);
    source.value = 3;
    expect(plusOne.value).toBe(7);
    expect([firstCalls, secondCalls]).toEqual([2, 2]);
  });

  it("switches computed and effect dependencies and unlinks the old branch", () => {
    const runtime = createRenderRuntime();
    const chooseLeft = runtime.signal(true);
    const left = runtime.signal("left");
    const right = runtime.signal("right");
    const selected = runtime.computed(() => (chooseLeft.value ? left.value : right.value));
    const seen: string[] = [];
    const dispose = runtime.effect(() => {
      seen.push(selected.value);
    });

    left.value = "left updated";
    chooseLeft.value = false;
    left.value = "left ignored";
    right.value = "right updated";

    expect(seen).toEqual(["left", "left updated", "right", "right updated"]);
    dispose();
  });

  it("propagates a diamond graph once and supports nested computed reads", () => {
    const runtime = createRenderRuntime();
    const source = runtime.signal(1);
    const left = runtime.computed(() => source.value + 1);
    const right = runtime.computed(() => source.value * 2);
    const total = runtime.computed(() => left.value + right.value);
    const seen: number[] = [];
    const dispose = runtime.effect(() => {
      seen.push(total.value);
    });

    source.value = 2;
    expect(seen).toEqual([4, 7]);
    dispose();
  });

  it("runs effects synchronously, reruns on writes, and disposes idempotently", () => {
    const runtime = createRenderRuntime();
    const source = runtime.signal(1);
    const seen: number[] = [];
    const dispose = runtime.effect(() => {
      seen.push(source.value);
    });

    expect(seen).toEqual([1]);
    source.value = 2;
    dispose();
    dispose();
    source.value = 3;
    expect(seen).toEqual([1, 2]);
  });

  it("runs and disposes effect cleanups before the next body", () => {
    const runtime = createRenderRuntime();
    const source = runtime.signal(1);
    const order: string[] = [];
    const dispose = runtime.effect(() => {
      const value = source.value;
      order.push(`run:${value}`);
      return () => order.push(`cleanup:${value}`);
    });

    source.value = 2;
    dispose();
    expect(order).toEqual(["run:1", "cleanup:1", "run:2", "cleanup:2"]);
  });

  it("self-disposes without collecting later reads and runs returned cleanup once", () => {
    const runtime = createRenderRuntime();
    const source = runtime.signal(0);
    const laterRead = runtime.signal(0);
    const cleanupRead = runtime.signal(0);
    const seen: number[] = [];
    const cleanupValues: number[] = [];
    let dispose: (() => void) | undefined;
    dispose = runtime.effect(() => {
      const value = source.value;
      seen.push(value);
      if (value === 1) {
        dispose?.();
        laterRead.value;
      }
      return () => cleanupValues.push(cleanupRead.value);
    });

    source.value = 1;
    expect(seen).toEqual([0, 1]);
    expect(cleanupValues).toEqual([0, 0]);
    dispose();
    dispose();
    source.value = 2;
    laterRead.value = 1;
    cleanupRead.value = 1;
    expect(seen).toEqual([0, 1]);
    expect(cleanupValues).toEqual([0, 0]);
    expect(graphNodeOf(laterRead).subs).toBeUndefined();
  });

  it("fully detaches old source and computed dependencies when self-disposing before rereads", () => {
    const runtime = createRenderRuntime();
    const a = runtime.signal(0);
    const upstream = runtime.signal(1);
    const b = runtime.computed(() => upstream.value * 2);
    let runs = 0;
    let dispose: (() => void) | undefined;
    dispose = runtime.effect(() => {
      runs += 1;
      if (runs === 2) {
        dispose?.();
        return;
      }
      a.value;
      b.value;
    });

    const reaction = graphNodeFrom(runtime, a).subs?.sub;
    expect(reaction).toBeDefined();
    expect(graphNodeFrom(runtime, b).subs).toBeDefined();
    expect(graphNodeFrom(runtime, b).deps).toBeDefined();
    expect(graphNodeFrom(runtime, upstream).subs).toBeDefined();

    a.value = 1;

    expect(runs).toBe(2);
    expect(reaction!.deps).toBeUndefined();
    expect(graphNodeFrom(runtime, a).subs).toBeUndefined();
    expect(graphNodeFrom(runtime, b).subs).toBeUndefined();
    expect(graphNodeFrom(runtime, b).deps).toBeUndefined();
    expect(graphNodeFrom(runtime, upstream).subs).toBeUndefined();
    upstream.value = 2;
    a.value = 2;
    expect(runs).toBe(2);
    dispose?.();
  });

  it("fully detaches partially retracked dependencies when self-disposing", () => {
    const runtime = createRenderRuntime();
    const a = runtime.signal(0);
    const b = runtime.signal(0);
    const c = runtime.signal(0);
    let secondRun = false;
    let runs = 0;
    let dispose: (() => void) | undefined;
    dispose = runtime.effect(() => {
      runs += 1;
      if (secondRun) {
        a.value;
        dispose?.();
        return;
      }
      a.value;
      b.value;
      c.value;
    });
    const reaction = graphNodeOf(a).subs?.sub;
    expect(reaction).toBeDefined();

    secondRun = true;
    a.value = 1;

    expect(runs).toBe(2);
    expect(reaction!.deps).toBeUndefined();
    expect(graphNodeOf(a).subs).toBeUndefined();
    expect(graphNodeOf(b).subs).toBeUndefined();
    expect(graphNodeOf(c).subs).toBeUndefined();
    b.value = 1;
    c.value = 1;
    expect(runs).toBe(2);
    dispose?.();
  });

  it("contains a throwing cleanup returned by a self-disposing effect", () => {
    const runtime = createRenderRuntime();
    const source = runtime.signal(0);
    const reported = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const seen: number[] = [];
    let dispose: (() => void) | undefined;
    dispose = runtime.effect(() => {
      const value = source.value;
      seen.push(value);
      if (value === 1) dispose?.();
      return () => {
        if (value === 1) throw new Error("self-dispose cleanup failed");
      };
    });

    source.value = 1;
    expect(seen).toEqual([0, 1]);
    expect(reported).toHaveBeenCalledTimes(1);
    expect(reported.mock.calls[0]?.[0]).toBe(
      "react-fine-grained-signals: an effect() callback threw; the error is contained and reported here so this flush can finish.",
    );
    dispose();
    source.value = 2;
    expect(seen).toEqual([0, 1]);
    expect(reported).toHaveBeenCalledTimes(1);
  });

  it("does not run a queued reaction after it is disposed", () => {
    const runtime = createRenderRuntime();
    const source = runtime.signal(0);
    const seen: number[] = [];
    let disposeQueued: (() => void) | undefined;
    disposeQueued = runtime.effect(() => {
      seen.push(source.value);
    });
    const disposeFirst = runtime.effect(() => {
      const value = source.value;
      if (value === 1) disposeQueued?.();
    });

    runtime.batch(() => {
      source.value = 1;
      disposeQueued?.();
    });
    source.value = 2;
    expect(seen).toEqual([0]);
    disposeFirst();
    disposeQueued();
  });

  // v0.1.x (built on Alien Signals' high-level effect) owned nested effects,
  // and Alien 3.2.1 still does: an effect created while another effect runs is
  // disposed by that owner's next run or its disposal. v0.2 keeps that
  // contract rather than leaving one more live child behind per parent run.
  it("disposes a nested effect when its owner re-runs or is disposed", () => {
    const runtime = createRenderRuntime();
    const generation = runtime.signal(0);
    const child = runtime.signal(0);
    const events: string[] = [];
    const disposeOuter = runtime.effect(() => {
      const id = generation.value;
      events.push(`outer:${id}`);
      runtime.effect(() => {
        events.push(`inner:${id}:${child.value}`);
        return () => events.push(`inner-cleanup:${id}`);
      });
      return () => events.push(`outer-cleanup:${id}`);
    });

    generation.value = 1;
    generation.value = 2;
    events.length = 0;
    child.value = 1;
    // Exactly one live child, the one created by the latest run.
    expect(events).toEqual(["inner-cleanup:2", "inner:2:1"]);

    events.length = 0;
    generation.value = 3;
    // Children go before the owner's own cleanup, as in Alien 3.2.1.
    expect(events).toEqual(["inner-cleanup:2", "outer-cleanup:2", "outer:3", "inner:3:1"]);

    events.length = 0;
    disposeOuter();
    expect(events).toEqual(["inner-cleanup:3", "outer-cleanup:3"]);
    child.value = 2;
    expect(events).toEqual(["inner-cleanup:3", "outer-cleanup:3"]);
    expect(graphNodeOf(child).subs).toBeUndefined();
  });

  it("unlinks a manually disposed nested effect from its owner", () => {
    const runtime = createRenderRuntime();
    const source = runtime.signal(0);
    const child = runtime.signal(0);
    let disposeInner: (() => void) | undefined;
    let innerRuns = 0;
    const disposeOuter = runtime.effect(() => {
      source.value;
      disposeInner = runtime.effect(() => {
        child.value;
        innerRuns += 1;
      });
    });
    const outerNode = graphNodeOf(source).subs!.sub as unknown as {
      deps: { dep: { kind: string }; nextDep: unknown } | undefined;
    };
    const ownedKinds = () => {
      const kinds: string[] = [];
      for (
        let link = outerNode.deps as { dep: { kind: string }; nextDep: unknown } | undefined;
        link;
        link = link.nextDep as typeof link
      )
        kinds.push(link.dep.kind);
      return kinds;
    };
    expect(ownedKinds()).toEqual(["source", "effect"]);

    disposeInner!();
    expect(ownedKinds()).toEqual(["source"]);
    child.value = 1;
    expect(innerRuns).toBe(1);
    // A second disposal, now through the owner, is a no-op for the child.
    disposeOuter();
    expect(graphNodeOf(child).subs).toBeUndefined();
  });

  it("disposes an effect created inside a computed when the computed re-evaluates", () => {
    const runtime = createRenderRuntime();
    const input = runtime.signal(0);
    const child = runtime.signal(0);
    const live: number[] = [];
    const derived = runtime.computed(() => {
      const id = input.value;
      runtime.effect(() => {
        child.value;
        live.push(id);
        return () => live.splice(live.indexOf(id), 1);
      });
      return id;
    });
    const stop = runtime.effect(() => {
      derived.value;
    });
    input.value = 1;
    expect(live).toEqual([1]);
    stop();
    expect(live).toEqual([]);
  });

  it("composes nested effect lifetime through returned cleanup", () => {
    const runtime = createRenderRuntime();
    const generation = runtime.signal(0);
    const child = runtime.signal(0);
    const events: string[] = [];
    const disposeOuter = runtime.effect(() => {
      const id = generation.value;
      events.push(`outer:${id}`);
      const disposeInner = runtime.effect(() => {
        const value = child.value;
        events.push(`inner:${id}:${value}`);
        return () => events.push(`cleanup:${id}`);
      });
      return disposeInner;
    });

    expect(events).toEqual(["outer:0", "inner:0:0"]);
    generation.value = 1;
    expect(events).toEqual(["outer:0", "inner:0:0", "cleanup:0", "outer:1", "inner:1:0"]);
    child.value = 1;
    expect(events.at(-1)).toBe("inner:1:1");
    expect(events.filter((event) => event === "inner:0:1")).toHaveLength(0);

    disposeOuter();
    expect(events.at(-1)).toBe("cleanup:1");
    const eventCount = events.length;
    expect(graphNodeOf(child).subs).toBeUndefined();
    child.value = 2;
    expect(events).toHaveLength(eventCount);
  });

  it("coalesces nested batches and restores depth after a thrown callback", () => {
    const runtime = createRenderRuntime();
    const left = runtime.signal(1);
    const right = runtime.signal(2);
    const total = runtime.computed(() => left.value + right.value);
    const seen: number[] = [];
    const dispose = runtime.effect(() => {
      seen.push(total.value);
    });

    runtime.batch(() => {
      left.value = 2;
      runtime.batch(() => {
        right.value = 3;
      });
      expect(seen).toEqual([3]);
    });
    expect(seen).toEqual([3, 5]);
    expect(() =>
      runtime.batch(() => {
        left.value = 4;
        throw new Error("batch failed");
      }),
    ).toThrow("batch failed");
    right.value = 4;
    expect(seen).toEqual([3, 5, 7, 8]);
    dispose();
  });

  it("compares batched final source values with Object.is", () => {
    const runtime = createRenderRuntime();
    const source = runtime.signal(0);
    const seen: number[] = [];
    const dispose = runtime.effect(() => {
      seen.push(source.value);
    });

    runtime.batch(() => {
      source.value = 1;
      expect(source.peek()).toBe(1);
      runtime.batch(() => {
        source.value = 2;
      });
      source.value = 0;
    });
    expect(seen).toEqual([0]);
    expect(renderVersionOf(source)).toBe(3);

    runtime.batch(() => {
      source.value = -0;
    });
    expect(seen).toHaveLength(2);
    expect(Object.is(seen[1], -0)).toBe(true);

    runtime.batch(() => {
      source.value = 0;
    });
    expect(seen).toHaveLength(3);
    expect(Object.is(seen[2], 0)).toBe(true);
    dispose();

    const nanRuntime = createRenderRuntime();
    const nanSource = nanRuntime.signal(Number.NaN);
    const nanSeen: number[] = [];
    const disposeNan = nanRuntime.effect(() => {
      nanSeen.push(nanSource.value);
    });
    nanRuntime.batch(() => {
      nanSource.value = 1;
      nanSource.value = Number.NaN;
    });
    expect(nanSeen).toHaveLength(1);
    expect(Number.isNaN(nanSource.peek())).toBe(true);
    expect(renderVersionOf(nanSource)).toBe(2);
    disposeNan();
  });

  it("keeps nested computed reads coherent across an intermediate batch revert", () => {
    const runtime = createRenderRuntime();
    const source = runtime.signal(0);
    const first = runtime.computed(() => source.value);
    const second = runtime.computed(() => first.value * 10);
    const revisions: number[] = [];
    expect(second.value).toBe(0);
    revisions.push(renderVersionOf(second));

    runtime.batch(() => {
      source.value = 1;
      expect(second.value).toBe(10);
      expect(second.peek()).toBe(10);
      revisions.push(renderVersionOf(second));
      source.value = 0;
    });

    expect(second.value).toBe(0);
    expect(renderVersionOf(second)).toBeGreaterThan(revisions[1]!);
    source.value = 2;
    expect(second.value).toBe(20);
  });

  it("handles writes from inside reactions without corrupting propagation", () => {
    const runtime = createRenderRuntime();
    const trigger = runtime.signal(0);
    const output = runtime.signal(0);
    const seen: number[] = [];
    const disposeWriter = runtime.effect(() => {
      const value = trigger.value;
      if (value > 0) output.value = value * 2;
    });
    const disposeReader = runtime.effect(() => {
      seen.push(output.value);
    });

    trigger.value = 1;
    expect(seen).toEqual([0, 2]);
    expect(output.value).toBe(2);
    disposeWriter();
    disposeReader();
  });

  it("supports untracked reads and restores tracking after errors", () => {
    const runtime = createRenderRuntime();
    const source = runtime.signal(1);
    const other = runtime.signal(2);
    const seen: number[] = [];
    const dispose = runtime.effect(() => {
      seen.push(source.value);
      runtime.untracked(() => other.value);
    });

    other.value = 3;
    expect(seen).toEqual([1]);
    expect(() =>
      runtime.untracked(() => {
        throw new Error("untracked failure");
      }),
    ).toThrow("untracked failure");
    source.value = 2;
    expect(seen).toEqual([1, 2]);
    dispose();
  });

  it("caches computed errors, rethrows on reads, and recovers downstream", () => {
    const runtime = createRenderRuntime();
    const shouldThrow = runtime.signal(false);
    const source = runtime.signal(2);
    const derived = runtime.computed(() => {
      if (shouldThrow.value) throw new Error("computed failed");
      return source.value * 2;
    });
    const seen: Array<number | string> = [];
    const dispose = runtime.effect(() => {
      try {
        seen.push(derived.value);
      } catch {
        seen.push("error");
      }
    });

    shouldThrow.value = true;
    expect(() => derived.value).toThrow("computed failed");
    shouldThrow.value = false;
    source.value = 3;
    expect(seen).toEqual([4, "error", 4, 6]);
    dispose();
  });

  it("recovers from a computed self-cycle after a caught cycle error", () => {
    const runtime = createRenderRuntime();
    const source = runtime.signal(0);
    let value: { readonly value: number };
    value = runtime.computed(() => {
      if (source.value === 0) {
        try {
          return value.value;
        } catch {
          return -1;
        }
      }
      return source.value;
    });

    expect(value.value).toBe(-1);
    source.value = 1;
    expect(value.value).toBe(1);
  });

  it("contains effect-body failures and continues healthy queued work", () => {
    const runtime = createRenderRuntime();
    const source = runtime.signal(0);
    const reported = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const failing = runtime.effect(() => {
      source.value;
      if (source.peek() > 0) throw new Error("effect failed");
    });
    const healthyValues: number[] = [];
    const healthy = runtime.effect(() => {
      healthyValues.push(source.value);
    });

    source.value = 1;
    expect(healthyValues).toEqual([0, 1]);
    expect(reported).toHaveBeenCalled();
    source.value = 2;
    expect(healthyValues).toEqual([0, 1, 2]);
    failing();
    healthy();
  });

  it("contains cleanup failures before rerun and during disposal", () => {
    const runtime = createRenderRuntime();
    const source = runtime.signal(0);
    const reported = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const values: number[] = [];
    const dispose = runtime.effect(() => {
      const value = source.value;
      values.push(value);
      return () => {
        throw new Error(`cleanup ${value}`);
      };
    });

    source.value = 1;
    expect(values).toEqual([0, 1]);
    expect(reported).toHaveBeenCalledTimes(1);
    dispose();
    expect(reported).toHaveBeenCalledTimes(2);
    source.value = 2;
    expect(values).toEqual([0, 1]);
  });

  it("ignores non-function effect return values instead of treating them as cleanup", () => {
    const runtime = createRenderRuntime();
    const source = runtime.signal(0);
    const reported = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const values: number[] = [];
    const dispose = runtime.effect((() => values.push(source.value)) as () => void);

    source.value = 1;
    dispose();
    expect(values).toEqual([0, 1]);
    expect(reported).not.toHaveBeenCalled();
  });

  it("keeps source and computed render revisions coherent with their subscribers", () => {
    const runtime = createRenderRuntime();
    const source = runtime.signal(1);
    const parity = runtime.computed(() => source.value % 2);

    const sourceListener = vi.fn();
    const computedListener = vi.fn();
    const disposeSource = subscribeOnRevisionChange(runtime, source, sourceListener);
    const disposeComputed = subscribeOnRevisionChange(runtime, parity, computedListener);
    const sourceVersion = renderVersionOf(source);
    const computedVersion = renderVersionOf(parity);

    source.value = 3;
    expect(sourceListener).toHaveBeenCalledTimes(1);
    expect(renderVersionOf(source)).toBe(sourceVersion + 1);
    expect(computedListener).not.toHaveBeenCalled();
    expect(renderVersionOf(parity)).toBe(computedVersion);
    source.value = 4;
    expect(computedListener).toHaveBeenCalledTimes(1);
    expect(renderVersionOf(parity)).toBe(computedVersion + 1);
    disposeSource();
    disposeComputed();
    source.value = 5;
    expect(sourceListener).toHaveBeenCalledTimes(2);
    expect(computedListener).toHaveBeenCalledTimes(1);
  });

  it("defers computed graph subscription until render commit and catches render-to-commit changes", () => {
    const runtime = createRenderRuntime();
    const source = runtime.signal(1);
    const parity = runtime.computed(() => source.value % 2);
    expect(parity.value).toBe(1);
    const renderedVersion = renderVersionOf(parity);
    const listener = vi.fn();

    source.value = 2;
    const dispose = subscribeOnRevisionChange(runtime, parity, listener);
    expect(listener).not.toHaveBeenCalled();
    // Subscribing observes the render-to-commit change: the revision moved on.
    expect(renderVersionOf(parity)).toBeGreaterThan(renderedVersion);

    source.value = 4;
    expect(listener).not.toHaveBeenCalled();
    source.value = 5;
    expect(listener).toHaveBeenCalledTimes(1);
    dispose();
  });

  it("uses monotonic computed revisions for competing and reverted render attempts", () => {
    const runtime = createRenderRuntime();
    const source = runtime.signal("A");
    const value = runtime.computed(() => source.value);
    expect(value.value).toBe("A");
    const revisionA = renderVersionOf(value);

    source.value = "B";
    expect(value.value).toBe("B");
    const revisionB = renderVersionOf(value);
    expect(revisionB).toBeGreaterThan(revisionA);

    source.value = "A";
    expect(value.value).toBe("A");
    expect(renderVersionOf(value)).toBeGreaterThan(revisionB);
    // A render that read "A" first still sees a moved revision after the revert.
    expect(renderVersionOf(value)).not.toBe(revisionA);
  });

  it("suppresses computed render revision changes when the result is Object.is-equal", () => {
    const runtime = createRenderRuntime();
    const source = runtime.signal(1);
    const parity = runtime.computed(() => source.value % 2);
    expect(parity.value).toBe(1);
    const firstVersion = renderVersionOf(parity);
    source.value = 3;
    expect(parity.value).toBe(1);
    expect(renderVersionOf(parity)).toBe(firstVersion);
  });

  it("advances computed observation revision for speculative error transitions", () => {
    const runtime = createRenderRuntime();
    const shouldThrow = runtime.signal(false);
    const source = runtime.signal(0);
    const error = new Error("rendered computed failure");
    const value = runtime.computed(() => {
      if (shouldThrow.value) throw error;
      return source.value;
    });
    expect(value.value).toBe(0);
    const initialRevision = renderVersionOf(value);
    shouldThrow.value = true;
    expect(() => value.value).toThrow(error);
    expect(renderVersionOf(value)).toBeGreaterThan(initialRevision);
  });

  it("does not subscribe abandoned speculative renders to the graph", () => {
    const runtime = createRenderRuntime();
    const source = runtime.signal(0);
    let getterCalls = 0;
    const value = runtime.computed(() => {
      getterCalls += 1;
      return source.value;
    });
    const attempt = runtime.renderAdapter.createRenderAttempt();
    runtime.renderAdapter.withRenderScope(attempt, () => {
      expect(value.value).toBe(0);
    });

    expect(graphNodeOf(source).subs).toBeUndefined();
    expect(graphNodeFrom(runtime, value).deps).toBeUndefined();
    source.value = 1;
    expect(getterCalls).toBe(1);
    expect(value.peek()).toBe(1);
    expect(getterCalls).toBe(2);
  });

  it("promotes a current speculative computed cache without reevaluation", () => {
    const runtime = createRenderRuntime();
    const source = runtime.signal(0);
    let getterCalls = 0;
    const value = runtime.computed(() => {
      getterCalls += 1;
      return { value: source.value };
    });
    const attempt = runtime.renderAdapter.createRenderAttempt();
    runtime.renderAdapter.withRenderScope(attempt, () => {
      expect(value.value).toEqual({ value: 0 });
    });
    expect(runtime.renderAdapter.promoteRenderAttempt(attempt)).toBe(true);
    // Promoted but unsubscribed: cached without linking into its source.
    expect(graphNodeFrom(runtime, value).deps).toBeUndefined();
    expect(graphNodeOf(source).subs).toBeUndefined();
    expect(getterCalls).toBe(1);
    const nextAttempt = runtime.renderAdapter.createRenderAttempt();
    runtime.renderAdapter.withRenderScope(nextAttempt, () => {
      expect(value.value).toEqual({ value: 0 });
    });
    expect(runtime.renderAdapter.promoteRenderAttempt(nextAttempt)).toBe(true);
    expect(getterCalls).toBe(1);
    const seen: unknown[] = [];
    const unsubscribe = runtime.renderAdapter.subscribeReadables([value], () => seen.push(value.peek()));
    // Subscribing links the promoted value as it is, without re-running.
    expect(graphNodeFrom(runtime, value).deps?.dep).toBe(graphNodeOf(source));
    expect(getterCalls).toBe(1);
    source.value = 1;
    expect(seen).toEqual([{ value: 1 }]);
    expect(getterCalls).toBe(2);
    unsubscribe();
    expect(graphNodeFrom(runtime, value).deps).toBeUndefined();
    expect(graphNodeOf(source).subs).toBeUndefined();
  });

  it("keeps local source and computed reads on the direct graph path", () => {
    const runtime = createRenderRuntime();
    const source = runtime.signal(2);
    const derived = runtime.computed(() => source.value * 2);
    const seen: number[] = [];
    const dispose = runtime.effect(() => {
      seen.push(derived.value);
    });

    expect(seen).toEqual([4]);
    expect(graphNodeOf(source).subs?.sub.kind).toBe("computed");
    expect(graphNodeOf(derived).deps?.dep.kind).toBe("source");
    expect(graphNodeOf(derived).subs?.sub.kind).toBe("effect");
    source.value = 3;
    expect(seen).toEqual([4, 6]);
    dispose();
  });

  it("bounds synchronous two-runtime and three-runtime feedback loops", () => {
    const a = createRenderRuntime();
    const b = createRenderRuntime();
    const aValue = a.signal(0);
    const bValue = b.signal(0);
    const aSeen: number[] = [];
    const bSeen: number[] = [];
    const disposeA = a.effect(() => {
      const value = aValue.value;
      aSeen.push(value);
      if (value === 0) bValue.value = 1;
    });
    const disposeB = b.effect(() => {
      const value = bValue.value;
      bSeen.push(value);
      if (value === 1) aValue.value = 1;
    });
    expect(aSeen).toEqual([0, 1]);
    expect(bSeen).toEqual([1]);
    disposeA();
    disposeB();

    const c = createRenderRuntime();
    const threeA = a.signal(0);
    const threeB = b.signal(0);
    const threeC = c.signal(0);
    const threeRuns: [number, number, number] = [0, 0, 0];
    const stopA = a.effect(() => {
      const value = threeA.value;
      threeRuns[0] += 1;
      if (value === 0) threeB.value = 1;
    });
    const stopB = b.effect(() => {
      const value = threeB.value;
      threeRuns[1] += 1;
      if (value === 1) threeC.value = 1;
    });
    const stopC = c.effect(() => {
      const value = threeC.value;
      threeRuns[2] += 1;
      if (value === 1) threeA.value = 1;
    });
    expect(threeRuns).toEqual([2, 1, 1]);
    stopA();
    stopB();
    stopC();
  });
});
