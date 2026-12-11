import {
  useCallback,
  useEffect as useReactEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react";
import {
  computed,
  deepCollectionSignal,
  deepSignal,
  isSignal,
  linkedSignal,
  signal,
  untracked,
} from "../core/index.js";
import { detachedEffect } from "../core/base.js";
import type {
  DeepCollectionSignal,
  DeepSignal,
  Signal,
  ReadonlySignal,
  WritableComputedOptions,
} from "../core/index.js";
import { isDeepSignalRoot, type NotDeepSignal, type PlainRoot } from "../core/deep-signal.js";
import { subscribeToReads } from "../core/render-tracking.js";
import { subscribeLocalReadable } from "../core/readable-subscription.js";
import type { DependencyList } from "react";
export { useSignalTracking } from "./use-signals.js";

const EMPTY_DEPENDENCIES: DependencyList = [];

/**
 * The render-time check of a hook's signal argument. Throwing in render (not
 * in `subscribe`) lets an Error Boundary catch it and fails the same way in
 * SSR. A signal another loaded copy of the package created cannot be
 * subscribed to from here; `isSignal` throws for it, so the mix fails now
 * instead of leaving the component on a value that never updates.
 */
function assertHookSource(
  hook: string,
  expected: string,
  source: unknown,
  isExpected: (source: unknown) => boolean = () => true,
): void {
  if (!isSignal(source) || !isExpected(source)) {
    throw new TypeError(`${hook} expects ${expected} created by react-fine-grained-signals`);
  }
}

/**
 * Throws when a dependency array changes length between renders of one call
 * site, and returns the array (an empty one when omitted). Call it before the
 * `useMemo` or `useEffect` that consumes the array: React itself only warns
 * in development about a resized array, and the memo or effect would then
 * silently misbehave. The error is named after the hook, as
 * `Use<Hook>DependencyLengthChangeError`.
 */
function useFixedDependencies(hook: string, dependencies: DependencyList | undefined): DependencyList {
  const resolved = dependencies ?? EMPTY_DEPENDENCIES;
  const length = resolved.length;
  const initialLengthRef = useRef(length);
  if (length !== initialLengthRef.current) {
    const error = new Error(
      `${hook}: dependencies length changed from ${initialLengthRef.current} to ${length}; keep the array the same length on every render.`,
    );
    error.name = hook.charAt(0).toUpperCase() + hook.slice(1) + "DependencyLengthChangeError";
    throw error;
  }
  return resolved;
}

/** An immutable value that React can safely compare as an external-store snapshot. */
export type SignalSnapshot = string | number | boolean | bigint | symbol | null | undefined;

/** A selector's outcome: its snapshot, or (when `e`) the error it threw. */
interface SelectorResult {
  readonly e: boolean;
  readonly v: unknown;
}

function assertSignalSnapshot(value: unknown): asserts value is SignalSnapshot {
  if ((typeof value === "object" && value !== null) || typeof value === "function") {
    throw new TypeError(
      "useDeepSignalValue selector must return a primitive snapshot; objects, Proxies, and functions are not supported",
    );
  }
}

/**
 * Holds a selector result outside the reactive graph. A selector error must
 * not escape from the signal write that caused a reactive re-evaluation:
 * React needs to observe it during its next render so an Error Boundary can
 * handle it. The cached result also avoids rerunning the selector on every
 * render.
 */
function createDeepSelectorStore<T extends object, S extends SignalSnapshot>(
  source: DeepSignal<T> | DeepCollectionSignal<T>,
  selector: (value: T) => S,
) {
  const evaluate = (): SelectorResult => {
    try {
      const value = selector(source.value);
      assertSignalSnapshot(value);
      return { e: false, v: value };
    } catch (error) {
      return { e: true, v: error };
    }
  };

  // Outside the effect below, the selector's reads must not attach to an RFSG
  // effect or computed that is running while React renders (a `flushSync`
  // inside `useSignalEffect`, say), as in `useSignalValue`'s `getSnapshot`.
  const evaluateUntracked = () => untracked(evaluate);
  let result = evaluateUntracked();
  // The store is built in render right before its first `getSnapshot`, so
  // that call can reuse the result just evaluated.
  let fresh = true;

  const hasChanged = (next: SelectorResult): boolean => result.e !== next.e || !Object.is(result.v, next.v);

  let subscribers = 0;

  return {
    // Notify only when the primitive result or error identity changes; this
    // is the same Object.is rule used by useSyncExternalStore snapshots. The
    // dependencies are whatever the selector reads, so this runs a detached
    // effect rather than subscribing to one readable.
    subscribe(notify: () => void): () => void {
      subscribers += 1;
      let changed = false;
      const unsubscribe = subscribeToReads(
        detachedEffect,
        () => {
          const next = evaluate();
          changed = hasChanged(next);
          if (changed) result = next;
        },
        () => {
          if (changed) notify();
        },
      );
      return () => {
        subscribers -= 1;
        unsubscribe();
      };
    },
    // The cache is kept current only while subscribed. Before the first
    // commit (or while an Activity boundary has disconnected the store), a
    // write would leave it stale, and React's render-end consistency check
    // of a concurrent render would commit that stale value next to fresh
    // ones. Re-evaluate then; Object.is keeps an unchanged primitive stable.
    getSnapshot(): S {
      if (fresh) fresh = false;
      else if (subscribers === 0) {
        const next = evaluateUntracked();
        if (hasChanged(next)) result = next;
      }
      if (result.e) throw result.v;
      return result.v as S;
    },
  };
}

/**
 * Creates a signal whose identity is stable for the lifetime of this component.
 * Unlike the deep hooks it takes no factory: a signal may hold a function, so a
 * function argument is the value itself.
 */
export function useSignal<T>(initialValue: T): Signal<T> {
  const signalRef = useRef<Signal<T> | undefined>(undefined);

  if (signalRef.current === undefined) {
    signalRef.current = signal(initialValue);
  }

  return signalRef.current;
}

/**
 * Creates a deep signal whose identity is stable for the component lifetime.
 * A factory is evaluated only while initializing a mounted component instance;
 * it must remain pure because React Strict Mode may replay initial rendering.
 */
export function useDeepSignal<T extends object>(initialValue: PlainRoot<T> | (() => PlainRoot<T>)): DeepSignal<T> {
  const signalRef = useRef<DeepSignal<T> | undefined>(undefined);

  if (signalRef.current === undefined) {
    signalRef.current = deepSignal(typeof initialValue === "function" ? initialValue() : initialValue);
  }

  return signalRef.current;
}

/**
 * Creates a deep collection signal whose identity is stable for the component
 * lifetime: a {@link useDeepSignal} that also tracks Map, Set, WeakMap and
 * WeakSet values. The factory rules are the same.
 */
export function useDeepCollectionSignal<T extends object>(initialValue: T | (() => T)): DeepCollectionSignal<T> {
  const signalRef = useRef<DeepCollectionSignal<T> | undefined>(undefined);

  if (signalRef.current === undefined) {
    signalRef.current = deepCollectionSignal(typeof initialValue === "function" ? initialValue() : initialValue);
  }

  return signalRef.current;
}

/**
 * Selects a property-level primitive snapshot from a deep signal (from
 * `deepSignal` or `deepCollectionSignal`).
 *
 * When `dependencies` is omitted, the initial selector closure is retained and
 * it must only depend on the deep signal. When non-empty, every non-signal
 * value captured by `selector` must be listed. Object and proxy results are
 * intentionally rejected because mutable snapshots cannot satisfy
 * `useSyncExternalStore` identity semantics.
 *
 * Omitting `dependencies` is the same as passing `[]`. The array must keep a
 * fixed length, matching `useMemo`'s rules; a length change is thrown as a
 * clear error rather than left to degrade into React's silent warning.
 */
export function useDeepSignalValue<T extends object, S extends SignalSnapshot>(
  source: DeepSignal<T> | DeepCollectionSignal<T>,
  selector: (value: T) => S,
  dependencies?: DependencyList,
): S {
  // A plain signal holding an object would follow root replacement only, and
  // its types already reject it.
  assertHookSource("useDeepSignalValue", "a deep signal", source, isDeepSignalRoot);
  // A resized array would otherwise recreate the store (losing selector and
  // error history) on every later render, with only React's dev warning.
  const resolved = useFixedDependencies("useDeepSignalValue", dependencies);
  const store = useMemo(() => createDeepSelectorStore(source, selector), [source, ...resolved]);
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}

/**
 * Creates a read-only computed signal with a stable identity.
 *
 * When `dependencies` is omitted (the same as `[]`), the getter must only read
 * signals. Its closure stays stable across ordinary renders; Fast Refresh may
 * recreate the memoized computed so edited getters take effect. Props, state,
 * and other non-signal values must not be captured in that mode.
 *
 * When the getter captures props, state, or any other non-signal value, list all
 * of those values in `dependencies`. React memoization then creates a separate
 * computed when they change, rather than replacing the getter of an existing
 * computed during render. An abandoned render therefore cannot change the
 * closure used by the previously committed computed. Keep the array's length
 * fixed; a length change throws before `useMemo` can create or reuse a
 * computed for the invalid call.
 */
export function useComputed<T>(getValue: () => T, dependencies?: DependencyList): ReadonlySignal<T> {
  return useMemo(() => computed(getValue), useFixedDependencies("useComputed", dependencies));
}

/**
 * Creates a writable computed signal with a stable identity. The dependency
 * rules are those of {@link useComputed}: omitting `dependencies` is the same
 * as `[]`, and both `get` and `set` must list any non-signal value they
 * capture.
 */
export function useWritableComputed<T>(options: WritableComputedOptions<T>, dependencies?: DependencyList): Signal<T> {
  return useMemo(() => computed(options), useFixedDependencies("useWritableComputed", dependencies));
}

/** A `useLinkedSignal` signal and the dependencies it was created for. */
interface LinkedSignalSlot<T> {
  readonly dependencies: DependencyList;
  readonly signal: Signal<T>;
}

function haveSameDependencies(left: DependencyList, right: DependencyList): boolean {
  // `useFixedDependencies` already keeps the length fixed.
  return left.every((value, index) => Object.is(value, right[index]));
}

/**
 * Creates a {@link linkedSignal} with a stable identity: a writable signal that
 * shows `compute`'s value until it is written, and drops the written value
 * when the computed value changes. The dependency rules are those of
 * {@link useComputed}. A dependency change creates a new signal, so a written
 * value is dropped then as well.
 *
 * The signal holds the written value, so it is kept in refs, as `useSignal`
 * keeps its signal, not in `useMemo`, which React may recompute (Fast Refresh
 * does on every edit) and would lose the write with. A signal for new
 * dependencies stays pending until the render that created it commits, so a
 * render React throws away (an interrupted transition, for one) cannot replace
 * the committed signal; a later render with the same new dependencies reuses
 * the pending one.
 */
export function useLinkedSignal<T>(compute: () => T, dependencies?: DependencyList): Signal<T> {
  const resolved = useFixedDependencies("useLinkedSignal", dependencies);
  const committedRef = useRef<LinkedSignalSlot<T> | undefined>(undefined);
  const pendingRef = useRef<LinkedSignalSlot<T> | undefined>(undefined);
  let slot = committedRef.current;
  if (slot === undefined || !haveSameDependencies(slot.dependencies, resolved)) {
    const pending = pendingRef.current;
    slot =
      pending !== undefined && haveSameDependencies(pending.dependencies, resolved)
        ? pending
        : { dependencies: resolved, signal: linkedSignal(compute) };
    pendingRef.current = slot;
  }
  useLayoutEffect(() => {
    committedRef.current = slot;
    if (pendingRef.current === slot) pendingRef.current = undefined;
  }, [slot]);
  return slot.signal;
}

/**
 * Runs a reactive effect after this component has committed, disposing it when
 * the component unmounts (and during React Strict Mode's development replay).
 *
 * When `dependencies` is omitted, the callback must only capture signals. Its
 * initial closure is retained for the component lifetime, so unrelated React
 * renders do not restart the effect. Omitted dependencies and `[]` are
 * equivalent here, unlike `useEffect` itself; non-empty dependency arrays must
 * keep a fixed length so React cannot retain a stale callback after warning.
 *
 * When the callback captures props, state, or any other non-signal value, list
 * all of those values in `dependencies`. The effect is then reconnected after
 * those dependencies change.
 */
export function useSignalEffect(callback: () => void | (() => void), dependencies?: DependencyList): void {
  useReactEffect(() => detachedEffect(callback), useFixedDependencies("useSignalEffect", dependencies));
}

/**
 * Reads a signal or computed created by this package and subscribes the
 * component to subsequent changes through a direct watcher.
 *
 * `useSyncExternalStore` owns the initial consistency check after subscribing.
 * A read that throws (a computed whose cached error `.value` rethrows) remains
 * for the render-time `getSnapshot` to surface to an Error Boundary.
 *
 * Any other value, such as a plain `{ value }` object, throws a `TypeError`
 * during render.
 *
 * A `deepSignal` is rejected at compile time: this subscribes to root
 * replacement only, so nested mutations would never re-render. Read deep state
 * with `useDeepSignalValue` or inside a tracked component instead.
 */
export function useSignalValue<T>(source: ReadonlySignal<T> & NotDeepSignal): T {
  assertHookSource("useSignalValue", "a signal or computed", source);
  const subscribe = useCallback((notify: () => void) => subscribeLocalReadable(source, notify), [source]);

  // A leaf subscription owns this read. An unmanaged useSignalTracking() scope may
  // still be open for an ancestor or earlier sibling until React commits, so
  // do not also register the source with that component's render attempt.
  // `untracked()` suppresses both render dependency collection and collection
  // in RFSG's runtime, whose runtime-local `activeSub` is owned by
  // `createReactiveRuntime()`. A snapshot read during an RFSG effect or computed evaluation must use
  // `untracked()` so it cannot graft this source onto that subscriber.
  const getSnapshot = useCallback(() => untracked(() => source.value), [source]);

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
