import { isSignal } from "../core/index.js";
import { findSignalStyleEntry, hasDefinedProp, passesSignalThrough, type HostProps } from "./jsx-shared.js";

/**
 * The static misuse checks of the lite JSX runtime. Each one is decided by how
 * the host element is written, fires on the first render of that element
 * whatever the data, and is already a type error, so only the development
 * entry (`jsxDEV`) runs them: a toolchain compiles JSX to `jsxDEV` in
 * development and to `jsx`/`jsxs` in production, so production bundles never
 * contain this module. What the production runtime does with each misuse
 * instead is documented in `transformLiteHostProps`, and pinned by
 * `tests/jsx-production-misuse.test.tsx`.
 *
 * The lite runtime has no check that depends on a runtime value: it binds
 * nothing, so nothing here protects data.
 */

/**
 * Wherever the full runtime would bind a Signal prop the lite runtime throws
 * instead; wherever the full runtime passes a Signal through (custom elements,
 * see `passesSignalThrough`) it does too. Other element types are not checked.
 */
export function validateLiteHostProps(type: unknown, props: HostProps): void {
  if (typeof type !== "string") return;
  if (hasDefinedProp(props, "bindValue") || hasDefinedProp(props, "bindChecked")) {
    throw new TypeError(
      "The lite JSX runtime supports Signal children only; form bindings require the default JSX runtime.",
    );
  }
  for (const [name, value] of Object.entries(props)) {
    if (isSignal(value) && !passesSignalThrough(name, type)) {
      throw new TypeError(
        `The lite JSX runtime does not support Signal-valued ${name} props on <${type}>; use a Signal child or the default JSX runtime.`,
      );
    }
  }
  const signalStyleEntry = findSignalStyleEntry(props.style);
  if (signalStyleEntry !== undefined) {
    throw new TypeError(
      `The lite JSX runtime does not support Signal-valued style.${signalStyleEntry[0]} on <${type}>; use the default JSX runtime.`,
    );
  }
}
