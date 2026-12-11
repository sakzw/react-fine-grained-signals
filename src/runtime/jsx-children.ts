import { createElement } from "react";
import type * as React from "react";
import { isSignal, type ReadonlySignal } from "../core/index.js";
import type { NotDeepSignal } from "../core/deep-signal.js";
import { useSignalValue } from "../react/hooks.js";

export type SignalChild = React.ReactNode | (ReadonlySignal<SignalChild> & NotDeepSignal) | readonly SignalChild[];

/** A leaf keeps the subscription local to the rendered child. */
export function SignalValue({ source }: { source: ReadonlySignal<SignalChild> }): React.ReactNode {
  return normalizeChild(useSignalValue(source));
}

/** `index` is the position inside an array, which keys a Signal item there. */
export function normalizeChild(value: unknown, index?: number): React.ReactNode {
  if (isSignal(value)) {
    return createElement(SignalValue, {
      source: value as ReadonlySignal<SignalChild>,
      key: index === undefined ? undefined : `rfgs-signal:${index}`,
    });
  }

  if (Array.isArray(value)) return value.map(normalizeChild);
  return value as React.ReactNode;
}

/** Props `P` with `children` widened to accept Signal children. */
export type AddSignalChildren<P> = Omit<P, "children"> & { children?: SignalChild };
