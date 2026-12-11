/** @jsxImportSource react-fine-grained-signals/jsx */
// @vitest-environment jsdom

import { StrictMode, createRef, act } from "react";
import type { ReactNode } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Fragment, jsx, jsxs } from "../src/jsx/jsx-runtime.js";
import { jsxDEV } from "../src/jsx/jsx-dev-runtime.js";
import { signal } from "../src/index.js";
import { coreRuntime } from "../src/core/core-runtime.js";
import { createElement as createSignalAwareElement } from "../src/jsx.js";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("Signal children, props, and refs", () => {
  it("updates a signal child without rerendering its parent", () => {
    const source = signal("before");
    const parentRenders = vi.fn();

    function Parent() {
      parentRenders();
      return <span>{source}</span>;
    }

    render(<Parent />);
    expect(screen.getByText("before")).toBeTruthy();
    expect(parentRenders).toHaveBeenCalledTimes(1);
    act(() => {
      source.value = "after";
    });
    expect(screen.getByText("after")).toBeTruthy();
    expect(parentRenders).toHaveBeenCalledTimes(1);
  });

  it("updates an SVG signal child without rerendering its parent", () => {
    const source = signal("before");
    const parentRenders = vi.fn();

    function Parent() {
      parentRenders();
      return (
        <svg aria-label="signal chart">
          <text>{source}</text>
        </svg>
      );
    }

    const view = render(<Parent />);
    const text = view.container.querySelector("text");
    expect(text?.textContent).toBe("before");
    expect(parentRenders).toHaveBeenCalledTimes(1);

    act(() => {
      source.value = "after";
    });
    expect(text?.textContent).toBe("after");
    expect(parentRenders).toHaveBeenCalledTimes(1);
  });

  it("updates an array-valued signal child without rerendering its parent", () => {
    const items = signal(["a", "b"]);
    const parentRenders = vi.fn();

    function Parent() {
      parentRenders();
      return <ul aria-label="signal list">{items}</ul>;
    }

    render(<Parent />);
    expect(screen.getByLabelText("signal list").textContent).toBe("ab");
    expect(parentRenders).toHaveBeenCalledTimes(1);

    act(() => {
      items.value = ["c", "d", "e"];
    });
    expect(screen.getByLabelText("signal list").textContent).toBe("cde");
    expect(parentRenders).toHaveBeenCalledTimes(1);
  });

  it("updates a signal child nested inside another signal without rerendering its parent", () => {
    const inner = signal("leaf");
    const outer = signal<string | typeof inner>(inner);
    const parentRenders = vi.fn();

    function Parent() {
      parentRenders();
      return <span aria-label="nested signal child">{outer}</span>;
    }

    render(<Parent />);
    expect(screen.getByLabelText("nested signal child").textContent).toBe("leaf");
    expect(parentRenders).toHaveBeenCalledTimes(1);

    act(() => {
      inner.value = "changed";
    });
    expect(screen.getByLabelText("nested signal child").textContent).toBe("changed");
    expect(parentRenders).toHaveBeenCalledTimes(1);
  });

  it("follows the new signal and releases the old one when a signal child is replaced", () => {
    const first = signal("first");
    const second = signal("second");

    function Parent({ source }: { source: typeof first }) {
      return <span aria-label="replaced signal child">{source}</span>;
    }

    const view = render(<Parent source={first} />);
    expect(screen.getByLabelText("replaced signal child").textContent).toBe("first");

    view.rerender(<Parent source={second} />);
    expect(screen.getByLabelText("replaced signal child").textContent).toBe("second");
    expect(coreRuntime.hasSubscribers(first)).toBe(false);
    expect(coreRuntime.hasSubscribers(second)).toBe(true);

    act(() => {
      first.value = "stale";
    });
    expect(screen.getByLabelText("replaced signal child").textContent).toBe("second");
    act(() => {
      second.value = "changed";
    });
    expect(screen.getByLabelText("replaced signal child").textContent).toBe("changed");
  });

  it("updates className safely on a tag shared by the HTML and SVG namespaces", () => {
    const className = signal("before");

    render(
      <svg aria-label="shared namespace host">
        <a aria-label="svg link" className={className} />
      </svg>,
    );
    const link = screen.getByLabelText("svg link");
    expect(link.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(link.getAttribute("class")).toBe("before");

    act(() => {
      className.value = "after";
    });
    expect(link.getAttribute("class")).toBe("after");
  });

  it("binds the shared props on SVG and MathML hosts as attributes", () => {
    const id = signal("a");
    const hidden = signal(true);
    const opacity = signal(0.5);

    render(
      <svg aria-label="svg host">
        <circle aria-label="circle" id={id} style={{ opacity }} />
        {createSignalAwareElement("rect", { "aria-label": "rect", hidden }) as ReactNode}
      </svg>,
    );
    const circle = screen.getByLabelText("circle");
    expect(circle.getAttribute("id")).toBe("a");
    const rect = screen.getByLabelText("rect");
    expect(rect.hasAttribute("hidden")).toBe(true);
    expect(circle.style.opacity).toBe("0.5");

    act(() => {
      id.value = "b";
      hidden.value = false;
      opacity.value = 1;
    });
    expect(circle.getAttribute("id")).toBe("b");
    expect(rect.hasAttribute("hidden")).toBe(false);
    expect(circle.style.opacity).toBe("1");
  });

  it("rejects two-way bindings and unsupported signal props on non-HTML hosts", () => {
    // The development entry runs the static misuse checks; the production `jsx` does not.
    const development = (type: Parameters<typeof jsxDEV>[0], props: Record<string, unknown>) =>
      jsxDEV(type, props, undefined, false, undefined, undefined);
    expect(() => development("circle", { bindValue: signal("x") })).toThrow(
      /text-like, number, or range input\/textarea\/select only/,
    );
    expect(() => development("circle", { bindChecked: signal(true) })).toThrow(/checkbox only/);
    expect(() => development("circle", { r: signal(1) })).toThrow(/does not support Signal-valued r props on <circle>/);
  });

  it("does not unwrap a signal passed as a React component prop", () => {
    const source = signal("value");
    const childRenders = vi.fn();

    function Child({ value }: { value: typeof source }) {
      childRenders();
      return <output data-testid="component-prop">{value === source ? "signal" : "unwrapped"}</output>;
    }

    function Parent() {
      return <Child value={source} />;
    }

    render(<Parent />);
    expect(screen.getByTestId("component-prop").textContent).toBe("signal");
    expect(childRenders).toHaveBeenCalledTimes(1);
    act(() => {
      source.value = "changed";
    });
    expect(screen.getByTestId("component-prop").textContent).toBe("signal");
    expect(childRenders).toHaveBeenCalledTimes(1);
  });

  it("passes a signal child to a custom component without changing identity", () => {
    const source = signal("child");
    const childRenders = vi.fn();

    function Child({ children }: { children?: unknown }) {
      childRenders();
      return <output aria-label="child-identity">{children === source ? "same" : "different"}</output>;
    }

    render(<Child>{source}</Child>);
    expect(screen.getByLabelText("child-identity").textContent).toBe("same");
    expect(childRenders).toHaveBeenCalledTimes(1);
    act(() => {
      source.value = "updated";
    });
    expect(screen.getByLabelText("child-identity").textContent).toBe("same");
    expect(childRenders).toHaveBeenCalledTimes(1);
  });

  it("stops host signal prop updates after unmount", () => {
    const title = signal("attached");

    function Host() {
      return (
        <span aria-label="detached host" title={title}>
          host
        </span>
      );
    }

    const view = render(<Host />);
    const node = screen.getByLabelText("detached host") as HTMLSpanElement;
    expect(node.title).toBe("attached");
    view.unmount();
    title.value = "after unmount";
    expect(node.title).toBe("attached");
  });

  it("balances callback ref setup and cleanup for a host signal binding", () => {
    const title = signal("attached");
    const setups = vi.fn();
    const cleanups = vi.fn();

    function Host() {
      return (
        <span
          aria-label="ref host"
          title={title}
          ref={(node) => {
            if (!node) return;
            setups();
            return cleanups;
          }}
        >
          host
        </span>
      );
    }

    const view = render(<Host />);
    expect(setups).toHaveBeenCalledTimes(1);
    view.unmount();
    expect(cleanups).toHaveBeenCalledTimes(setups.mock.calls.length);
  });

  it("keeps a StrictMode host binding live for one update and inert after unmount", () => {
    const title = signal("before");
    const setups = vi.fn();
    const cleanups = vi.fn();

    function Host() {
      return (
        <StrictMode>
          <span
            aria-label="strict host"
            title={title}
            ref={(node) => {
              if (!node) return;
              setups();
              return cleanups;
            }}
          >
            host
          </span>
        </StrictMode>
      );
    }

    const view = render(<Host />);
    const node = screen.getByLabelText("strict host") as HTMLSpanElement;
    expect(node.title).toBe("before");
    act(() => {
      title.value = "after";
    });
    expect(node.title).toBe("after");

    view.unmount();
    const cleanupCount = cleanups.mock.calls.length;
    title.value = "after unmount";
    // Detaching hands the node back to the value React rendered, and the
    // binding no longer follows the signal.
    expect(node.title).toBe("before");
    expect(cleanups).toHaveBeenCalledTimes(setups.mock.calls.length);
    expect(cleanupCount).toBe(setups.mock.calls.length);
  });

  it("sets an object ref to the host node and clears it on unmount", () => {
    const title = signal("attached");
    const userRef = createRef<HTMLSpanElement>();

    const view = render(
      <span aria-label="object ref host" title={title} ref={userRef}>
        host
      </span>,
    );
    expect(userRef.current).not.toBeNull();
    expect(userRef.current?.title).toBe("attached");

    view.unmount();
    expect(userRef.current).toBeNull();
  });

  it("preserves factory keys and signal identity for custom component props and children", () => {
    const source = signal("child");

    function Child(_props: { value: typeof source; children: typeof source }) {
      return null;
    }

    const single = jsx(Child, { value: source, children: source }, "single-key");
    const many = jsxs(Child, { value: source, children: [source, "tail"] }, "many-key");
    const dev = jsxDEV(Child, { value: source, children: source }, "dev-key", false, undefined, undefined);
    const readProps = (element: { props: unknown }) =>
      element.props as {
        value: typeof source;
        children: unknown;
      };
    const singleProps = readProps(single);
    const manyProps = readProps(many);
    const devProps = readProps(dev);

    expect(single.key).toBe("single-key");
    expect(singleProps.value).toBe(source);
    expect(singleProps.children).toBe(source);
    expect(many.key).toBe("many-key");
    expect(manyProps.value).toBe(source);
    expect((manyProps.children as unknown[])[0]).toBe(source);
    expect(dev.key).toBe("dev-key");
    expect(devProps.value).toBe(source);
    expect(devProps.children).toBe(source);
  });
});

// `transformProps` (see src/runtime/jsx.ts) used to unconditionally shallow-copy
// every element's props, even when nothing downstream ever read the copy: a
// non-reactive custom component's props are never touched after the copy, and
// a plain host element with nothing reactive in it has nothing for the copy to
// change either. These tests pin the resulting fast paths -- the original
// props object is passed straight through to the real factory, uncopied and
// unmutated -- alongside the cases that still require a copy (a reactive host
// prop or a signal/array Fragment child), which must keep working exactly as
// before.
describe("JSX pragma: uncopied-props fast path", () => {
  it("passes a non-reactive custom component's props straight through, uncopied", () => {
    const original = { label: "hello", count: 1 };
    const element = jsx(
      function Widget() {
        return null;
      },
      original,
      undefined,
    );
    expect(element.props).toBe(original);
  });

  it("renders a non-reactive custom component with plain props unchanged", () => {
    function Label({ text, count }: { text: string; count: number }) {
      return (
        <span aria-label="plain label">
          {text}:{count}
        </span>
      );
    }

    render(<Label text="score" count={5} />);
    expect(screen.getByLabelText("plain label").textContent).toBe("score:5");
  });

  it("passes a plain host element's props straight through, uncopied, when nothing is reactive", () => {
    const original = { id: "box", title: "hello", "data-count": 3 };
    const element = jsx("div", original, undefined);
    expect(element.props).toBe(original);
  });

  it("renders a host element with only plain string/number props exactly as before", () => {
    render(<div aria-label="plain box" id="my-id" tabIndex={3} data-count={7} />);
    const node = screen.getByLabelText("plain box");
    expect(node.id).toBe("my-id");
    expect(node.tabIndex).toBe(3);
    expect(node.dataset.count).toBe("7");
  });

  it("passes a Fragment's props straight through, uncopied, when children need no normalization", () => {
    const original = { children: "hello" };
    const element = jsx(Fragment, original, undefined);
    expect(element.props).toBe(original);
  });

  it("still builds a fresh props object for a host element with a reactive prop", () => {
    const disabled = signal(true);
    const original: Record<string, unknown> = { "aria-label": "reactive box", disabled };

    const element = jsx("button", original, undefined);
    // A binding was found, so the element keeps its host type but gets a
    // transformed props copy carrying the binding ref -- proving the fast path
    // was correctly skipped, not merely that some object happens to differ.
    expect(element.type).toBe("button");
    expect(element.props).not.toBe(original);
    expect(typeof (element.props as { ref?: unknown }).ref).toBe("function");
    // The original object itself must never be mutated, even though a copy
    // was required.
    expect(original.disabled).toBe(disabled);
  });

  it("never mutates the original props object for a two-way bound value", () => {
    const text = signal("initial");
    const original: Record<string, unknown> = { "aria-label": "two-way field", bindValue: text, onChange: () => {} };

    render(jsx("input", original, undefined));
    expect(original.bindValue).toBe(text);
    expect("defaultValue" in original).toBe(false);
  });

  it("normalizes a signal passed directly as a Fragment's children", () => {
    const source = signal("before");

    function Parent() {
      return <>{source}</>;
    }

    const view = render(<Parent />);
    expect(view.container.textContent).toBe("before");

    act(() => {
      source.value = "after";
    });
    expect(view.container.textContent).toBe("after");
  });
});
