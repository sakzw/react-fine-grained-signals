import { linkedSignal, useComputed, useLinkedSignal, useWritableComputed } from "../src/index.js";
import type { ReadonlySignal, Signal } from "../src/index.js";

// Type-only checks, verified by `pnpm typecheck`.

export function readOnlyForm(): ReadonlySignal<number> {
  return useComputed(() => 1);
}

export function writableForm(): Signal<number> {
  return useWritableComputed({ get: () => 1, set: (_next: number) => {} });
}

export function useComputedRejectsOptions() {
  // @ts-expect-error useComputed takes a getter only; use useWritableComputed.
  return useComputed({ get: () => 1, set: (_next: number) => {} });
}

export function useWritableComputedRejectsGetter() {
  // @ts-expect-error useWritableComputed takes { get, set } only.
  return useWritableComputed(() => 1);
}

export function readOnlyIsNotWritable(): Signal<number> {
  // @ts-expect-error a read-only computed is not a writable signal.
  return useComputed(() => 1);
}

export function linkedForm(): Signal<"a" | "b"> {
  return useLinkedSignal<"a" | "b">(() => "a", []);
}

export function linkedPrimitiveForm(): Signal<number> {
  return linkedSignal(() => 1);
}

export function useLinkedSignalRejectsOptions() {
  // @ts-expect-error useLinkedSignal takes a computation only.
  return useLinkedSignal({ get: () => 1, set: (_next: number) => {} });
}

export function linkedSignalRejectsWrongValue() {
  const linked = linkedSignal(() => 1);
  // @ts-expect-error a linked signal is written with its computed type.
  linked.value = "1";
}
