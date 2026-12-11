import { afterEach, describe, expect, it } from "vitest";
import { batch, deepCollectionSignal, deepSignal, effect, isSignal, signal } from "../src/index.js";
import { inspectDeepSignalMetadata } from "../src/core/deep-signal.js";
import { coreRuntime } from "../src/core/core-runtime.js";
import { createAlienDerivedRenderAdapter } from "../src/core/render-runtime.mjs";

/** Reads the internal per-key metadata a deep proxy is retaining. */
function metadataOf(value: object) {
  const metadata = inspectDeepSignalMetadata(value);
  if (metadata === undefined) throw new Error("no deep-signal metadata for this value");
  return metadata;
}

// Spelled out rather than imported: the literal string is the cross-instance
// wire format, so a second copy of the package can only agree by matching it.
const SIGNAL_BRAND = Symbol.for("react-fine-grained-signals.brand");

/** Produces what a signal from a second copy of this package looks like here. */
function brandForeign<T extends object>(value: T): T {
  Object.defineProperty(value, SIGNAL_BRAND, {
    value: true,
    enumerable: false,
    writable: false,
    configurable: false,
  });
  return value;
}

describe("deepSignal", () => {
  const disposers: Array<() => void> = [];

  afterEach(() => {
    while (disposers.length > 0) disposers.pop()?.();
  });

  it("tracks exact nested keys without notifying a sibling reader", () => {
    const state = deepSignal({
      user: { name: "Ada", age: 36 },
    });
    const names: string[] = [];
    let ageRuns = 0;

    disposers.push(
      effect(() => {
        names.push(state.value.user.name);
      }),
    );
    disposers.push(
      effect(() => {
        state.value.user.age;
        ageRuns++;
      }),
    );

    expect(names).toEqual(["Ada"]);
    expect(ageRuns).toBe(1);
    state.value.user.name = "Grace";
    expect(names).toEqual(["Ada", "Grace"]);
    expect(ageRuns).toBe(1);

    state.value.user.age = 37;
    expect(names).toEqual(["Ada", "Grace"]);
    expect(ageRuns).toBe(2);
  });

  it("does not track deep-signal property notifications as reads of the writer", () => {
    const state = deepSignal({ a: 1, b: 0 });
    let writerRuns = 0;
    disposers.push(
      effect(() => {
        state.value.b;
      }),
    );
    disposers.push(
      effect(() => {
        writerRuns += 1;
        state.value.b = state.value.a * 2;
      }),
    );

    expect(state.value.b).toBe(2);
    expect(writerRuns).toBe(1);

    state.value.b = 100;
    expect(state.value.b).toBe(100);
    expect(writerRuns).toBe(1);

    // Explicit reads on the RHS remain tracked and continue to update the
    // destination when their source changes.
    state.value.a = 3;
    expect(state.value.b).toBe(6);
    expect(writerRuns).toBe(2);
  });

  it("keeps deep writes untracked across delete, iteration, array length, and nested effects", () => {
    const state = deepSignal<{
      trigger: number;
      target: number;
      nested: number;
      removable?: boolean;
      list: number[];
    }>({
      trigger: 0,
      target: 0,
      nested: 0,
      removable: true,
      list: [0, 1, 2],
    });
    let writerRuns = 0;
    const seenKeys: string[][] = [];
    const seenLengths: number[] = [];
    disposers.push(
      effect(() => {
        writerRuns += 1;
        const trigger = state.value.trigger;
        state.value.target = trigger;
        if (trigger > 0) delete state.value.removable;
        state.value.list.length = trigger;
      }),
    );
    // Separate subscribers prove notification delivery still happens after
    // the writer's untracked mutation scope has ended.
    disposers.push(
      effect(() => {
        seenKeys.push(Object.keys(state.value));
      }),
    );
    disposers.push(
      effect(() => {
        seenLengths.push(state.value.list.length);
      }),
    );
    disposers.push(
      effect(() => {
        if (state.value.target === 1) state.value.nested = 10;
      }),
    );

    state.value.trigger = 1;
    expect(writerRuns).toBe(2);
    expect(state.value.target).toBe(1);
    expect(state.value.nested).toBe(10);
    expect(state.value.removable).toBeUndefined();
    expect(state.value.list.length).toBe(1);
    expect(seenKeys.at(-1)).not.toContain("removable");
    expect(seenLengths.at(-1)).toBe(1);

    // These writes touch only values the writer assigned or deleted. They
    // must not make the writer depend on its own set/delete/iteration/length
    // notifications.
    state.value.target = 99;
    state.value.removable = true;
    state.value.list.length = 2;
    expect(writerRuns).toBe(2);
    expect(state.value.target).toBe(99);
    expect(state.value.removable).toBe(true);
    expect(state.value.list.length).toBe(2);
  });

  it("restores tracking after a failed deep write inside an effect", () => {
    const state = deepSignal({ trigger: 0, value: 0 });
    const invalid = Object.preventExtensions({ nested: 1 });
    let runs = 0;
    disposers.push(
      effect(() => {
        runs += 1;
        const trigger = state.value.trigger;
        try {
          (state.value as { invalid?: object }).invalid = invalid;
        } catch {
          // Validation rejects the write before mutation notifications run.
        }
        state.value.value = trigger;
      }),
    );

    expect(runs).toBe(1);
    state.value.trigger = 1;
    expect(runs).toBe(2);
    expect(state.value.value).toBe(1);
  });

  it("reconnects nested readers after their parent is replaced", () => {
    const state = deepSignal({ user: { name: "Ada" } });
    const values: string[] = [];

    disposers.push(
      effect(() => {
        values.push(state.value.user.name);
      }),
    );
    state.value.user = { name: "Grace" };
    state.value.user.name = "Lin";

    expect(values).toEqual(["Ada", "Grace", "Lin"]);
  });

  it("preserves Object.is semantics for nested writes", () => {
    const state = deepSignal({ value: 0, nan: Number.NaN });
    const zeroes: number[] = [];
    let nanRuns = 0;

    disposers.push(
      effect(() => {
        zeroes.push(state.value.value);
      }),
    );
    disposers.push(
      effect(() => {
        state.value.nan;
        nanRuns++;
      }),
    );

    state.value.value = 0;
    state.value.value = -0;
    state.value.nan = Number.NaN;

    expect(zeroes).toHaveLength(2);
    expect(Object.is(zeroes[1], -0)).toBe(true);
    expect(nanRuns).toBe(1);
  });

  it("tracks additions, deletions, key enumeration, and the in operator", () => {
    const state = deepSignal<Record<string, number>>({});
    const snapshots: Array<{ value: number | undefined; keys: string[]; hasCount: boolean }> = [];

    disposers.push(
      effect(() => {
        snapshots.push({
          value: state.value.count,
          keys: Object.keys(state.value),
          hasCount: "count" in state.value,
        });
      }),
    );
    state.value.count = 1;
    delete state.value.count;

    expect(snapshots).toEqual([
      { value: undefined, keys: [], hasCount: false },
      { value: 1, keys: ["count"], hasCount: true },
      { value: undefined, keys: [], hasCount: false },
    ]);
  });

  it("tracks array indices and length across mutators and batches writes", () => {
    const state = deepSignal({ items: ["first"] });
    const snapshots: string[] = [];

    disposers.push(
      effect(() => {
        snapshots.push(`${state.value.items.length}:${state.value.items[1] ?? ""}`);
      }),
    );
    state.value.items.push("second");
    state.value.items.splice(0, 1, "replacement");
    state.value.items.pop();
    batch(() => {
      state.value.items.push("batched-one");
      state.value.items.push("batched-two");
    });

    expect(snapshots).toEqual(["1:", "2:second", "1:", "3:batched-one"]);
  });

  it("notifies tracked array indices when length truncates them", () => {
    const state = deepSignal({ items: ["first", "second"] });
    const secondItems: Array<string | undefined> = [];

    disposers.push(
      effect(() => {
        secondItems.push(state.value.items[1]);
      }),
    );
    state.value.items.length = 1;

    expect(secondItems).toEqual(["second", undefined]);
  });

  it("notifies only tracked truncated array indices when sparse subscriptions outnumber removed slots", () => {
    const state = deepSignal({ items: Array.from({ length: 100 }, (_, index) => `item-${index}`) });
    const values: Array<string | undefined> = [];
    const existence: boolean[] = [];
    const kept: Array<string | undefined> = [];

    // The range removed by this length change is much larger than the number
    // of observed indices. This exercises the sparse-index path and verifies
    // both value reads and `in` checks remain subscribed after truncation, and
    // that an observed index below the new length is left alone.
    disposers.push(
      effect(() => {
        kept.push(state.value.items[10]);
      }),
    );
    disposers.push(
      effect(() => {
        values.push(state.value.items[90]);
      }),
    );
    disposers.push(
      effect(() => {
        existence.push(92 in state.value.items);
      }),
    );

    state.value.items.length = 50;

    expect(values).toEqual(["item-90", undefined]);
    expect(existence).toEqual([true, false]);
    expect(kept).toEqual(["item-10"]);

    state.value.items[90] = "restored";
    state.value.items[92] = "restored existence";
    expect(values).toEqual(["item-90", undefined, "restored"]);
    expect(existence).toEqual([true, false, true]);
  });

  it("preserves aliases and cycles while changes remain reactive", () => {
    const shared = { count: 1 };
    type Cyclic = { self?: Cyclic; shared: typeof shared };
    const cyclic: Cyclic = { shared };
    cyclic.self = cyclic;
    const state = deepSignal({ left: shared, right: shared, cyclic });
    const counts: number[] = [];

    expect(state.value.left).toBe(state.value.right);
    expect(state.value.cyclic).toBe(state.value.cyclic.self);
    disposers.push(
      effect(() => {
        counts.push(state.value.left.count);
      }),
    );
    state.value.right.count = 2;

    expect(counts).toEqual([1, 2]);
  });

  it("never stores deep proxies in the raw tree", () => {
    const state = deepSignal({
      source: { count: 1 },
      wrapped: undefined as { source: { count: number }; self?: unknown } | undefined,
    });
    const wrapped: { source: { count: number }; self?: unknown } = {
      source: state.value.source,
    };
    wrapped.self = wrapped;

    state.value.wrapped = wrapped;

    expect(state.peek().wrapped?.source).toBe(state.peek().source);
    expect(state.peek().wrapped?.self).toBe(state.peek().wrapped);
    expect(() => structuredClone(state.peek())).not.toThrow();

    let runs = 0;
    disposers.push(
      effect(() => {
        state.value.source;
        runs++;
      }),
    );
    // Intentional self-assignment: verifies an equal value doesn't re-notify.
    // oxlint-disable-next-line no-self-assign
    state.value.source = state.value.source;
    expect(runs).toBe(1);
  });

  it("stores opaque values holding a deep proxy as given", () => {
    class Box {
      ref: unknown;

      constructor(ref: unknown) {
        this.ref = ref;
      }
    }
    const state = deepSignal({
      source: { count: 1 },
      box: undefined as Box | undefined,
      date: undefined as Date | undefined,
      callback: undefined as ((() => void) & { ref?: unknown }) | undefined,
      carrier: undefined as { opaque: Box } | undefined,
    });
    const source = state.value.source;
    const date = Object.assign(new Date(), { ref: source });
    const callback = Object.assign(() => undefined, { ref: source });

    const box = new Box(source);
    const carrierBox = new Box(source);
    state.value.box = box;
    state.value.date = date;
    state.value.callback = callback;
    state.value.carrier = { opaque: carrierBox };

    // Opaque values keep exactly what was put in them, proxies included, and
    // are never proxied themselves.
    expect(state.peek().box).toBe(box);
    expect(state.value.box).toBe(box);
    expect(state.value.box?.ref).toBe(source);
    expect(state.value.date).toBe(date);
    expect(state.value.callback).toBe(callback);
    expect(state.value.carrier?.opaque).toBe(carrierBox);
    expect(state.peek().carrier?.opaque.ref).toBe(source);
    // The proxy inside is not cloneable.
    expect(() => structuredClone(state.peek())).toThrow();
  });

  it("does not rescan a direct deep proxy assignment", () => {
    let ownKeyReads = 0;
    const nested = new Proxy(
      { items: Array.from({ length: 4_000 }, (_, index) => ({ index })) },
      {
        ownKeys(target) {
          ownKeyReads++;
          return Reflect.ownKeys(target);
        },
      },
    );
    const state = deepSignal({ nested });
    const direct = state.value.nested;
    ownKeyReads = 0;

    state.value.nested = direct;

    expect(ownKeyReads).toBe(0);
  });

  it("does not rescan a known deep subtree inside a new carrier", () => {
    let ownKeyReads = 0;
    const nested = new Proxy(
      { items: Array.from({ length: 4_000 }, (_, index) => ({ index })) },
      {
        ownKeys(target) {
          ownKeyReads++;
          return Reflect.ownKeys(target);
        },
      },
    );
    const state = deepSignal({ nested, carrier: undefined as { inner: typeof nested } | undefined });
    const direct = state.value.nested;
    ownKeyReads = 0;

    state.value.carrier = { inner: direct };

    expect(ownKeyReads).toBe(0);
    expect(state.peek().carrier?.inner).toBe(state.peek().nested);
  });

  it("does not rescan a deep graph when reading value", () => {
    let ownKeyReads = 0;
    const raw = new Proxy(
      { items: Array.from({ length: 4_000 }, (_, index) => ({ index })) },
      {
        ownKeys(target) {
          ownKeyReads++;
          return Reflect.ownKeys(target);
        },
      },
    );
    const state = deepSignal(raw);
    ownKeyReads = 0;

    for (let index = 0; index < 2_000; index++) state.value;

    expect(ownKeyReads).toBe(0);
  });

  it("accepts very deep graphs without recursive traversal", () => {
    type Node = { child?: Node; value?: number };
    const root: Node = {};
    let current = root;
    for (let depth = 0; depth < 20_000; depth++) {
      current.child = {};
      current = current.child;
    }
    current.value = 1;

    const state = deepSignal(root);
    let nested = state.value;
    for (let depth = 0; depth < 20_000; depth++) nested = nested.child as Node;

    expect(nested.value).toBe(1);
  });

  it("preserves carrier aliases while removing contained proxies", () => {
    const state = deepSignal({
      source: { count: 1 },
      left: undefined as { source: { count: number } } | undefined,
      right: undefined as { source: { count: number } } | undefined,
    });
    const carrier = { source: state.value.source };

    state.value.left = carrier;
    state.value.right = carrier;

    expect(state.peek().left).toBe(state.peek().right);
    expect(state.peek().left?.source).toBe(state.peek().source);
    expect(() => structuredClone(state.peek())).not.toThrow();

    carrier.source = { count: 2 };
    state.value.right = carrier;
    expect(state.peek().right).not.toBe(state.peek().left);
    expect(state.peek().left?.source).toBe(state.peek().source);
    expect(state.peek().right?.source.count).toBe(2);
  });

  it("notifies every deep signal that shares a raw object", () => {
    const shared = { count: 1 };
    const left = deepSignal({ shared });
    const right = deepSignal({ shared });
    const leftValues: number[] = [];
    const rightValues: number[] = [];

    disposers.push(
      effect(() => {
        leftValues.push(left.value.shared.count);
      }),
    );
    disposers.push(
      effect(() => {
        rightValues.push(right.value.shared.count);
      }),
    );

    left.value.shared.count = 2;

    expect(left.value.shared).toBe(right.value.shared);
    expect(leftValues).toEqual([1, 2]);
    expect(rightValues).toEqual([1, 2]);
  });

  it("is a signal and keeps deep reactivity after root replacement", () => {
    const state = deepSignal({ user: { name: "Ada" } });
    const values: string[] = [];

    expect(isSignal(state)).toBe(true);
    disposers.push(
      effect(() => {
        values.push(state.value.user.name);
      }),
    );
    state.value = { user: { name: "Grace" } };
    state.value.user.name = "Lin";

    expect(values).toEqual(["Ada", "Grace", "Lin"]);
  });

  it("keeps non-plain nested values opaque", () => {
    class Box {
      constructor(readonly value: number) {}
    }
    const box = new Box(1);
    const map = new Map([["value", 1]]);
    const nestedSignal = deepSignal({ value: 1 });
    const state = deepSignal({ box, map, nestedSignal });

    expect(state.value.box).toBe(box);
    expect(state.value.map).toBe(map);
    expect(state.peek().map).toBe(map);
    expect(state.value.nestedSignal).toBe(nestedSignal);
  });

  describe("Map, Set, WeakMap and WeakSet without collection support", () => {
    it("keeps nested collections as untracked values with their own identity", () => {
      const map = new Map([["a", 1]]);
      const set = new Set([1]);
      const weakMap = new WeakMap<object, number>();
      const weakSet = new WeakSet<object>();
      const state = deepSignal({ map, set, weakMap, weakSet, list: [map] });

      expect(state.value.map).toBe(map);
      expect(state.value.set).toBe(set);
      expect(state.value.weakMap).toBe(weakMap);
      expect(state.value.weakSet).toBe(weakSet);
      expect(state.value.list[0]).toBe(map);
    });

    it("does not notify when a nested collection's contents change", () => {
      const state = deepSignal({ tags: new Set(["a"]), counts: new Map([["a", 1]]) });
      const seen: Array<[number, number]> = [];
      const stop = effect(() => {
        seen.push([state.value.tags.size, state.value.counts.size]);
      });

      state.value.tags.add("b");
      state.value.counts.set("b", 2);
      expect(seen).toEqual([[1, 1]]);
      expect(state.value.tags.has("b")).toBe(true);
      stop();
    });

    it("notifies when a nested collection is replaced", () => {
      const state = deepSignal({ tags: new Set(["a"]) });
      const seen: number[] = [];
      const stop = effect(() => {
        seen.push(state.value.tags.size);
      });

      state.value.tags = new Set(["a", "b"]);
      expect(seen).toEqual([1, 2]);
      stop();
    });

    it.each([
      ["Map", () => new Map()],
      ["Set", () => new Set()],
      ["WeakMap", () => new WeakMap()],
      ["WeakSet", () => new WeakSet()],
    ])("rejects a %s root and points to deepCollectionSignal", (_name, create) => {
      expect(() => deepSignal(create() as object)).toThrow(/use deepCollectionSignal\(\) for a collection root/);
      const state = deepSignal({ value: 1 }) as unknown as { value: unknown };
      expect(() => {
        state.value = create();
      }).toThrow(/use deepCollectionSignal\(\)/);
    });

    it("keeps a deep proxy inside a nested collection as given", () => {
      const inner = deepSignal({ nested: { value: 1 } });
      const nested = inner.value.nested;
      const map = new Map([["k", nested]]);
      const set = new Set([nested]);
      const state = deepSignal({ map, set });
      expect(state.value.map).toBe(map);
      expect(state.value.set).toBe(set);
      expect(state.value.set.has(nested)).toBe(true);
      expect(state.value.map.get("k")).toBe(nested);
    });
  });

  describe("sharing state with deepCollectionSignal", () => {
    it("throws when one plain object is wrapped by both kinds of signal", () => {
      const shared = { count: 1 };
      const plain = deepSignal(shared);
      expect(plain.value.count).toBe(1);
      expect(() => deepCollectionSignal(shared)).toThrow(/cannot share the same plain object or array/);
    });

    it("throws when a proxy of one kind is assigned into the other", () => {
      const collections = deepCollectionSignal({ child: { count: 1 } });
      const plain = deepSignal({ slot: undefined as unknown });
      expect(() => {
        plain.value.slot = collections.value.child;
      }).toThrow(/cannot share the same plain object or array/);
    });

    it("rejects a mode mismatch where the value is assigned, not at a later read", () => {
      const collections = deepCollectionSignal({ child: { count: 1 } });
      const plain = deepSignal({ slot: undefined as unknown });
      const mismatch = /cannot share the same plain object or array/;
      // Inside a carrier object.
      expect(() => {
        plain.value.slot = { inner: collections.value.child };
      }).toThrow(mismatch);
      // A raw object that peek() handed out.
      expect(() => {
        plain.value.slot = collections.peek().child;
      }).toThrow(mismatch);
      // A root replacement.
      const other = deepSignal({ child: undefined as unknown });
      expect(() => {
        (other as unknown as { value: unknown }).value = collections.peek();
      }).toThrow(mismatch);
      // The failed assignments left the plain state untouched.
      expect(plain.value.slot).toBeUndefined();
    });

    it("does not reuse a carrier copy made for the other kind of signal", () => {
      const first = deepSignal({ child: { count: 1 } });
      const carrier = { inner: first.value.child };
      const second = deepSignal({ slot: undefined as unknown });
      second.value.slot = carrier;
      const collections = deepCollectionSignal({ slot: undefined as unknown });
      expect(() => {
        collections.value.slot = carrier;
      }).toThrow(/cannot share the same plain object or array/);
    });

    it("shares a raw Map by identity: untracked in deepSignal, reactive in deepCollectionSignal", () => {
      const map = new Map([["a", 1]]);
      const plain = deepSignal({ map });
      const collections = deepCollectionSignal({ map });
      expect(plain.value.map).toBe(map);
      expect(collections.value.map).not.toBe(map);
      expect(collections.value.map.get("a")).toBe(1);

      const seen: Array<number | undefined> = [];
      const stop = effect(() => {
        seen.push(collections.value.map.get("a"));
      });
      collections.value.map.set("a", 2);
      expect(seen).toEqual([1, 2]);
      // The same raw Map is visible through the plain signal, with no notification of its own.
      expect(plain.value.map.get("a")).toBe(2);
      stop();
    });

    it("keeps separate signals of the same kind independent", () => {
      const a = deepCollectionSignal({ items: new Set([1]) });
      const b = deepCollectionSignal({ items: new Set([1]) });
      const seen: number[] = [];
      const stop = effect(() => {
        seen.push(a.value.items.size);
      });
      b.value.items.add(2);
      expect(seen).toEqual([1]);
      a.value.items.add(2);
      expect(seen).toEqual([1, 2]);
      stop();
    });
  });

  it("does not let deep state answer the signal identity probe", () => {
    const state = deepSignal({ user: { name: "Ada" }, tags: ["a"] });

    expect(isSignal(state)).toBe(true);
    expect(isSignal(state.value)).toBe(false);
    expect(isSignal(state.value.user)).toBe(false);
    expect(isSignal(state.value.tags)).toBe(false);
    expect(Object.getOwnPropertySymbols(state.value)).toEqual([]);
    expect((state.value.user as unknown as Record<symbol, unknown>)[SIGNAL_BRAND]).toBeUndefined();
  });

  it("rejects branding deep state as a signal", () => {
    const state = deepSignal({ user: { name: "Ada" } });
    const user = state.value.user as unknown as Record<symbol, unknown>;

    expect(() => {
      user[SIGNAL_BRAND] = true;
    }).toThrow(TypeError);
    expect(isSignal(state.value.user)).toBe(false);
    expect(Object.getOwnPropertySymbols(state.peek().user)).toEqual([]);
  });

  it("rejects prototype mutation through deep state", () => {
    const state = deepSignal({ user: { name: "Ada" } });
    const user = state.value.user as unknown as Record<string, unknown>;

    expect(() => {
      user.__proto__ = { polluted: true };
    }).toThrow(TypeError);
    expect((state.value.user as unknown as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.getPrototypeOf(state.peek().user)).toBe(Object.prototype);
  });

  it("keeps proxy invariants when a raw reference brands state behind its back", () => {
    const raw = { name: "Ada", peek: () => "Ada" };
    const state = deepSignal({ user: raw });
    const userProxy = state.value.user;

    brandForeign(raw);

    // The brand is now a non-configurable own value of the proxy target, so the
    // proxy has to report it rather than hide it and trip an invariant.
    expect((userProxy as unknown as Record<symbol, unknown>)[SIGNAL_BRAND]).toBe(true);
    // And the raw object now carries a brand this copy did not create, which
    // is what a signal from another loaded copy looks like.
    expect(() => isSignal(userProxy)).toThrow(/Multiple copies/);
    expect(() => state.value.user).toThrow(/Multiple copies/);
  });

  it("does not collect nested dependencies through peek", () => {
    const state = deepSignal({ user: { name: "Ada" } });
    let runs = 0;

    disposers.push(
      effect(() => {
        state.peek().user.name;
        runs++;
      }),
    );
    state.value.user.name = "Grace";
    state.value = { user: { name: "Lin" } };

    expect(runs).toBe(1);
  });

  it("rejects roots that cannot be represented as deep state", () => {
    expect(() => deepSignal(null as never)).toThrow();
    expect(() => deepSignal(1 as never)).toThrow();
    expect(() => deepSignal((() => undefined) as never)).toThrow();
    expect(() => deepSignal(Object.freeze({ value: 1 }))).toThrow();
    expect(() => deepSignal(brandForeign({ value: 1, peek: () => 1 }))).toThrow();

    expect(() => deepSignal({ nested: Object.freeze({ value: 1 }) })).toThrow();

    const nestedFrozen = deepSignal({ nested: { value: 1 } });
    expect(() => {
      nestedFrozen.value.nested = Object.freeze({ value: 2 }) as never;
    }).toThrow();
    expect(nestedFrozen.peek().nested.value).toBe(1);
  });

  it("rejects descriptor, accessor, and extensibility mutations", () => {
    const accessorState = {
      get value() {
        return 1;
      },
    };
    expect(() => deepSignal(accessorState)).toThrow();

    const state = deepSignal({ value: 1 });
    expect(() => Object.defineProperty(state.value, "other", { value: 2 })).toThrow();
    expect(() => Object.freeze(state.value)).toThrow();
    expect(() => Object.setPrototypeOf(state.value, null)).toThrow();
    expect(state.value.value).toBe(1);
    state.value.value = 2;
    expect(state.value.value).toBe(2);
  });

  it("rejects accessor-bearing assignments without changing state", () => {
    const state = deepSignal<{
      nested: { value: number };
    }>({ nested: { value: 1 } });
    const accessor = Object.defineProperty({}, "value", {
      configurable: true,
      enumerable: true,
      get: () => 2,
    }) as { value: number };

    expect(() => {
      state.value.nested = accessor;
    }).toThrow(TypeError);
    expect(state.peek().nested.value).toBe(1);

    expect(() => {
      state.value = { nested: accessor };
    }).toThrow(TypeError);
    expect(state.peek().nested.value).toBe(1);

    const accessorRoot = Object.defineProperty({}, "nested", {
      configurable: true,
      enumerable: true,
      get: () => ({ value: 2 }),
    }) as { nested: { value: number } };
    expect(() => {
      state.value = accessorRoot;
    }).toThrow(TypeError);
    expect(state.peek().nested.value).toBe(1);

    const deeplyInvalid = {
      nested: {
        valid: { value: 2 },
        invalid: Object.preventExtensions({ value: 3 }),
      },
    };
    expect(() => {
      state.value = deeplyInvalid as never;
    }).toThrow(TypeError);
    expect(state.peek().nested.value).toBe(1);
  });

  it("does not mint version signals for inherited prototype members", () => {
    const state = deepSignal({ list: ["a", "b", "c"], label: "x" });

    disposers.push(
      effect(() => {
        state.value.list.map((entry) => entry.toUpperCase());
        state.value.list.includes("a");
        "map" in state.value.list;
        String(state.value.label);
      }),
    );

    const list = metadataOf(state.value.list);
    // Only real data keys: the indices the read touched, plus `length`.
    expect(new Set(list.properties)).toEqual(new Set(["0", "1", "2", "length"]));
    expect(list.properties).not.toContain("map");
    expect(list.properties).not.toContain("includes");
    expect(list.properties).not.toContain(Symbol.iterator);
    expect(list.existence).not.toContain("map");

    // A key that shadows a prototype member as real own data stays reactive.
    const shadowing = deepSignal({ map: 1 });
    const seen: number[] = [];
    disposers.push(
      effect(() => {
        seen.push(shadowing.value.map);
      }),
    );
    expect(metadataOf(shadowing.value).properties).toContain("map");
    shadowing.value.map = 2;
    expect(seen).toEqual([1, 2]);
  });

  it("prunes per-key metadata for removed keys once nothing subscribes", () => {
    const state = deepSignal({
      list: Array.from({ length: 40 }, (_, index) => `row-${index}`),
      removable: "here" as string | undefined,
    });

    const dispose = effect(() => {
      for (const entry of state.value.list) String(entry);
      "removable" in state.value;
      String(state.value.removable);
    });

    const before = metadataOf(state.value.list);
    expect(before.properties.filter((key) => key !== "length")).toEqual(
      Array.from({ length: 40 }, (_, index) => String(index)),
    );
    expect(before.properties).toHaveLength(41);

    // With the subscriber gone, the version signals for keys that no longer
    // exist are garbage. Pre-fix they were retained for the life of the proxy.
    dispose();
    state.value.list.length = 0;

    const afterTruncation = metadataOf(state.value.list);
    expect(afterTruncation.properties).toEqual(["length"]);
    expect(afterTruncation.existence).toEqual([]);

    const rootBefore = metadataOf(state.value);
    expect(rootBefore.properties).toContain("removable");
    expect(rootBefore.existence).toContain("removable");
    delete (state.value as { removable?: string }).removable;
    const rootAfter = metadataOf(state.value);
    expect(rootAfter.properties).not.toContain("removable");
    expect(rootAfter.existence).not.toContain("removable");
  });

  it("keeps a removed key's version signal while a subscriber still reads it", () => {
    const state = deepSignal({ list: ["a", "b", "c"] });
    const seen: Array<string | undefined> = [];

    // This subscriber keeps reading index 2 even after it is truncated away,
    // so its version signal must survive — dropping it would strand the
    // effect on a version signal the property map no longer reaches.
    disposers.push(
      effect(() => {
        seen.push(state.value.list[2]);
      }),
    );
    expect(seen).toEqual(["c"]);

    state.value.list.length = 2;
    expect(seen).toEqual(["c", undefined]);
    expect(metadataOf(state.value.list).properties).toContain("2");

    // Still wired up: restoring the index notifies the same subscriber.
    state.value.list[2] = "c2";
    expect(seen).toEqual(["c", undefined, "c2"]);
  });

  it("reclaims read-only missing-property metadata after dependency switches and preserves add/delete/re-add tracking", async () => {
    const state = deepSignal<Record<string, number>>({});
    const selected = signal("missing-0");
    const seen: Array<[boolean, boolean, number | undefined]> = [];
    const dispose = effect(() => {
      const key = selected.value;
      seen.push([key in state.value, Object.hasOwn(state.value, key), state.value[key]]);
    });
    disposers.push(dispose);

    for (let index = 1; index < 300; index += 1) selected.value = `missing-${index}`;
    for (let turn = 0; turn < 5; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));

    const currentKey = `missing-${seen.length - 1}`;
    expect(seen.at(-1)).toEqual([false, false, undefined]);
    expect(metadataOf(state.value).properties).toEqual([currentKey]);
    expect(metadataOf(state.value).existence).toEqual([currentKey]);

    state.value[currentKey] = 1;
    expect(seen.at(-1)).toEqual([true, true, 1]);
    state.value[currentKey] = 2;
    expect(seen.at(-1)).toEqual([true, true, 2]);
    delete state.value[currentKey];
    expect(seen.at(-1)).toEqual([false, false, undefined]);
    state.value[currentKey] = 3;
    expect(seen.at(-1)).toEqual([true, true, 3]);

    delete state.value[currentKey];
    selected.value = "cleanup-trigger";
    dispose();
    disposers.splice(disposers.indexOf(dispose), 1);
    for (let turn = 0; turn < 3; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    expect(metadataOf(state.value).properties).toEqual([]);
    expect(metadataOf(state.value).existence).toEqual([]);
  });

  it("reclaims the final missing-property key after its subscriber disposes without further activity", async () => {
    const state = deepSignal<Record<string, number>>({});
    const dispose = effect(() => {
      void ("final-key" in state.value);
      void Object.hasOwn(state.value, "final-key");
      void state.value["final-key"];
    });

    // Drain the scheduled sweep while all three dependencies remain linked.
    for (let turn = 0; turn < 5; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    expect(metadataOf(state.value).properties).toEqual(["final-key"]);
    expect(metadataOf(state.value).existence).toEqual(["final-key"]);

    // Unlinking does not itself notify the deep-signal metadata owner.
    dispose();
    for (let turn = 0; turn < 5; turn += 1) await new Promise((resolve) => setTimeout(resolve, 0));
    expect(metadataOf(state.value).properties).toEqual([]);
    expect(metadataOf(state.value).existence).toEqual([]);
  });

  it("invalidates an uncommitted render before reclaiming missing-property metadata", async () => {
    const state = deepSignal<Record<string, number>>({});
    const render = coreRuntime.initializeRenderAdapter(createAlienDerivedRenderAdapter);
    const attempt = render.createRenderAttempt();
    render.withRenderScope(attempt, () => {
      void state.value.pending;
    });

    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(metadataOf(state.value).properties).toEqual([]);
    expect(render.settleRenderAttempt(attempt)).toBe(false);
  });

  it("keeps a sparse carrier's identity across repeated assignment", () => {
    const state = deepSignal({
      source: { count: 1 },
      left: undefined as unknown[] | undefined,
      right: undefined as unknown[] | undefined,
    });

    // A carrier containing one of our proxies must be copied before storage;
    // pre-fix that copy densified the array (`Array.from({ length })`), so the
    // clone had more own keys than its source and the cache could never match
    // it again — every re-assignment produced a new identity.
    const carrier: unknown[] = [];
    carrier[3] = state.value.source;

    state.value.left = carrier;
    state.value.right = carrier;

    expect(state.peek().left).toBe(state.peek().right);
    expect(state.peek().left?.[3]).toBe(state.peek().source);
    // Holes stay holes rather than becoming own `undefined` properties.
    expect(Object.hasOwn(state.peek().left as object, "0")).toBe(false);
    expect(Reflect.ownKeys(state.peek().left as object)).toEqual(["3", "length"]);
    expect((state.peek().left as unknown[]).length).toBe(4);
  });

  it("tracks and wraps values read through getOwnPropertyDescriptor", () => {
    const state = deepSignal({ nested: { count: 1 }, list: [1] });
    const counts: number[] = [];

    // Pre-fix there was no `getOwnPropertyDescriptor` trap, so the descriptor
    // carried the raw nested object: this read subscribed to nothing and the
    // effect never re-ran, while `get`, spread, `Object.entries` and
    // `JSON.stringify` all wrapped and tracked the very same property.
    disposers.push(
      effect(() => {
        const descriptor = Object.getOwnPropertyDescriptor(state.value, "nested") as PropertyDescriptor;
        counts.push((descriptor.value as { count: number }).count);
      }),
    );
    expect(counts).toEqual([1]);

    state.value.nested.count = 2;
    expect(counts).toEqual([1, 2]);

    const descriptor = Object.getOwnPropertyDescriptor(state.value, "nested");
    expect(descriptor?.value).toBe(state.value.nested);
    expect(descriptor?.value).not.toBe(state.peek().nested);
    // The reported descriptor still describes the property faithfully.
    expect(descriptor).toMatchObject({ writable: true, enumerable: true, configurable: true });

    // One call used to hand out every top-level raw reference at once.
    const all = Object.getOwnPropertyDescriptors(state.value);
    expect(all.nested.value).toBe(state.value.nested);
    expect(all.list.value).toBe(state.value.list);
    expect(all.nested.value).not.toBe(state.peek().nested);

    // A missing key reports nothing, but the read is still a subscription.
    const seen: unknown[] = [];
    disposers.push(
      effect(() => {
        seen.push(Object.getOwnPropertyDescriptor(state.value, "added")?.value);
      }),
    );
    expect(seen).toEqual([undefined]);
    (state.value as { added?: number }).added = 7;
    expect(seen).toEqual([undefined, 7]);
  });

  it("reports a non-configurable property through the descriptor trap without breaking invariants", () => {
    // A proxy may not report a different value for a non-configurable,
    // non-writable property: substituting the wrapper makes the engine itself
    // throw at the call site. Such a slot holding an object is refused with the
    // library's own error when the object is stored or wrapped, so the traps
    // never meet one.
    const frozenSlot = Object.defineProperty({}, "nested", {
      value: { count: 1 },
      writable: false,
      configurable: false,
      enumerable: true,
    }) as { nested: { count: number } };
    const message = /non-configurable, non-writable object property/;
    expect(() => deepSignal(frozenSlot)).toThrow(message);
    // Reached through a parent, on creation and on later assignment.
    expect(() => deepSignal({ child: frozenSlot })).toThrow(message);
    expect(() => deepSignal({ list: [frozenSlot] })).toThrow(message);
    const holder = deepSignal({ child: undefined as unknown });
    expect(() => {
      holder.value.child = frozenSlot;
    }).toThrow(message);
    expect(holder.peek().child).toBeUndefined();
    expect(() => {
      holder.value = { child: frozenSlot };
    }).toThrow(message);

    // A primitive in the same kind of slot needs no substitution and works.
    const frozenPrimitive = Object.defineProperty({}, "count", {
      value: 1,
      writable: false,
      configurable: false,
      enumerable: true,
    }) as { count: number };
    const primitiveState = deepSignal(frozenPrimitive);
    expect(primitiveState.value.count).toBe(1);
    expect(Object.getOwnPropertyDescriptor(primitiveState.value, "count")?.value).toBe(1);
    expect(() => Object.getOwnPropertyDescriptors(primitiveState.value)).not.toThrow();
    // So does an opaque value.
    const frozenDate = Object.defineProperty({}, "at", {
      value: new Date(0),
      writable: false,
      configurable: false,
      enumerable: true,
    }) as { at: Date };
    const dateState = deepSignal(frozenDate);
    expect(dateState.value.at).toBe(frozenDate.at);
    expect(Object.getOwnPropertyDescriptor(dateState.value, "at")?.value).toBe(frozenDate.at);

    // Non-configurable but writable: the invariant permits a substituted
    // value, so this one is wrapped and tracked like any other property.
    const writableSlot = Object.defineProperty({}, "nested", {
      value: { count: 1 },
      writable: true,
      configurable: false,
      enumerable: true,
    }) as { nested: { count: number } };
    const writableState = deepSignal(writableSlot);
    const writableDescriptor = Object.getOwnPropertyDescriptor(writableState.value, "nested");
    expect(writableDescriptor?.value).toBe(writableState.value.nested);
    expect(writableDescriptor?.value).not.toBe(writableState.peek().nested);

    // An array's own `length` is non-configurable too, and still readable.
    const listState = deepSignal({ list: ["a", "b"] });
    expect(Object.getOwnPropertyDescriptor(listState.value.list, "length")?.value).toBe(2);
  });

  it("rejects Array.prototype and Object.prototype as deep state", () => {
    const arrayMessage = /built-in prototype object/;
    // `Array.prototype` is array-exotic with only data properties, so the `set`
    // trap would have written to the real intrinsic; it is refused by identity.
    expect(() => deepSignal({ p: Array.prototype })).toThrow(arrayMessage);
    expect(() => deepSignal({ list: [Array.prototype] })).toThrow(arrayMessage);
    expect(() => deepSignal(Array.prototype as unknown as object)).toThrow(arrayMessage);
    // `Object.prototype` is not plain data: it cannot be a root, and nested it
    // is handed back as it is, never wrapped. Reading `__proto__` returns it.
    const accessorMessage = /does not support accessor properties/;
    expect(() => deepSignal(Object.prototype)).toThrow();
    expect(deepSignal({ p: Object.prototype }).value.p).toBe(Object.prototype);
    expect((deepSignal({ a: 1 }).value as unknown as { __proto__: unknown }).__proto__).toBe(Object.prototype);

    // Assigning `Array.prototype` later is rejected the same way, and nothing
    // lands on the shared intrinsic on the way out.
    const state = deepSignal({ p: 1 as unknown });
    expect(() => {
      state.value.p = Array.prototype;
    }).toThrow(arrayMessage);
    expect(state.peek().p).toBe(1);
    expect(Object.hasOwn(Array.prototype, "p")).toBe(false);
    state.value.p = Object.prototype;
    expect(state.value.p).toBe(Object.prototype);
    expect(Object.hasOwn(Object.prototype, "p")).toBe(false);

    // Other intrinsic prototypes are not special-cased: `Date.prototype` has a
    // plain prototype and only data properties, so it is wrapped like any
    // object and writes through the proxy reach the real intrinsic.
    const dateProto = deepSignal({ p: Date.prototype as unknown as { injected?: number } });
    try {
      dateProto.value.p.injected = 1;
      expect((Date.prototype as { injected?: number }).injected).toBe(1);
    } finally {
      delete (Date.prototype as { injected?: number }).injected;
    }
    // One with an accessor (`Map.prototype.size`) is refused as any accessor is.
    expect(() => deepSignal({ p: Map.prototype })).toThrow(accessorMessage);

    // Instances of those builtins, and a constructor's own `.prototype` reached
    // through an opaque value, stay perfectly storable.
    expect(deepSignal({ d: new Date(0) }).value.d.getTime()).toBe(0);
    expect(deepSignal({ e: new Error("boom") }).value.e.message).toBe("boom");
    expect(deepSignal({ m: new Map([["a", 1]]) }).value.m.get("a")).toBe(1);
    expect(deepSignal({ ctor: Array as unknown as object }).peek().ctor).toBe(Array);
  });
});
