import { Fragment } from "react/jsx-dev-runtime";
import { createJsxDEV } from "../runtime/jsx-dev.js";
import type { HostProps, JsxPropsTransform } from "../runtime/jsx-shared.js";
import { validateHostProps } from "../runtime/jsx-validate.js";
import { resolveFullElementType, transformJsxProps } from "../runtime/jsx.js";

export { Fragment };
export type { JSX } from "../runtime/jsx.js";

/**
 * Toolchains compile JSX to `jsxDEV` in development and to `jsx`/`jsxs` in
 * production, so the misuse checks live only in this entry and are not shipped
 * to production.
 */
const validateAndTransformJsxProps: JsxPropsTransform = (type, props) => {
  validateHostProps(type, props as HostProps);
  return transformJsxProps(type, props);
};

/** Development JSX factory for `jsxImportSource: "react-fine-grained-signals/jsx"`. */
export const jsxDEV = createJsxDEV(validateAndTransformJsxProps, resolveFullElementType);
