# Core primitives

[English](./core-primitives.md) | [日本語](./core-primitives.ja.md)

```ts
import { batch, computed, effect, signal, untracked } from "react-fine-grained-signals";

const count = signal(0);
const doubled = computed(() => count.value * 2);

const dispose = effect(() => {
  console.log(doubled.value);
});

batch(() => {
  count.value = 1;
  count.value = 2;
});

const current = untracked(() => count.value);
dispose();
```

## signal

```ts
signal<T>(initialValue: T): Signal<T>
```

Creates a writable reactive value.

- `.value` reads and writes it; reading inside a tracked scope registers a dependency.
- `.peek()` reads the current value without registering one.
- Writes use `Object.is` equality, so assigning an equal value notifies nothing.

## computed

```ts
computed<T>(getter: () => T): ReadonlySignal<T>
computed<T>(options: { get: () => T; set: (value: T) => void }): Signal<T>
```

Creates a lazily evaluated, read-only derived value. It exposes the same `.value` and `.peek()` as `signal`, and re-evaluates on the next read after a dependency its getter read has changed.

A computed is registered with the signals it read only while something subscribes to it (an `effect`, `useSignalValue`, a tracked component). With no subscriber, as in Preact signals, it records the versions of what it read and checks them on its next read, so those signals never keep it alive: wherever it was created, it is garbage collected once your code drops it, with no owner or release call. It registers when something subscribes, without running its getter again, and unregisters when its last subscriber leaves. It keeps its cached value then: like a computed that never had a subscriber, its next read runs the getter again only if something it read has changed. The exception is a computed whose getter created an `effect`: that effect is disposed with the subscription, so the next read runs the getter again. An `effect` created inside its getter while nothing subscribes is disposed when the read returns. Because subscribing does not run the getter again, a computed read once before it gained a subscriber has no such effect until a dependency changes. Effects in a getter must also not read a computed that depends on the one being evaluated. That cycle is not supported; the effect can throw `Computed cycle detected` or see a value one step behind. Keep signal writes out of a getter as well: when an effect's cleanup reads a computed whose getter writes a signal, the effects queued behind that cleanup can miss the update.

Pass a getter and setter object to create a writable computed value. The getter remains the source of truth; assigning `.value` calls the user setter and does not copy a value into a second signal. The setter runs untracked and inside a batch, so reading other signals in the setter does not add dependencies and multiple writes notify observers after the setter finishes.

```ts
const first = signal("John");
const last = signal("Smith");
const fullName = computed({
  get: () => `${first.value} ${last.value}`,
  set: (value) => {
    const [nextFirst = "", ...rest] = value.split(" ");
    first.value = nextFirst;
    last.value = rest.join(" ");
  },
});

fullName.value = "Ada Lovelace";
console.log(fullName.value); // "Ada Lovelace"
```

The getter-only form remains `ReadonlySignal<T>` and cannot be used with writable JSX form bindings. The getter/setter form returns a writable `Signal<T>` that works with `bindValue`, `bindChecked`, and single or multiple select bindings when its value type matches. A setter need not be a mathematical inverse: after assignment, reads show whatever the getter derives from the state the setter wrote.

`Signal<T>` and `ReadonlySignal<T>` are nominal types: each carries a type-only marker (not a JavaScript property) so TypeScript distinguishes package-created signals from an arbitrary `{ value, peek() }` object, which `isSignal` also rejects at runtime. `ReadonlySignal<T>` is covariant in `T`; `Signal<T>` is invariant, because it is also written through, so a `Signal<"a" | "b">` cannot be passed where a `Signal<string>` is expected. At runtime, the binding checks the package's private signal brand and writability.

### When the getter throws

The write that triggered re-evaluation still completes normally. The error is cached and rethrown from `.value` and `.peek()` on the next read of that computed instead, so a `useSignalValue`/`useSignalTracking()` read of it during React's render reaches an Error Boundary.

A later write to a dependency the getter did read before failing correctly triggers re-evaluation on the next read, so the computed recovers once its inputs make the getter succeed again. A dependency the getter never reached because it threw first is not tracked, so a write to only that dependency does not by itself trigger re-evaluation.

## linkedSignal

```ts
linkedSignal<T>(compute: () => T): Signal<T>
```

Creates a writable signal that shows the value `compute` returns until something writes to it. A written value is kept until the computed value changes; the signal then drops it and shows the computed value again. It works like Angular's `linkedSignal`. Use it for an input that starts from loaded data, lets the user change it, and starts over when the data changes.

```ts
const role = signal<"admin" | "editor" | "viewer">("editor");
const selected = linkedSignal(() => role.value);

selected.value = "admin";
console.log(selected.value); // "admin"

role.value = "viewer";
console.log(selected.value); // "viewer": the source changed, so the write is gone
```

- `compute` is tracked like a computed getter. A write is dropped when its result changes by `Object.is`, not when any signal it read changes, so `() => user.value?.role ?? "editor"` keeps the user's choice while `user` changes without changing that result.
- `compute` runs again only when a signal it reads changes, as a computed getter does; a reader leaving, for example a component hidden by `<Activity>`, does not run it. A `compute` that returns a new object or array therefore drops the write whenever a signal it reads changes, even when the new result is structurally equal. Return a primitive, or an object that is reused while its inputs are unchanged.
- The comparison happens when the signal is read, against the value at the previous read. A source that changes and changes back before anything reads the signal, for example inside `batch`, is never seen, and the write stays. Once a read has dropped a write, the write does not come back, even when the source later returns to the value it had when the write was made. A bound element or a component that renders the signal reads it after every change, so on screen the write is dropped as soon as the source changes.
- A write that equals the shown value notifies nothing, as for any signal.
- When `compute` throws, reads rethrow the error, as for a computed. A write does not throw; it is dropped when the source recovers with a new value.
- The returned `Signal<T>` works with `bindValue`, `bindChecked`, and select bindings. In a component, use [`useLinkedSignal`](./hooks.md#uselinkedsignal).

## effect

```ts
effect(fn: () => void | (() => void)): () => void
```

Runs `fn` immediately, then again whenever a signal it read changes. Returns a disposer.

- A function returned from `fn` is its cleanup, run before the next execution and when the effect is disposed.
- A thrown error is contained rather than propagated to the write that triggered the run.
- An effect created while another effect (or a computed) runs is owned by it, as in v0.1: the owner's next run and its disposal dispose the nested effect, running its cleanup before the owner's own. Disposing a nested effect yourself is also fine.
- An effect that calls its own disposer stops depending on everything, including signals it reads later in that same run.

### Error containment

If an `effect()` callback throws — either its body or the cleanup function it returned — the error does not propagate to the write that triggered the run. The runtime contains and reports that failure so it cannot cancel unrelated effects already queued in the same flush. The failing effect keeps reacting to later writes, and a cleanup failure does not prevent its body from re-running.

The error is always reported, never swallowed. `console.error` receives `"react-fine-grained-signals: an effect() callback threw; the error is contained and reported here so this flush can finish."` with `{ cause: error }`. Where the host implements [`reportError()`](https://developer.mozilla.org/en-US/docs/Web/API/Window/reportError) — browsers, Web Workers, Deno, and Bun — the original error is additionally passed to it, which dispatches an `error` event, so `window.onerror`, an `addEventListener("error")` handler, and telemetry SDKs observe it exactly as they would an uncaught error, without it being an actual uncaught throw. Node defines no `reportError` global at any supported version, so there the `console.error` is the report.

This containment covers *synchronous* throws from an effect body or its cleanup: such a throw never raises `uncaughtException`, so it cannot by itself terminate a Node server, script, or test process. It does not extend to an `async` effect body, whose rejected promise surfaces as an unhandled rejection — still fatal by default in Node — so `await`ed work needs its own `try`/`catch`. Since a contained failure never reaches the triggering write, code that needs to handle it must do so at the real failure site, inside the effect body or cleanup. Reporting is itself fully guarded: a host that makes `console.error` throw, or exposes `reportError` as a throwing getter, cannot turn a contained effect failure back into an escaping one.

## batch

```ts
batch<T>(fn: () => T): T
```

Groups writes, deferring effect notifications until the callback completes, and returns the callback's result.

## untracked

```ts
untracked<T>(fn: () => T): T
```

Runs the callback without collecting reactive dependencies, and returns its result. Use it to read a signal from inside an effect or computed without subscribing to it. It also suppresses tracking by another installed copy of this package, so a library that bundles its own copy can read your signals untracked.

## deepSignal

```ts
deepSignal<T extends object>(initialValue: PlainRoot<T>): DeepSignal<T> // PlainRoot rejects a Map, Set, WeakMap or WeakSet root
```

`PlainRoot<T>` is exported. A generic function that passes its argument on to `deepSignal` declares it as `PlainRoot<T>`, since TypeScript cannot prove that a bare `T` is not a collection.

Adds property-level tracking for plain objects and arrays. Proxies are created lazily and cached, so aliases and cycles retain stable identity. `Map`, `Set`, `WeakMap`, and `WeakSet` are not tracked by `deepSignal`; use [`deepCollectionSignal`](#deepcollectionsignal) for those.

```ts
import { computed, deepSignal } from "react-fine-grained-signals";

const state = deepSignal({
  user: { profile: { name: "Alice" } },
  items: ["first"],
});
const name = computed(() => state.value.user.profile.name);

state.value.user.profile.name = "Bob";
state.value.items.push("second");
```

- Only assignment, deletion, and standard array mutations made through `state.value` are observable.
- `state.peek()` is an untracked, read-only snapshot of the raw root. Its type is `DeepReadonly<T>`: object properties are `readonly`, arrays are `ReadonlyArray`, `Map` and `Set` are `ReadonlyMap` and `ReadonlySet`, and `WeakMap` and `WeakSet` lose `set`, `add` and `delete`, so `state.peek().count = 1` and `state.peek().items.push(x)` are compile errors. Change state through `state.value`. At runtime `peek()` still returns the raw object, so a write that escapes the types is lost without notifying. A `DeepSignal<T>` is therefore never a `Signal<T>`; it still counts as a `ReadonlySignal<T>` for reading when `T` has no arrays or collections.
- The root must be a mutable plain object or array. A `Map`, `Set`, `WeakMap`, or `WeakSet` root is a type error and throws a `TypeError` that points to `deepCollectionSignal`. Accessor properties, descriptor/prototype changes, and `freeze`/`seal` are rejected in v1, as are non-extensible objects — they are rejected rather than made partially reactive. A non-writable, non-configurable property that holds an object the state would make reactive cannot be returned as a proxy, so it throws a `TypeError` when the state is created or the object is assigned, not when the property is read; one that holds a primitive or an opaque value is accepted.
- Nested plain objects and arrays are reactive. Class instances, functions, `Date`, promises, existing signals, and nested `Map`, `Set`, `WeakMap`, and `WeakSet` values are treated as opaque values: they keep their identity and the signal notifies only when the property holding one is assigned a different value. **Mutating a nested collection (`state.value.tags.add(x)`) is not tracked, and its type still allows it**; use `deepCollectionSignal` when the collection's contents must be reactive. An opaque value keeps exactly what is put in it, deep proxies included; store raw objects or ids if the data must be `structuredClone`-able.
- Do not store a `Map`, `Set`, `WeakMap` or `WeakSet` whose prototype was replaced (in either deep signal). One set to `null` or `Object.prototype` counts as a plain object with no visible entries, and one set to another object counts as an opaque value whose entries are not checked. Detecting them would slow down storing every empty `Object.create(null)`, `Date` and class instance.
- Array mutation methods (`push`, `splice`, `sort`, ...) do not subscribe the caller to the array they change; only the readers of the affected indices, `length`, and keys are notified. A `push` inside an effect therefore does not make that effect re-run on every later push.
- Key enumeration and own-key checks (`Object.keys`, `for...in`, `Object.hasOwn`, `hasOwnProperty.call`) depend on which keys exist, not on their values. Reading a value through `Object.getOwnPropertyDescriptor(...).value` is not tracked as a value read; read the property itself.
- Keys inherited from `Object.prototype` (`constructor`, `toString`, ...) stay reactive in dictionary-style objects: reading or checking one re-runs once it becomes an own property.

## deepCollectionSignal

```ts
deepCollectionSignal<T extends object>(initialValue: T): DeepCollectionSignal<T>
```

Everything `deepSignal` tracks, plus same-realm `Map`, `Set`, `WeakMap`, and `WeakSet` values, both as the root and nested. It is a separate function so that an app using only plain objects and arrays does not load the collection support (about 2.2 kB gzip smaller).

```ts
import { deepCollectionSignal } from "react-fine-grained-signals";

const state = deepCollectionSignal(new Map<string, { count: number }>());
state.value.set("item", { count: 1 });
```

`DeepCollectionSignal<T>` and `DeepSignal<T>` are different types. Both are accepted by `useDeepSignalValue`. A single plain object or array cannot be shared between the two kinds of signal: wrapping the same raw object with both, or assigning a proxy from one into the other, throws a `TypeError`. Keep each object in one kind of signal. If you used `deepSignal` with a `Map` or `Set` in v0.3, switch to `deepCollectionSignal`.

Map `get` and `has` track independently per key; `size`, key iteration, and entry iteration have separate dependencies. Set `has`, `size`, and iteration are tracked separately. Weak collections track only their key operations and cannot be enumerated or observed through `size` or `clear`.

Collection keys, members, and values that are plain objects or arrays are stored raw and returned as deep proxies. Raw keys and proxies created by this runtime identify the same entry. Mutating the original collection or a collection returned by `.peek()` bypasses notifications. Weak collection entries cannot be scanned during initialization; method calls through the reactive proxy normalize keys and wrap returned values lazily. Symbol keys follow the native runtime's WeakMap/WeakSet key rules. Only same-realm built-in collections are supported.

A value assigned into deep state that contains deep proxies (`items.map(...)`, `{ ...item }`, in either kind of signal) is adopted as the state's raw object, not copied: the proxies inside it are replaced in place by their raw objects, so the caller's object is changed and later mutation of it bypasses notifications like any adopted object. In `deepCollectionSignal` this includes a `Map` or `Set` of proxies: its Map keys, Map values, and Set members are replaced the same way, and keys or members that become equal once unwrapped are merged. (In `deepSignal` a `Map` or `Set` is an opaque value and keeps its contents as given.) Pass a copy if you keep using the original. Writing an already-present key or an unchanged value does not revalidate it, so `Map.set(existingKey, value)` does not cost a walk of the key graph.

`Set.prototype.union`, `intersection`, `difference`, and `symmetricDifference` called through the reactive proxy return a plain (non-reactive) `Set` whose members read like every other path: members of the receiver are deep proxies, and members that only came from the argument keep the identity the argument held (a reactive collection's members are proxies; objects in a plain `Set` stay as they are). Mutating a returned proxy member updates the state; adding to or removing from the returned `Set` does not. The argument is consumed in the order the native `GetSetRecord` algorithm uses (`size`, then `has`, then `keys`, each read once, with native validation errors). Built-in `Set`/`Map` arguments and reactive collections may hold either raw members or proxies; any other set-like object sees one `has` call per member with the raw member.

## isSignal

```ts
isSignal(value: unknown): value is ReadonlySignal<unknown>
```

Reports whether a value came from `signal`, `computed`, `linkedSignal`, `deepSignal`, or `deepCollectionSignal`. A deep signal is a `ReadonlySignal<unknown>`, so the guard covers it, and narrowing a union keeps its own type (`DeepSignal<T>` and so on). The custom JSX runtime and the control-flow components route on it, so a false negative degrades a reactive binding into a plain prop instead of raising an error.

### Only one copy of the package

Install a single copy of `react-fine-grained-signals`. Every signal carries a non-enumerable brand under `Symbol.for("react-fine-grained-signals.brand")`, and each copy keeps its own graph, so a signal can only be read by the copy that created it. If a second copy is loaded (pnpm hoisting differences, a monorepo consumer, an ESM/CJS split), mixing them is an error rather than a silently stale value: a read that crosses copies from inside an `effect`, a `computed`, or a tracked component throws `Multiple copies of react-fine-grained-signals are loaded`, and `isSignal` throws for a signal the other copy created. The brand stays out of `Object.keys`, `JSON.stringify`, object spread, and React's prop diffing.

Fix the duplication in the install: run your package manager's dedupe command (`pnpm dedupe`, `npm dedupe`), or make the bundler resolve one copy (Vite's `resolve.dedupe: ["react-fine-grained-signals"]`, the `dedupe` option of `@rollup/plugin-node-resolve`, webpack's `resolve.alias`).

Detection has a limit. A plain read of another copy's signal made outside any `effect`, `computed`, or tracked component has nothing on the stack to mark it, so it returns that signal's current value without an error. It will not update anything, which is the same as reading any value outside reactive code.

Detection starts with v0.4. Releases before it used other keys (`react-fine-grained-signals.signal` and `.signal.v2`), so a v0.1 to v0.3 copy next to v0.4 is not detected; each sees the other's signals as plain objects. The keys stay the same from v0.4 on, so later releases detect each other.

Assigning the brand into `deepSignal` state throws, because a branded subtree would read as a signal and stop being made reactive.

See also: [React hooks](./hooks.md), [rendering optimization](./rendering-optimization.md).
