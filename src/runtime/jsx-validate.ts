import { isSignal } from "../core/index.js";
import {
  getInputType,
  hasDefinedProp,
  isDirectSignalPropName,
  passesSignalThrough,
  type HostProps,
} from "./jsx-shared.js";

/**
 * The static misuse checks of the full JSX runtime. Each one is decided by how
 * the host element is written, fires on the first render of that element
 * whatever the data, and is already a type error, so only the development
 * entry (`jsxDEV`) runs them: a toolchain compiles JSX to `jsxDEV` in
 * development and to `jsx`/`jsxs` in production, so production bundles never
 * contain this module. What the production runtime does with each misuse
 * instead is documented in `findHostBindings`, and pinned by
 * `tests/jsx-production-misuse.test.tsx`.
 *
 * Checks that depend on a runtime value or on DOM state (a signal holding the
 * wrong shape, radio source conflicts, a missing option `value`) are not here:
 * they guard against corrupting data and stay in the production runtime.
 */

/** The input types `bindValue` binds as text. Also the `type` union of the text form in `BoundInputProps`. */
export const TEXT_BINDABLE_INPUT_TYPES = [
  "text",
  "search",
  "tel",
  "url",
  "password",
  "email",
  "number",
  "range",
] as const;
const textBindableInputTypes = new Set<string>(TEXT_BINDABLE_INPUT_TYPES);

function isWritableSignal(value: unknown): boolean {
  if (!isSignal(value)) return false;
  const descriptor =
    Object.getOwnPropertyDescriptor(value, "value") ??
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(value), "value");
  return descriptor !== undefined && (typeof descriptor.set === "function" || descriptor.writable === true);
}

/** Throws for a Signal-valued prop that is neither bound nor passed through (see `passesSignalThrough`). */
function assertSupportedSignalHostProp(name: string, tagName: string): void {
  if (name === "value" || name === "checked") {
    throw new TypeError(`Use ${name === "value" ? "bindValue" : "bindChecked"} or ${name}.value for signal props.`);
  }
  throw new TypeError(
    `The full JSX runtime does not support Signal-valued ${name} props on <${tagName}>; use a supported Signal binding or pass ${name}.value.`,
  );
}

/** Throws for the first static misuse of `props` on the host element `type`; other element types are not checked. */
export function validateHostProps(type: unknown, props: HostProps): void {
  if (typeof type !== "string") return;
  // A prop explicitly set to `undefined` is absent, as React treats it:
  // `bindValue={cond ? field : undefined}` and `value={undefined}` next to a
  // binding must not count as a binding or a conflict.
  const has = (name: string) => hasDefinedProp(props, name);
  const inputType = getInputType(type, props);
  const isInputValueGroup = inputType === "radio" || inputType === "checkbox";
  if (has("bindValue") && has("bindChecked")) {
    throw new TypeError("bindValue and bindChecked cannot be combined on one input.");
  }
  if (has("bindValue") && (type === "input" || type === "textarea" || type === "select")) {
    if (isInputValueGroup) {
      if (has("defaultValue") || has("checked") || has("defaultChecked")) {
        throw new TypeError("Input group bindValue cannot be combined with defaultValue, checked, or defaultChecked.");
      }
    } else if (has("value") || has("defaultValue")) {
      throw new TypeError("bindValue cannot be combined with value or defaultValue.");
    }
  }
  if (has("bindChecked") && type === "input" && (has("checked") || has("defaultChecked"))) {
    throw new TypeError("bindChecked cannot be combined with checked or defaultChecked.");
  }
  for (const [name, value] of Object.entries(props)) {
    if (name === "bindValue" || name === "bindChecked") {
      if (value === undefined) continue;
      if (!isWritableSignal(value)) {
        throw new TypeError(`${name} requires writable signal.`);
      }
      // Where the binding may go is checked before its signal is read, so a
      // read that throws cannot hide a misplaced binding.
      if (name === "bindChecked") {
        if (inputType !== "checkbox") throw new TypeError("bindChecked: checkbox only.");
      } else if (type !== "select" && !isInputValueGroup) {
        if (type !== "textarea" && (inputType === undefined || !textBindableInputTypes.has(inputType))) {
          throw new TypeError("bindValue: text-like, number, or range input/textarea/select only.");
        }
      }
      if (name === "bindValue" && type === "input" && inputType === "radio") {
        if (typeof props.name !== "string" || props.name.length === 0) {
          throw new TypeError("Radio bindValue requires a non-empty name.");
        }
      }
      continue;
    }
    if (isSignal(value) && !isDirectSignalPropName(name) && !passesSignalThrough(name, type)) {
      assertSupportedSignalHostProp(name, type);
    }
  }
}
