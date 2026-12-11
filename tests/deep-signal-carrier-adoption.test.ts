import { describe, expect, it } from "vitest";
import { deepCollectionSignal, deepSignal, effect } from "../src/index.js";

interface Item {
  id: number;
  n: number;
  done?: boolean;
}

const mode = /cannot share the same plain object or array/;

describe("a value holding deep proxies is adopted and its proxies are replaced in place", () => {
  it("keeps structuredClone working after the immutable-update idioms, in both modes", () => {
    const plain = deepSignal({ items: [{ id: 1, n: 1 }] as Item[] });
    plain.value.items = plain.value.items.map((item) => (item.id === 1 ? { ...item, done: true } : item));
    plain.value.items = [...plain.value.items, { id: 2, n: 2 }];
    expect(() => structuredClone(plain.peek())).not.toThrow();

    const collections = deepCollectionSignal({
      items: [{ id: 1, n: 1 }] as Item[],
      sel: new Set<Item>(),
      byId: new Map<Item, string>(),
    });
    collections.value.items = [...collections.value.items, { id: 2, n: 2 }];
    collections.value.sel = new Set([collections.value.items[0]!]);
    collections.value.byId = new Map([[collections.value.items[1]!, "b"]]);
    expect(() => structuredClone(collections.peek())).not.toThrow();
  });

  it("keeps peek() untracked", () => {
    const state = deepSignal({ items: [{ id: 1, n: 1 }] as Item[] });
    state.value.items = state.value.items.map((item) => ({ ...item }));
    let runs = 0;
    const stop = effect(() => {
      runs++;
      void state.peek().items[0]!.n;
    });
    state.value.items[0]!.n = 2;
    expect(runs).toBe(1);
    stop();
  });

  it("finds a proxy again as a Set member and Map key", () => {
    const state = deepCollectionSignal({
      items: [{ id: 1, n: 1 }] as Item[],
      sel: new Set<Item>(),
      byId: new Map<Item, string>(),
    });
    const first = state.value.items[0]!;
    state.value.sel = new Set([first]);
    expect(state.value.sel.has(first)).toBe(true);
    state.value.sel.add(first);
    expect(state.value.sel.size).toBe(1);

    state.value.byId = new Map([[first, "a"]]);
    expect(state.value.byId.get(first)).toBe("a");
    state.value.byId.set(first, "b");
    expect(state.value.byId.size).toBe(1);
    expect(state.value.byId.get(first)).toBe("b");
  });

  it("keeps Set and Map order, and Map values hold raw objects", () => {
    const state = deepCollectionSignal({ a: { id: 1 }, b: { id: 2 }, c: { id: 3 } });
    const [a, b, c] = [state.value.a, state.value.b, state.value.c];
    const set = new Set<object>([c, a, { id: 9 }, b]);
    const map = new Map<object, object>([
      [b, c],
      [{ id: 8 }, a],
      [a, b],
    ]);
    const holder = deepCollectionSignal({ set, map });
    expect([...holder.peek().set]).toEqual([state.peek().c, state.peek().a, { id: 9 }, state.peek().b]);
    expect([...holder.peek().map.values()][0]).toBe(state.peek().c);
    expect([...holder.peek().map.keys()][0]).toBe(state.peek().b);
    expect(holder.peek().set).toBe(set);
    expect(holder.peek().map).toBe(map);
  });

  it("rewrites a collection nested inside a carrier", () => {
    const state = deepCollectionSignal({ item: { id: 1 }, slot: undefined as unknown });
    const carrier = { inner: [new Map([["k", { ref: state.value.item }]])] };
    state.value.slot = carrier;
    const stored = (state.peek().slot as typeof carrier).inner[0]!;
    expect(stored.get("k")!.ref).toBe(state.peek().item);
  });

  it("handles aliases, a repeated proxy and cycles", () => {
    const state = deepSignal({
      source: { count: 1 },
      left: undefined as unknown,
      right: undefined as unknown,
    });
    const shared: { proxy: unknown; again: unknown; self?: unknown } = {
      proxy: state.value.source,
      again: state.value.source,
    };
    shared.self = shared;
    state.value.left = { shared, one: shared };
    state.value.right = shared;
    const left = state.peek().left as { shared: typeof shared; one: typeof shared };
    expect(left.shared).toBe(shared);
    expect(left.one).toBe(left.shared);
    expect(state.peek().right).toBe(shared);
    expect(shared.proxy).toBe(state.peek().source);
    expect(shared.again).toBe(state.peek().source);
    expect(shared.self).toBe(shared);
  });

  it("treats reassigning the same carrier as no change, with a stable identity", () => {
    const state = deepSignal({ source: { count: 1 }, slot: undefined as unknown });
    const carrier = { source: state.value.source };
    state.value.slot = carrier;
    const first = state.value.slot;
    let runs = 0;
    const stop = effect(() => {
      runs++;
      void state.value.slot;
    });
    state.value.slot = carrier;
    state.value.slot = carrier;
    expect(runs).toBe(1);
    expect(state.value.slot).toBe(first);
    stop();
  });

  it("finds the original carrier with includes, indexOf, has, get and delete", () => {
    const state = deepCollectionSignal({
      source: { id: 1 },
      list: [] as object[],
      set: new Set<object>(),
      map: new Map<object, number>(),
    });
    const carrier = { inner: state.value.source };
    state.value.list.push(carrier);
    state.value.set.add(carrier);
    state.value.map.set(carrier, 7);
    expect(state.value.list.includes(carrier)).toBe(true);
    expect(state.value.list.indexOf(carrier)).toBe(0);
    expect(state.value.set.has(carrier)).toBe(true);
    expect(state.value.map.get(carrier)).toBe(7);
    expect(state.value.map.delete(carrier)).toBe(true);
    expect(state.value.set.delete(carrier)).toBe(true);
    expect(state.peek().list[0]).toBe(carrier);
  });

  it("rejects a proxy of the other mode inside a carrier, in both directions", () => {
    const collections = deepCollectionSignal({ child: { id: 1 } });
    const plain = deepSignal({ child: { id: 1 }, slot: undefined as unknown });
    expect(() => {
      plain.value.slot = { inner: collections.value.child };
    }).toThrow(mode);
    const other = deepCollectionSignal({ slot: undefined as unknown });
    expect(() => {
      other.value.slot = { inner: plain.value.child };
    }).toThrow(mode);
  });

  it("treats root creation and root replacement like a nested assignment", () => {
    const seed = deepSignal({ item: { id: 1 } });
    const created = { item: seed.value.item };
    const state = deepSignal(created);
    expect(state.peek()).toBe(created);
    expect(created.item).toBe(seed.peek().item);

    const replacement = { item: seed.value.item, extra: [seed.value.item] };
    (state as unknown as { value: unknown }).value = replacement;
    expect(state.peek()).toBe(replacement);
    expect(replacement.extra[0]).toBe(seed.peek().item);
    expect(() => structuredClone(state.peek())).not.toThrow();

    const collectionSeed = deepCollectionSignal({ item: { id: 1 } });
    const rootSet = new Set([collectionSeed.value.item]);
    const collection = deepCollectionSignal(rootSet);
    expect([...collection.peek()]).toEqual([collectionSeed.peek().item]);
    expect([...collection.peek()][0]).toBe(collectionSeed.peek().item);
  });
});

describe("a rejected value is left untouched (atomic adoption)", () => {
  it("leaves every slot and the state alone when an accessor is found later in the graph", () => {
    const state = deepSignal({ item: { id: 1 }, slot: undefined as unknown });
    const proxy = state.value.item;
    const carrier = {
      first: proxy,
      nested: { second: proxy, list: [proxy] },
      bad: {
        get accessor() {
          return 1;
        },
      },
    };
    expect(() => {
      state.value.slot = carrier;
    }).toThrow(/accessor properties/);
    expect(carrier.first).toBe(proxy);
    expect(carrier.nested.second).toBe(proxy);
    expect(carrier.nested.list[0]).toBe(proxy);
    expect(state.peek().slot).toBeUndefined();
  });

  it("leaves a carrier alone when a proxy of the other mode is found after the first", () => {
    const own = deepSignal({ item: { id: 1 }, slot: undefined as unknown });
    const foreign = deepCollectionSignal({ item: { id: 1 } });
    const ownProxy = own.value.item;
    const carrier = { a: ownProxy, b: { c: ownProxy }, z: foreign.value.item };
    expect(() => {
      own.value.slot = carrier;
    }).toThrow(mode);
    expect(carrier.a).toBe(ownProxy);
    expect(carrier.b.c).toBe(ownProxy);
    expect(own.peek().slot).toBeUndefined();
  });

  it("leaves a Map or Set carrier alone when it is rejected", () => {
    const state = deepCollectionSignal({ item: { id: 1 }, slot: undefined as unknown });
    const proxy = state.value.item;
    const accessor = {
      get a() {
        return 1;
      },
    };
    const members = new Set<unknown>([proxy, accessor]);
    const entries = new Map<unknown, unknown>([[proxy, 1]]);
    expect(() => {
      state.value.slot = { members, entries };
    }).toThrow(/accessor properties/);
    expect([...members][0]).toBe(proxy);
    expect([...entries.keys()][0]).toBe(proxy);
  });
});

describe("slot attributes and unusual carriers", () => {
  it("replaces a proxy in a non-configurable writable slot and a non-writable configurable slot", () => {
    const state = deepSignal({ item: { id: 1 }, slot: undefined as unknown });
    const proxy = state.value.item;
    const carrier: Record<string, unknown> = {};
    Object.defineProperty(carrier, "fixed", { value: proxy, writable: true, configurable: false, enumerable: false });
    Object.defineProperty(carrier, "readonly", { value: proxy, writable: false, configurable: true, enumerable: true });
    state.value.slot = carrier;
    const fixed = Object.getOwnPropertyDescriptor(carrier, "fixed")!;
    const readonly = Object.getOwnPropertyDescriptor(carrier, "readonly")!;
    expect(fixed.value).toBe(state.peek().item);
    expect([fixed.writable, fixed.configurable, fixed.enumerable]).toEqual([true, false, false]);
    expect(readonly.value).toBe(state.peek().item);
    expect([readonly.writable, readonly.configurable, readonly.enumerable]).toEqual([false, true, true]);
  });

  it("still rejects a non-configurable, non-writable slot holding a proxy, before changing anything", () => {
    const state = deepSignal({ item: { id: 1 }, slot: undefined as unknown });
    const proxy = state.value.item;
    const carrier: Record<string, unknown> = { loose: proxy };
    Object.defineProperty(carrier, "locked", { value: proxy, writable: false, configurable: false });
    expect(() => {
      state.value.slot = carrier;
    }).toThrow(/non-configurable, non-writable object property/);
    expect(carrier.loose).toBe(proxy);
  });

  it("reports frozen and sealed carriers as non-extensible, not as a native TypeError", () => {
    const state = deepSignal({ item: { id: 1 }, slot: undefined as unknown });
    const proxy = state.value.item;
    for (const carrier of [Object.freeze({ proxy }), Object.seal({ proxy })]) {
      expect(() => {
        state.value.slot = carrier;
      }).toThrow(/deepSignal\(\) cannot proxy a non-extensible object or array/);
      expect(carrier.proxy).toBe(proxy);
    }
  });

  it("keeps sparse arrays sparse, their length, and the prototype", () => {
    const state = deepSignal({ item: { id: 1 }, slot: undefined as unknown });
    class Rows extends Array<unknown> {}
    const sparse = new Rows();
    sparse[5] = state.value.item;
    sparse.length = 9;
    state.value.slot = sparse;
    expect(state.peek().slot).toBe(sparse);
    expect(Reflect.ownKeys(sparse)).toEqual(["5", "length"]);
    expect(sparse.length).toBe(9);
    expect(Object.getPrototypeOf(sparse)).toBe(Rows.prototype);
    expect(sparse[5]).toBe(state.peek().item);

    const nullProto = Object.assign(Object.create(null) as Record<string, unknown>, { item: state.value.item });
    state.value.slot = nullProto;
    expect(Object.getPrototypeOf(nullProto)).toBeNull();
    expect(nullProto.item).toBe(state.peek().item);
  });

  it("leaves a proxy inside an opaque value alone", () => {
    class Box {
      constructor(public ref: unknown) {}
    }
    const state = deepCollectionSignal({ item: { id: 1 }, slot: undefined as unknown });
    const proxy = state.value.item;
    const box = new Box(proxy);
    const date = Object.assign(new Date(0), { ref: proxy });
    state.value.slot = { box, date };
    expect(box.ref).toBe(proxy);
    expect((date as unknown as { ref: unknown }).ref).toBe(proxy);

    const plain = deepSignal({ item: { id: 1 }, slot: undefined as unknown });
    const map = new Map([["k", plain.value.item]]);
    plain.value.slot = { map };
    expect(map.get("k")).toBe(plain.value.item);
  });
});
