import {
  UNTRACKED_OWNER,
  executionContext,
  isGraphExecutionOwner,
  withSynchronousExecutionOwner,
} from "./execution-owner.js";

/**
 * Runs a callback without adding its reads to the active React render. It
 * installs UNTRACKED_OWNER, except under an enclosing graph owner, which must
 * stay active.
 */
export function untrackedRender<T>(callback: () => T): T {
  if (isGraphExecutionOwner(executionContext.owner)) return callback();
  return withSynchronousExecutionOwner(UNTRACKED_OWNER, callback);
}

/**
 * Invokes one subscription listener, keeping its failure from cancelling the
 * listeners queued behind it. Without this, a single throwing subscriber
 * aborts the rest of the notify cycle, so unrelated components silently miss
 * the update that was being delivered. Reported the same way as the other
 * background-callback failures in this codebase (`readBoundSignal` in
 * src/runtime/jsx.ts): `console.error(message, { cause })`.
 */
export function notifyListener(listener: () => void): void {
  try {
    listener();
  } catch (error) {
    console.error(
      "react-fine-grained-signals: a render-subscription listener threw; continuing with the remaining listeners.",
      { cause: error },
    );
  }
}

/**
 * A detached effect that subscribes to what `read` reads and calls `onChange`
 * after every run but the first. A read that throws keeps its errored computed
 * observed, and `onChange` is isolated like any other listener. Shared by
 * every subscription that is not itself a render dependency: hooks, direct
 * JSX bindings, the render store and graph nodes.
 */
export function subscribeToReads(
  detachedEffect: (fn: () => void) => () => void,
  read: () => void,
  onChange: () => void,
): () => void {
  let initial = true;
  return detachedEffect(() => {
    try {
      read();
    } catch {
      /* Keep errored computed boundaries observed. */
    }
    if (initial) initial = false;
    else notifyListener(onChange);
  });
}
