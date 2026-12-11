import { jsxDEV as reactJsxDEV } from "react/jsx-dev-runtime";
import type { JsxPropsTransform, JsxTypeResolver } from "./jsx-shared.js";

type ReactJsxDEV = typeof reactJsxDEV;

/**
 * The development factory for a runtime. Kept out of `jsx-shared.ts` so the
 * production entries never import `react/jsx-dev-runtime`.
 */
export function createJsxDEV(transform: JsxPropsTransform, resolveType?: JsxTypeResolver): ReactJsxDEV {
  return (type, props, key, isStaticChildren, source, self) => {
    const next = transform(type, props) as typeof props;
    return reactJsxDEV(
      resolveType === undefined ? type : resolveType(type, next),
      next,
      key,
      isStaticChildren,
      source,
      self,
    );
  };
}
