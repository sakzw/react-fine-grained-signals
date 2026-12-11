// Reactive Map / Set / WeakMap / WeakSet support for the deep signal engine.
//
// This module is reached only through `deepCollectionSignal`, so an app that
// uses `deepSignal` alone never loads it. The engine in deep-signal-engine.ts
// owns the shared proxy cache and metadata; this module adds the collection
// proxies on top of it through the context the engine hands over.
import { plainResultIteratorNext } from "./plain-result-iterators.js";
import { deepError, isObjectLike, PROTOTYPE_MUTATION } from "./deep-signal-engine.js";
import type {
  CollectionContext,
  CollectionSupport,
  DeepSignalSource,
  SweepPlan,
  SweepState,
} from "./deep-signal-engine.js";

type VersionSignal = DeepSignalSource<number>;

const collectionError = (text: string): TypeError => deepError("collection", text);
const OWN_PROPERTIES = "reactive collections do not support own properties";

const ITERATOR_PROTOTYPE: object = /* @__PURE__ */ Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]()));

/**
 * Map/Set iteration through a reactive collection: converts each step's value
 * on the way out. One shared `next` (registered once as returning plain data
 * results) instead of a closure and a descriptor object per iterator.
 */
class ReactiveCollectionIterator {
  readonly #iterator: Iterator<unknown>;
  readonly #convert: (value: unknown) => unknown;
  readonly #tag: string;
  constructor(iterator: Iterator<unknown>, convert: (value: unknown) => unknown, tag: string) {
    this.#iterator = iterator;
    this.#convert = convert;
    this.#tag = tag;
  }
  next(): IteratorResult<unknown> {
    const step = this.#iterator.next();
    return step.done ? step : { done: false, value: this.#convert(step.value) };
  }
  get [Symbol.toStringTag](): string {
    return this.#tag;
  }
}

let reactiveIteratorSetUp = false;
/** Inherit %IteratorPrototype% (Iterator helpers) and register the shared `next`, once. */
function setUpReactiveCollectionIterator(): void {
  if (reactiveIteratorSetUp) return;
  reactiveIteratorSetUp = true;
  Object.setPrototypeOf(ReactiveCollectionIterator.prototype, ITERATOR_PROTOTYPE);
  plainResultIteratorNext.add(ReactiveCollectionIterator.prototype.next);
}

/** The native methods the shared wrappers call on the collection's own prototype. */
type NativeMethod = "get" | "has" | "set" | "add" | "delete" | "clear" | "keys" | "values" | "entries" | "forEach";

interface CollectionMetadata extends SweepState {
  values: Map<unknown, VersionSignal>;
  existence: Map<unknown, VersionSignal>;
  members: Map<unknown, VersionSignal>;
  objectValues: WeakMap<object, VersionSignal>;
  objectExistence: WeakMap<object, VersionSignal>;
  objectMembers: WeakMap<object, VersionSignal>;
  size?: VersionSignal;
  keysIteration?: VersionSignal;
  entriesIteration?: VersionSignal;
  prunable: Map<unknown, number>;
  prunableRevision: number;
  onUnwatched?: (() => void) | undefined;
  methods: Map<PropertyKey, Function>;
  proxy: object;
}

let weakSymbolKeys: boolean | undefined;
// Probed on first use, not at import, so loading this module has no effect.
function supportsWeakSymbolKeys(): boolean {
  return (weakSymbolKeys ??= probeWeakSymbolKeys());
}
function probeWeakSymbolKeys(): boolean {
  try {
    const key = Symbol("weak-key-probe");
    const collection = new WeakMap<object, boolean>();
    Reflect.apply(WeakMap.prototype.set, collection, [key, true]);
    return Reflect.apply(WeakMap.prototype.get, collection, [key]) === true;
  } catch {
    return false;
  }
}

function isWeakCollectionKey(value: unknown): value is object | symbol {
  return (
    isObjectLike(value) ||
    (supportsWeakSymbolKeys() &&
      typeof value === "symbol" &&
      // Native WeakMap/WeakSet accept non-registered symbols where supported,
      // but Symbol.for() symbols are shared registry entries and never valid
      // weak keys. Symbol.keyFor() returns undefined for local and well-known
      // symbols, both of which follow the native weak-key contract.
      Symbol.keyFor(value) === undefined)
  );
}

function assertReactiveCollection(value: object): void {
  if (!Object.isExtensible(value)) throw collectionError("cannot proxy a non-extensible collection");
  if (Reflect.ownKeys(value).length !== 0) throw collectionError(OWN_PROPERTIES);
}

// Inherit %IteratorPrototype% like native Map/Set iterators, so Iterator
// helpers (`keys().toArray()`, `values().map()`) and `instanceof Iterator`
// keep working where the engine provides them.
const wrapIterator = (
  iterator: Iterator<unknown>,
  convert: (value: unknown) => unknown,
  tag: string,
): IterableIterator<unknown> & { readonly [Symbol.toStringTag]: string } =>
  new ReactiveCollectionIterator(iterator, convert, tag) as unknown as IterableIterator<unknown> & {
    readonly [Symbol.toStringTag]: string;
  };

/** Builds the collection support for one engine; called once, on first use. */
export function createCollectionSupport(ctx: CollectionContext): CollectionSupport {
  setUpReactiveCollectionIterator();
  const [
    adapter,
    batchWrite,
    shouldTrackDeepRead,
    toRaw,
    proxyToRaw,
    lookupIdentity,
    getNativeCollectionKind,
    runSweep,
    scheduleSweep,
    isPlainObjectOrArray,
    prepareDeepValue,
    wrapDeep,
  ] = ctx;
  const reactiveCollections = new WeakMap<object, CollectionMetadata>();
  let support: CollectionSupport;
  const unwrap = <T>(value: T): T => prepareDeepValue(value, support);
  const wrap = <T>(value: T): T => wrapDeep(value, support);

  function isStandardCollection(
    value: unknown,
  ): value is Map<unknown, unknown> | Set<unknown> | WeakMap<object, unknown> | WeakSet<object> {
    if (!isObjectLike(value) || isPlainObjectOrArray(value)) return false;
    return isStandardCollectionPrototype(value);
  }

  /** `isStandardCollection` for a value already known not to be plain data. */
  function isStandardCollectionPrototype(
    value: object,
  ): value is Map<unknown, unknown> | Set<unknown> | WeakMap<object, unknown> | WeakSet<object> {
    // `wrap()` runs this for every opaque value read through a proxy (Dates,
    // class instances). Match the prototype first so those reads skip the
    // throwing internal-slot probes in `getNativeCollectionKind`.
    const prototype = Object.getPrototypeOf(value);
    const expectedKind =
      prototype === Map.prototype
        ? "Map"
        : prototype === Set.prototype
          ? "Set"
          : prototype === WeakMap.prototype
            ? "WeakMap"
            : prototype === WeakSet.prototype
              ? "WeakSet"
              : undefined;
    return expectedKind !== undefined && getNativeCollectionKind(value) === expectedKind;
  }

  /** Where a Map/Set keeps the versions of object keys of `kind`, held weakly. */
  const objectKeyedVersions = (
    metadata: CollectionMetadata,
    kind: "values" | "existence" | "members",
  ): WeakMap<object, VersionSignal> =>
    kind === "values"
      ? metadata.objectValues
      : kind === "existence"
        ? metadata.objectExistence
        : metadata.objectMembers;

  const collectionVersion = (
    metadata: CollectionMetadata,
    kind: "values" | "existence" | "members",
    key: unknown,
  ): VersionSignal => {
    const weakKey = isWeakCollectionKey(key);
    const weakVersions = objectKeyedVersions(metadata, kind);
    let version = weakKey ? weakVersions.get(key as object) : metadata[kind].get(key);
    if (version === undefined) {
      version = adapter.createVersionSignal(0);
      if (weakKey) weakVersions.set(key as object, version);
      else metadata[kind].set(key, version);
      if (!weakKey) {
        metadata.onUnwatched ??= () => {
          if (metadata.prunable.size) scheduleCollectionSweep(metadata, true);
        };
        adapter.onUnwatched?.(version, metadata.onUnwatched);
      }
    }
    // Primitive keys cannot be weakly keyed. Record exactly which categories
    // have a version so mutation cleanup need not probe three maps per key.
    if (!weakKey) {
      const bit = kind === "values" ? 1 : kind === "existence" ? 2 : 4;
      const candidates = metadata.prunable.get(key) ?? 0;
      if ((candidates & bit) === 0) {
        metadata.prunable.set(key, candidates | bit);
        metadata.prunableRevision += 1;
        // Lookup-only keys are never followed by a write to this collection,
        // so mutation-triggered sweeping alone cannot reclaim them.
        scheduleCollectionSweep(metadata, true);
      }
    }
    return version;
  };

  /** A change to which keys or members exist: size and both iteration orders. */
  const notifyStructure = (metadata: CollectionMetadata): void => {
    if (metadata.size !== undefined) metadata.size.value += 1;
    if (metadata.keysIteration !== undefined) metadata.keysIteration.value += 1;
    if (metadata.entriesIteration !== undefined) metadata.entriesIteration.value += 1;
  };

  const trackCollectionVersion = (version: VersionSignal): void => {
    adapter.markWatched(version);
    version.value;
  };

  const collectionAggregate = (
    metadata: CollectionMetadata,
    kind: "size" | "keysIteration" | "entriesIteration",
  ): VersionSignal => {
    let version = metadata[kind];
    if (version === undefined) metadata[kind] = version = adapter.createVersionSignal(0);
    return version;
  };

  const notifyCollectionKey = (
    metadata: CollectionMetadata,
    kind: "values" | "existence" | "members",
    key: unknown,
  ): void => {
    const weakKey = isWeakCollectionKey(key);
    const weakVersions = objectKeyedVersions(metadata, kind);
    const version = weakKey ? weakVersions.get(key as object) : metadata[kind].get(key);
    if (version !== undefined) version.value += 1;
  };

  // Collection keys are often only looked up (search, cache, existence checks)
  // and never written, so the write-cleared watched flag would retain them
  // forever; the engine's `runSweep` drops them (see there). Primitive-key
  // versions are the only strong metadata retained here, and each candidate
  // records which categories have a version.
  const collectionSweep: SweepPlan<CollectionMetadata> = {
    size: (metadata) => metadata.prunable.size,
    begin: (metadata) => metadata.prunable.entries(),
    visit(metadata, candidate, release) {
      // Keep subscribed categories for another mutation-driven cleanup after a
      // later effect run/disposal; drop each unsubscribed category independently.
      const [key, candidates] = candidate as [unknown, number];
      let remaining = candidates;
      if ((candidates & 1) !== 0 && release(metadata.values.get(key))) {
        metadata.values.delete(key);
        remaining &= ~1;
      }
      if ((candidates & 2) !== 0 && release(metadata.existence.get(key))) {
        metadata.existence.delete(key);
        remaining &= ~2;
      }
      if ((candidates & 4) !== 0 && release(metadata.members.get(key))) {
        metadata.members.delete(key);
        remaining &= ~4;
      }
      if (remaining === 0) metadata.prunable.delete(key);
      else if (remaining !== candidates) metadata.prunable.set(key, remaining);
    },
  };
  const sweepCollectionKeys = (metadata: CollectionMetadata): void => runSweep(metadata, collectionSweep);
  const scheduleCollectionSweep = (metadata: CollectionMetadata, yieldToTask: boolean): void =>
    scheduleSweep(metadata, collectionSweep, yieldToTask);

  // Shared by every collection proxy of this engine.
  const normalizeWeakKey = (value: unknown): unknown => {
    if (isObjectLike(value)) {
      const unwrapped = toRaw(value);
      if (unwrapped !== undefined) return unwrapped;
      // Native weak collections treat every object key as an opaque identity,
      // including proxies whose ownKeys/getPrototypeOf traps throw. Only
      // unwrap proxies created by this deepSignal factory; traversing an
      // arbitrary key would change native acceptance and identity semantics.
      return value;
    }
    return unwrap(value);
  };

  function reactiveCollectionProxy(raw: object, kind: "Map" | "Set" | "WeakMap" | "WeakSet"): object {
    const found = reactiveCollections.get(raw);
    if (found !== undefined) return found.proxy;
    const metadata: CollectionMetadata = {
      values: new Map(),
      existence: new Map(),
      members: new Map(),
      objectValues: new WeakMap(),
      objectExistence: new WeakMap(),
      objectMembers: new WeakMap(),
      prunable: new Map(),
      prunableRevision: 0,
      methods: new Map(),
      proxy: undefined as unknown as object,
    };
    const weak = kind === "WeakMap" || kind === "WeakSet";
    const keyed = kind === "Map" || kind === "WeakMap";
    // The intrinsic prototype (`proxyFor` only hands out collections whose
    // prototype is one of the four), so every wrapper below is shared across
    // the four kinds: `native.has.call(target, key)` is the right method for each.
    const native = Object.getPrototypeOf(raw) as Record<NativeMethod, Function>;
    // The category a key's presence is tracked under: `has` of a Map, `has` of a Set.
    const presence = keyed ? "existence" : "members";
    // A weak collection only holds weak keys; any other key is left to the
    // native method, which rejects it (or answers `false`).
    const usable = (value: unknown): boolean => !weak || isWeakCollectionKey(value);
    const trackKey = (category: "values" | "existence" | "members", value: unknown): void => {
      if (shouldTrackDeepRead()) trackCollectionVersion(collectionVersion(metadata, category, value));
    };
    /** A key was added or removed: its presence changed, and for a Map its value. */
    const notifyEntry = (value: unknown): void => {
      if (keyed) notifyCollectionKey(metadata, "values", value);
      notifyCollectionKey(metadata, presence, value);
    };
    // Lookups (`get`/`has`/`delete`) only need the identity a stored key would
    // have (see `lookupIdentity`). A carrier first answers with the entry it
    // was stored as in this collection.
    const normalizeLookupKey = (value: unknown): unknown => {
      if (!isObjectLike(value)) return value;
      return toRaw(value) ?? storedCarrierKey(value) ?? lookupIdentity(value, support);
    };
    // A key/member that is a carrier (a plain object holding a deep proxy) is
    // stored as a normalized clone. Its entry identity is fixed by the first
    // insertion: later mutation of the caller's object must keep addressing the
    // same entry, as it does for a native Map/Set, instead of re-cloning the
    // carrier into a second entry. Entries are per collection and only honored
    // while the stored clone is still a key/member of it.
    const carrierKeys = new WeakMap<object, object>();
    const hasStoredKey = (key: unknown): boolean => native.has.call(raw, key);
    const storedCarrierKey = (value: object): object | undefined => {
      const stored = carrierKeys.get(value);
      return stored !== undefined && hasStoredKey(stored) ? stored : undefined;
    };
    // Writes validate a new key's whole graph, but a key that already identifies
    // an entry was validated when it was stored, so re-setting it stays O(1).
    // (Weak collections never get here: they use `normalizeWeakKey`.)
    const normalizeWriteKey = (value: unknown): unknown => {
      const existing = normalizeLookupKey(value);
      if (hasStoredKey(existing)) return existing;
      const normalized = unwrap(value);
      if (isObjectLike(value) && normalized !== value && toRaw(value) === undefined)
        carrierKeys.set(value, normalized as object);
      return normalized;
    };
    const lookupKey = weak ? normalizeWeakKey : normalizeLookupKey;
    const writeKey = weak ? normalizeWeakKey : normalizeWriteKey;
    /**
     * Mirrors GetSetRecord so native Set methods observe `other` in spec order:
     * `size` is read, converted, and validated (NaN -> TypeError, negative ->
     * RangeError) before `has` is read and checked, then `keys` is read and
     * checked. Members are translated between raw and reactive identities
     * without adding observable accesses: `done` and `value` are read once per
     * step, and `return` is only looked up when the method closes the iterator.
     * `has` is retried with the reactive proxy only for arguments known to hold
     * proxies (built-in Sets/Maps, whose `has` is unobservable, and reactive
     * collections); other set-likes see exactly one `has` call per member.
     * `origins` records the caller-visible member behind each translated key.
     */
    const normalizedSetLike = (other: unknown, origins?: Map<unknown, unknown>): unknown => {
      if (!isObjectLike(other)) return other;
      const record = other as { size: unknown; has: unknown; keys: unknown };
      const numSize = +(record.size as number);
      if (Number.isNaN(numSize)) throw new TypeError("The 'size' property of the set-like argument is not a number");
      const size = Math.trunc(numSize);
      if (size < 0) throw new RangeError("The 'size' property of the set-like argument must not be negative");
      const has = record.has;
      if (typeof has !== "function")
        throw new TypeError("The 'has' property of the set-like argument is not a function");
      const keys = record.keys;
      if (typeof keys !== "function")
        throw new TypeError("The 'keys' property of the set-like argument is not a function");
      const retryWithProxy = has === Set.prototype.has || has === Map.prototype.has || toRaw(other) !== undefined;
      return {
        size: size === 0 ? 0 : size,
        has(value: unknown): boolean {
          if (Reflect.apply(has, other, [value])) return true;
          if (!retryWithProxy) return false;
          const reactive = wrap(value);
          return reactive !== value && Boolean(Reflect.apply(has, other, [reactive]));
        },
        keys(): Iterator<unknown> {
          const iterator = Reflect.apply(keys, other, []) as Iterator<unknown>;
          if (!isObjectLike(iterator))
            throw new TypeError("The 'keys' method of the set-like argument returned a non-object");
          const next = iterator.next;
          return {
            next(): IteratorResult<unknown> {
              const step = Reflect.apply(next, iterator, []) as IteratorResult<unknown>;
              if (!isObjectLike(step)) return step;
              if (step.done) return { done: true, value: undefined };
              const original = step.value;
              const converted = normalizeLookupKey(original);
              if (origins !== undefined && converted !== original) origins.set(converted, original);
              return { done: false, value: converted };
            },
            // A method that stops early (`isDisjointFrom`, `isSubsetOf`)
            // closes the keys iterator. Look `return` up on the original only
            // when that happens and call it with the original as receiver, so
            // its lookup, call count, result check, and errors stay native.
            get return(): (() => unknown) | undefined {
              const close = (iterator as { return?: unknown }).return;
              if (close == null) return undefined;
              return () => Reflect.apply(close as Function, iterator, []);
            },
          } as Iterator<unknown>;
        },
      };
    };
    const trackAggregate = (name: "size" | "keysIteration" | "entriesIteration"): void => {
      if (shouldTrackDeepRead()) trackCollectionVersion(collectionAggregate(metadata, name));
    };
    const memoMethod = <T extends Function>(key: PropertyKey, create: () => T): T => {
      let method = metadata.methods.get(key);
      if (method === undefined) metadata.methods.set(key, (method = create()));
      return method as T;
    };
    const proxy = new Proxy(raw, {
      get(target, key) {
        if (!weak && key === "size") {
          trackAggregate("size");
          return Reflect.get(target, "size", target);
        }
        const cachedMethod = metadata.methods.get(key);
        if (cachedMethod !== undefined) return cachedMethod;
        const method = (target as unknown as Record<PropertyKey, unknown>)[key];
        if (typeof method !== "function") return Reflect.get(target, key, target);

        if (keyed && key === "get")
          return memoMethod(key, () => (input: unknown) => {
            const normalized = lookupKey(input);
            if (!usable(normalized)) return native.get.call(target, normalized);
            trackKey("values", normalized);
            return wrap(native.get.call(target, normalized));
          });
        if (key === "has")
          return memoMethod(key, () => (input: unknown) => {
            const normalized = lookupKey(input);
            if (usable(normalized)) trackKey(presence, normalized);
            return native.has.call(target, normalized);
          });
        if (key === (keyed ? "set" : "add"))
          return memoMethod(key, () => (inputKey: unknown, inputValue: unknown) => {
            const normalizedKey = writeKey(inputKey);
            if (!usable(normalizedKey))
              return keyed
                ? native.set.call(target, normalizedKey, unwrap(inputValue))
                : native.add.call(target, normalizedKey);
            const had = native.has.call(target, normalizedKey);
            const oldValue = keyed ? native.get.call(target, normalizedKey) : undefined;
            // Re-storing the very value an entry already holds needs no revalidation.
            const normalizedValue =
              !keyed || (had && isObjectLike(inputValue) && Object.is(oldValue, inputValue))
                ? oldValue
                : unwrap(inputValue);
            batchWrite(() => {
              if (keyed) native.set.call(target, normalizedKey, normalizedValue);
              else native.add.call(target, normalizedKey);
              if (!had) {
                notifyEntry(normalizedKey);
                notifyStructure(metadata);
              } else if (!Object.is(oldValue, normalizedValue)) {
                notifyCollectionKey(metadata, "values", normalizedKey);
                const entries = metadata.entriesIteration;
                if (entries !== undefined) entries.value += 1;
              }
            });
            sweepCollectionKeys(metadata);
            return proxy;
          });
        if (key === "delete")
          return memoMethod(key, () => (input: unknown) => {
            const normalized = lookupKey(input);
            if (!native.has.call(target, normalized)) return false;
            batchWrite(() => {
              native.delete.call(target, normalized);
              notifyEntry(normalized);
              notifyStructure(metadata);
            });
            sweepCollectionKeys(metadata);
            return true;
          });
        if (!weak && key === "clear")
          return memoMethod(key, () => () => {
            if ((target as Map<unknown, unknown>).size === 0) return undefined;
            batchWrite(() => {
              for (const item of native[keyed ? "keys" : "values"].call(target) as IterableIterator<unknown>)
                notifyEntry(item);
              native.clear.call(target);
              notifyStructure(metadata);
            });
            sweepCollectionKeys(metadata);
            return undefined;
          });
        if (!weak && (key === "keys" || key === "values" || key === "entries" || key === Symbol.iterator))
          return memoMethod(key, () => () => {
            trackAggregate(keyed && key === "keys" ? "keysIteration" : "entriesIteration");
            return wrapIterator(
              native[typeof key === "symbol" ? (keyed ? "entries" : "values") : key].call(target),
              key === "entries" || (keyed && key === Symbol.iterator)
                ? (item: unknown) => [wrap((item as unknown[])[0]), wrap((item as unknown[])[1])]
                : wrap,
              kind + " Iterator",
            );
          });
        if (!weak && key === "forEach")
          return memoMethod(
            key,
            () => (callback: (value: unknown, key: unknown, collection: object) => void, thisArg?: unknown) => {
              if (typeof callback !== "function") throw new TypeError("callback must be a function");
              trackAggregate("entriesIteration");
              return native.forEach.call(target, (value: unknown, entryKey: unknown) =>
                Reflect.apply(callback, thisArg, [wrap(value), wrap(entryKey), proxy]),
              );
            },
          );
        if (
          kind === "Set" &&
          [
            "union",
            "intersection",
            "difference",
            "symmetricDifference",
            "isSubsetOf",
            "isSupersetOf",
            "isDisjointFrom",
          ].includes(String(key))
        )
          return memoMethod(key, () => {
            const producesSet =
              key === "union" || key === "intersection" || key === "difference" || key === "symmetricDifference";
            return (other: unknown) => {
              trackAggregate("entriesIteration");
              // Set methods consume `other` through the set-like protocol
              // (size/has/keys) against this raw target. Reading through a reactive
              // `other` keeps its tracking, but its keys come back as proxies and a
              // plain Set built from reactive iteration holds proxies too, so
              // members would never match the raw ones here. Hand native code a
              // record that compares raw identities in both directions.
              if (!producesSet) return Reflect.apply(method, target, [normalizedSetLike(other)]);
              const origins = new Map<unknown, unknown>();
              const result = Reflect.apply(method, target, [normalizedSetLike(other, origins)]) as Set<unknown>;
              // The native result holds raw members. Return a plain Set whose
              // members read like every other path: receiver members become
              // proxies; members that only came from `other` keep the identity
              // `other` held, except that a reactive collection's are proxies too.
              const fromReactive = isObjectLike(other) && toRaw(other) !== undefined;
              const wrapped = new Set<unknown>();
              for (const member of Set.prototype.values.call(result) as IterableIterator<unknown>) {
                if (Set.prototype.has.call(target, member)) wrapped.add(wrap(member));
                else {
                  const original = origins.has(member) ? origins.get(member) : member;
                  wrapped.add(fromReactive ? wrap(original) : original);
                }
              }
              return wrapped;
            };
          });
        // Map upsert methods, where the engine has them: compose them from the
        // reactive `has`/`get`/`set` so reads are tracked and inserts notify.
        // Calling the native method on the raw target would bypass both.
        if (keyed && key === "getOrInsert")
          return memoMethod(key, () => (entryKey: unknown, value: unknown) => {
            const map = proxy as Map<unknown, unknown>;
            if (!map.has(entryKey)) map.set(entryKey, value);
            return map.get(entryKey);
          });
        if (keyed && key === "getOrInsertComputed")
          return memoMethod(key, () => (entryKey: unknown, callback: unknown) => {
            // Spec order: a WeakMap rejects an unusable key before anything else,
            // then the callback must be callable; a Map canonicalizes -0 to +0
            // before the callback sees the key.
            if (weak && !isWeakCollectionKey(normalizeWeakKey(entryKey)))
              throw new TypeError("Invalid value used as weak map key");
            if (typeof callback !== "function") throw new TypeError("getOrInsertComputed callback must be a function");
            const map = proxy as Map<unknown, unknown>;
            const canonicalKey = !weak && Object.is(entryKey, -0) ? 0 : entryKey;
            if (map.has(canonicalKey)) return map.get(canonicalKey);
            map.set(canonicalKey, Reflect.apply(callback, undefined, [canonicalKey]));
            return map.get(canonicalKey);
          });
        if (keyed && key === "emplace")
          return memoMethod(key, () => () => {
            throw collectionError("reactive collections do not support emplace; use getOrInsert or has/get/set");
          });
        return Reflect.get(target, key, target);
      },
      set() {
        throw collectionError(OWN_PROPERTIES);
      },
      deleteProperty() {
        throw collectionError(OWN_PROPERTIES);
      },
      defineProperty() {
        throw collectionError("does not support collection property descriptors");
      },
      preventExtensions() {
        throw collectionError("reactive collections must remain extensible");
      },
      setPrototypeOf() {
        throw collectionError(PROTOTYPE_MUTATION);
      },
    });
    metadata.proxy = proxy;
    reactiveCollections.set(raw, metadata);
    proxyToRaw.set(proxy, raw);
    return proxy;
  }

  function proxyFor(raw: object): object {
    const kind =
      raw instanceof Map ? "Map" : raw instanceof Set ? "Set" : raw instanceof WeakMap ? "WeakMap" : "WeakSet";
    return reactiveCollectionProxy(raw, kind);
  }

  support = [
    isStandardCollection,
    isStandardCollectionPrototype,
    assertReactiveCollection,
    proxyFor,
    reactiveCollections,
  ];
  return support;
}
