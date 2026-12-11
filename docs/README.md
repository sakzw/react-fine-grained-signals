# Documentation

[English](README.md) | [日本語](README.ja.md)

## Migration

- [Migration to v0.5](migration/v0.5.md)
- [Migration to v0.4](migration/v0.4.md)
- [Migration to v0.3](migration/v0.3.md)
- [Migration to v0.2](migration/v0.2.md) — API and dependency changes from v0.1.1.

## Release notes

- [v0.5.0 release notes](releases/v0.5.0.md)
- [v0.4.1 release notes](releases/v0.4.1.md)
- [v0.4.0 release notes](releases/v0.4.0.md)
- [v0.3.0 release notes](releases/v0.3.0.md)

## Guides

- [Core primitives](guides/core-primitives.md) — `signal`, `computed`, [`linkedSignal`](guides/core-primitives.md#linkedsignal), `effect`, `batch`, `untracked`, `deepSignal`, [`deepCollectionSignal`](guides/core-primitives.md#deepcollectionsignal), and `isSignal`.
- [React hooks](guides/hooks.md) — `useSignalTracking`, `useSignal`, `useDeepSignal`, [`useDeepCollectionSignal`](guides/hooks.md#usedeepcollectionsignal), `useComputed`, [`useWritableComputed`](guides/hooks.md#usewritablecomputed), [`useLinkedSignal`](guides/hooks.md#uselinkedsignal), `useSignalEffect`, [`useSignalValue`](guides/hooks.md#usesignalvalue), and `useDeepSignalValue`.
- [Global state](guides/global-state.md) — module-scope signals as a store, and the per-request store SSR needs.
- [Rendering optimization](guides/rendering-optimization.md) — explicit tracking and automatic insertion by the build plugin.
- [JSX signal children and host bindings](guides/jsx-bindings.md) — direct DOM bindings and their constraints.
- [JSX control-flow utilities](guides/control-flow.md) — `Show`, `Switch`/`Match`, `For`, and `Index`.
