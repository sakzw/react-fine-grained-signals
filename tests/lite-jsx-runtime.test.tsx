/** @jsxImportSource react-fine-grained-signals/jsx/lite */
// @vitest-environment jsdom

import { act, Fragment, StrictMode, Suspense, createElement, type ReactNode } from "react";
import { createRoot, hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { signal } from "../src/index.js";
import { createElement as liteCreateElement } from "../src/jsx/lite.js";
import { jsx as liteJsx } from "../src/jsx/lite/jsx-runtime.js";
import { jsxDEV as liteJsxDEV } from "../src/jsx/lite/jsx-dev-runtime.js";
import { createElement as packageLiteCreateElement } from "react-fine-grained-signals/jsx/lite";
import { jsx as packageLiteJsx } from "react-fine-grained-signals/jsx/lite/jsx-runtime";
import { jsxDEV as packageLiteJsxDEV } from "react-fine-grained-signals/jsx/lite/jsx-dev-runtime";
import { jsx as fullJsx } from "../src/jsx/jsx-runtime.js";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mounted: { root: Root; container: HTMLElement }[] = [];

function mount(node: ReactNode): HTMLElement {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  act(() => root.render(node));
  mounted.push({ root, container });
  return container;
}

function Label({ children }: { children: ReactNode }) {
  return <strong>{children}</strong>;
}

afterEach(() => {
  for (const { root, container } of mounted.splice(0)) {
    act(() => root.unmount());
    container.remove();
  }
});

describe("lite JSX runtime", () => {
  it("resolves each public Lite entry to source in the test environment", () => {
    expect(packageLiteCreateElement).toBe(liteCreateElement);
    expect(packageLiteJsx).toBe(liteJsx);
    expect(packageLiteJsxDEV).toBe(liteJsxDEV);
  });

  it("updates Signal children without rerendering their parent under StrictMode", () => {
    const count = signal(0);
    let parentRenders = 0;
    function App() {
      parentRenders++;
      return (
        <main>
          <output>{count}</output>
        </main>
      );
    }

    const container = mount(
      <StrictMode>
        <App />
      </StrictMode>,
    );
    const committedRenderCount = parentRenders;
    expect(container.textContent).toBe("0");
    act(() => {
      count.value = 1;
    });
    expect(container.textContent).toBe("1");
    expect(parentRenders).toBe(committedRenderCount);
  });

  it("normalizes nested array children and Fragments while passing React components through", () => {
    const first = signal("first");
    const second = signal("second");
    const container = mount(
      <>
        <div>{[first, [" / ", second]]}</div>
        <Label>
          <span>component child</span>
        </Label>
      </>,
    );
    expect(container.textContent).toBe("first / secondcomponent child");
    act(() => {
      second.value = "updated";
    });
    expect(container.textContent).toBe("first / updatedcomponent child");
  });

  // The static misuse checks run from the development entry only; the production
  // entry's behavior is pinned in tests/jsx-production-misuse.test.tsx.
  const dev = (type: string, props: Record<string, unknown>) =>
    liteJsxDEV(type as never, props, undefined, false, undefined, undefined);

  it("throws clear development errors for binding props and Signal-valued host attributes", () => {
    const source = signal("value");
    expect(() => dev("input", { bindValue: source })).toThrow(/form bindings require the default JSX runtime/);
    expect(() => dev("input", { bindChecked: source })).toThrow(/form bindings require the default JSX runtime/);
    expect(() => dev("div", { title: source })).toThrow(/Signal-valued title props/);
    expect(() => dev("div", { style: { color: source } })).toThrow(/Signal-valued style\.color/);
  });

  it("applies the full runtime's Signal-prop policy: binds become errors, pass-throughs stay", () => {
    const source = signal("value");
    // Custom elements receive a Signal they are not bound to, as in the full runtime.
    const element = dev("x-widget", { config: source }) as { props: { config: unknown } };
    expect(element.props.config).toBe(source);
    expect(liteCreateElement("x-widget" as never, { value: source }).props).toMatchObject({ value: source });
    // The full runtime binds these on custom elements too, so Lite rejects them there.
    expect(() => dev("x-widget", { title: source })).toThrow(/Signal-valued title props on <x-widget>/);
    expect(() => dev("x-widget", { style: { color: source } })).toThrow(/Signal-valued style\.color on <x-widget>/);
    expect(() => dev("x-widget", { bindValue: source })).toThrow(/form bindings/);
  });

  it("compiles this file's JSX to the validating jsxDEV", () => {
    const source = signal("value");
    // @ts-expect-error Lite rejects a Signal-valued host attribute in its types.
    expect(() => <div title={source} />).toThrow(/Signal-valued title props/);
  });

  it("treats a binding prop set to undefined as absent and keeps it off the DOM", () => {
    const element = liteJsx("input", { bindValue: undefined, bindChecked: undefined, id: "a" }, undefined) as {
      props: Record<string, unknown>;
    };
    expect(element.props).toEqual({ id: "a" });
    const classic = liteCreateElement("input", { bindValue: undefined, id: "b" });
    expect(classic.props).toEqual({ id: "b" });
    expect(dev("input", { bindValue: undefined, id: "c" }).props).toEqual({ id: "c" });
  });

  it("does not inspect Fragment or component props, like the full runtime", () => {
    const source = signal("value");
    expect(() => liteJsx(Label as never, { title: source, children: "x" }, undefined)).not.toThrow();
    const fragment = liteCreateElement(Fragment, null, source) as { props: { children: unknown } };
    expect(fragment.props.children).not.toBe(source);
  });

  it("supports the classic createElement fallback for Signal children", () => {
    const source = signal("classic");
    const container = mount(liteCreateElement("output", null, source));
    expect(container.textContent).toBe("classic");
    act(() => {
      source.value = "updated";
    });
    expect(container.textContent).toBe("updated");
  });

  it("supports the development jsxDEV entry for Signal children", () => {
    const source = signal("development");
    const container = mount(
      liteJsxDEV(
        "output",
        { children: source },
        undefined,
        false,
        { fileName: "lite.tsx", lineNumber: 1, columnNumber: 1 },
        undefined,
      ),
    );
    expect(container.textContent).toBe("development");
    act(() => {
      source.value = "updated";
    });
    expect(container.textContent).toBe("updated");
  });

  it("renders to string and hydrates Signal children without a mismatch", async () => {
    const source = signal("server");
    function App() {
      return <output>{source}</output>;
    }
    const html = renderToString(<App />);
    expect(html).toContain("server");
    const container = document.createElement("div");
    container.innerHTML = html;
    document.body.append(container);
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const root = hydrateRoot(container, <App />);
    await act(async () => {
      await Promise.resolve();
    });
    expect(container.textContent).toBe("server");
    await act(async () => {
      source.value = "client";
    });
    expect(container.textContent).toBe("client");
    expect(consoleError).not.toHaveBeenCalled();
    root.unmount();
    container.remove();
    consoleError.mockRestore();
  });

  it("retries through Suspense and subscribes only after the child commits", async () => {
    const source = signal("committed");
    let ready = false;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    function Deferred() {
      if (!ready) throw gate;
      return <output>{source}</output>;
    }

    const container = mount(
      <Suspense fallback={<p>waiting</p>}>
        <Deferred />
      </Suspense>,
    );
    expect(container.textContent).toBe("waiting");
    await act(async () => {
      ready = true;
      release();
      await gate;
    });
    expect(container.textContent).toBe("committed");
    act(() => {
      source.value = "updated";
    });
    expect(container.textContent).toBe("updated");
  });

  it("allows lite and full JSX runtimes to coexist in one React tree", () => {
    const source = signal("lite");
    const fullElement = fullJsx("span", { children: source });
    const container = mount(createElement("section", null, <output>{source}</output>, fullElement));
    expect(container.textContent).toBe("litelite");
    act(() => {
      source.value = "shared";
    });
    expect(container.textContent).toBe("sharedshared");
  });
});
