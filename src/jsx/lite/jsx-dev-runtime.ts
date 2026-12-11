import { Fragment } from "react/jsx-dev-runtime";
import { createJsxDEV } from "../../runtime/jsx-dev.js";
import type { HostProps, JsxPropsTransform } from "../../runtime/jsx-shared.js";
import { validateLiteHostProps } from "../../runtime/lite-jsx-validate.js";
import { transformLiteJsxProps } from "../../runtime/lite-jsx.js";

export { Fragment };
export type { JSX } from "./jsx-runtime.js";

/**
 * Toolchains compile JSX to `jsxDEV` in development and to `jsx`/`jsxs` in
 * production, so the misuse checks live only in this entry and are not shipped
 * to production.
 */
const validateAndTransformLiteJsxProps: JsxPropsTransform = (type, props) => {
  validateLiteHostProps(type, props as HostProps);
  return transformLiteJsxProps(type, props);
};

/** Development JSX factory for `jsxImportSource: "react-fine-grained-signals/jsx/lite"`. */
export const jsxDEV = createJsxDEV(validateAndTransformLiteJsxProps);
