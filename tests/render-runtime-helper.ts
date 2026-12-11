import { createReactiveRuntime } from "../src/core/reactive-runtime.js";
import { createAlienDerivedRenderAdapter } from "../src/core/render-runtime.mjs";

/** A fresh graph with its render adapter installed and reachable as `renderAdapter`. */
export function createRenderRuntime() {
  const runtime = createReactiveRuntime();
  const renderAdapter = runtime.initializeRenderAdapter(createAlienDerivedRenderAdapter);
  return Object.assign(runtime, { renderAdapter });
}

export type RenderRuntime = ReturnType<typeof createRenderRuntime>;
