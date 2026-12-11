import type * as React from "react";
import {
  createClassicElement,
  createJsxPropsTransform,
  hasBindingPropKey,
  normalizeChildrenProp,
  type HostProps,
} from "./jsx-shared.js";

/**
 * The lite runtime renders Signal children only and binds nothing. Its static
 * misuse checks (`bindValue`/`bindChecked`, a Signal on a prop that is not
 * passed through, a Signal inside `style`) live in `lite-jsx-validate.ts` and
 * run from the development entry only. Without them, production does this:
 * `bindValue`/`bindChecked` never reach React or the DOM (the binding is
 * dropped and nothing subscribes), and any other Signal-valued prop or style
 * entry reaches React as the Signal object, which stringifies or is ignored
 * there. Nothing subscribes to it, nothing is written to it, and nothing loops.
 */
function transformLiteHostProps(_tagName: string, props: HostProps): HostProps {
  // A binding prop, defined or `undefined`, must not reach the DOM.
  if (hasBindingPropKey(props)) {
    const rest = { ...props };
    delete rest.bindValue;
    delete rest.bindChecked;
    return normalizeChildrenProp(rest);
  }
  return normalizeChildrenProp(props);
}

export const transformLiteJsxProps = createJsxPropsTransform(transformLiteHostProps);

/** The classic `createElement` cannot tell development from production, so it does not validate. */
export function createLiteSignalAwareElement(
  type: React.ElementType,
  config?: HostProps | null,
  ...children: unknown[]
): React.ReactElement {
  return createClassicElement(transformLiteHostProps, type, config, children);
}
