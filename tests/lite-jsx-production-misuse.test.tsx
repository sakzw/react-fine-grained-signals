/** @jsxImportSource react-fine-grained-signals/jsx/lite */
// @vitest-environment jsdom

// The static misuse checks of the lite JSX runtime run only from the development
// entry (`jsxDEV`, see `src/runtime/lite-jsx-validate.ts`). This file pins what
// the production entry (`jsx`/`jsxs`) and the classic `createElement` do instead:
// no throw at element creation, a binding never reaches React or the DOM, and
// nothing subscribes to, writes to, or loops on a misused Signal.

import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "../src/jsx/lite.js";
import { jsx, jsxs } from "../src/jsx/lite/jsx-runtime.js";
import { jsxDEV } from "../src/jsx/lite/jsx-dev-runtime.js";
import { signal } from "../src/index.js";
import { validateLiteHostProps } from "../src/runtime/lite-jsx-validate.js";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

type Props = Record<string, unknown>;
const production = (type: Parameters<typeof jsx>[0], props: Props) => jsx(type, props);
const development = (type: Parameters<typeof jsxDEV>[0], props: Props) =>
  jsxDEV(type, props, undefined, false, undefined, undefined);

describe("the lite development entry validates, the production entry does not", () => {
  it("does not validate non-host elements, in either entry", () => {
    const source = signal("a");
    function Component(props: Props) {
      return <output>{String(props.bindValue)}</output>;
    }
    expect(() => validateLiteHostProps(Component, { bindValue: source, title: source })).not.toThrow();
    expect(() => development(Component, { bindValue: source, title: source })).not.toThrow();
  });

  it("validates before it transforms, with the production result for valid props", () => {
    const source = signal("a");
    const props = { id: "x", children: [source, " tail"] } satisfies Props;
    const fromDevelopment = development("div", props);
    const fromProduction = production("div", props);
    expect(Object.keys(fromDevelopment.props as object)).toEqual(Object.keys(fromProduction.props as object));
    expect((fromProduction.props as Props).id).toBe("x");
  });
});

describe("production behavior of the moved lite checks", () => {
  it("bindValue/bindChecked on any host create an element without them and never reach the DOM", () => {
    const text = signal("a");
    const flag = signal(true);
    const created = [
      production("input", { bindValue: text }),
      production("input", { type: "checkbox", bindChecked: flag }),
      production("textarea", { bindValue: text }),
      production("select", { bindValue: text }),
      production("div", { bindValue: text, bindChecked: flag }),
      production("x-widget" as never, { bindValue: text }),
      jsxs("input", { bindValue: text, bindChecked: flag }),
      createElement("input", { bindValue: text }),
      createElement("input", { bindChecked: flag }),
    ];
    for (const element of created) {
      const props = element.props as Props;
      expect("bindValue" in props || "bindChecked" in props).toBe(false);
    }
    const view = render(production("input", { "aria-label": "field", bindValue: text, bindChecked: flag }));
    const input = view.getByLabelText("field");
    expect(input.hasAttribute("bindvalue")).toBe(false);
    expect(input.hasAttribute("bindChecked")).toBe(false);
    expect(input.hasAttribute("bindchecked")).toBe(false);
  });

  it("a bound signal is left untouched: no write, no subscription, no loop", () => {
    const text = signal("a");
    const reads = vi.spyOn(text, "value", "get");
    const element = production("input", { bindValue: text });
    const view = render(element);
    view.rerender(element);
    expect(text.value).toBe("a");
    // Only this assertion's own read above: the runtime never read the signal.
    expect(reads).toHaveBeenCalledTimes(1);
  });

  it("a Signal passed to an unsupported host prop reaches React as the Signal object", () => {
    const title = signal("hello");
    expect(() => production("div", { title })).not.toThrow();
    expect(() => createElement("div", { title })).not.toThrow();
    expect((production("div", { title }).props as Props).title).toBe(title);
    expect((production("input", { value: title }).props as Props).value).toBe(title);
    expect((production("x-widget" as never, { title }).props as Props).title).toBe(title);

    // React stringifies it, so the misuse is visible in the DOM and nothing subscribes.
    const view = render(production("a", { "aria-label": "link", href: title }));
    expect(view.getByLabelText("link").getAttribute("href")).toBe("[object Object]");
  });

  it("a Signal inside style reaches React as a style value without throwing", () => {
    const color = signal("red");
    expect(() => production("div", { style: { color } })).not.toThrow();
    expect(() => createElement("div", { style: { color } })).not.toThrow();
    expect(((production("div", { style: { color } }).props as Props).style as Props).color).toBe(color);
    expect(() => render(production("div", { "aria-label": "styled", style: { color } }))).not.toThrow();
  });

  it("still normalizes Signal children, which is not a misuse", () => {
    const text = signal("child");
    const view = render(production("output", { bindValue: text, children: text }));
    expect(view.container.textContent).toBe("child");
  });
});
