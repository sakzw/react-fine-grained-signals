/** @jsxImportSource react-fine-grained-signals/jsx */
// @vitest-environment jsdom

// The static misuse checks of the full JSX runtime run only from the development
// entry (`jsxDEV`, see `src/runtime/jsx-validate.ts`). This file pins what the
// production entry (`jsx`/`jsxs`) and the classic `createElement` do instead, so
// that behavior is deliberate: no throw at element creation, no crash loop, and
// no corruption of the bound signal.

import { act } from "react";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { jsx, jsxs } from "../src/jsx/jsx-runtime.js";
import { jsxDEV } from "../src/jsx/jsx-dev-runtime.js";
import { createElement } from "../src/jsx.js";
import { computed, signal } from "../src/index.js";
import { validateHostProps } from "../src/runtime/jsx-validate.js";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

type Props = Record<string, unknown>;
const production = (type: Parameters<typeof jsx>[0], props: Props) => jsx(type, props);
const development = (type: Parameters<typeof jsxDEV>[0], props: Props) =>
  jsxDEV(type, props, undefined, false, undefined, undefined);

function nextTask(): Promise<void> {
  return act(async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });
}

/** Runs `action` and returns the errors the window reported for listeners that threw. */
async function reportedErrors(action: () => void): Promise<unknown[]> {
  const errors: unknown[] = [];
  const onError = (event: ErrorEvent) => {
    errors.push(event.error);
    event.preventDefault();
  };
  window.addEventListener("error", onError);
  const consoleErrors = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    action();
    await nextTask();
  } finally {
    window.removeEventListener("error", onError);
    consoleErrors.mockRestore();
  }
  return errors;
}

describe("the development entry validates, the production entry does not", () => {
  it("compiles the tests' own JSX to jsxDEV, which validates", () => {
    const text = signal("a");
    // @ts-expect-error `value` next to `bindValue` is a type error.
    expect(() => <input bindValue={text} value="a" />).toThrow(/bindValue cannot be combined/);
  });

  it("does not validate non-host elements, in either entry", () => {
    function Component(props: Props) {
      return <output>{String(props.bindValue)}</output>;
    }
    expect(() => validateHostProps(Component, { bindValue: signal("a"), value: "a" })).not.toThrow();
    expect(() => development(Component, { value: signal("a") })).not.toThrow();
  });

  it("validates before it transforms, with the production result for valid props", () => {
    const text = signal("a");
    const props = { type: "text", bindValue: text } satisfies Props;
    const fromDevelopment = development("input", props);
    const fromProduction = production("input", props);
    expect(fromDevelopment.props).toMatchObject({ type: "text", defaultValue: "a" });
    expect(Object.keys(fromDevelopment.props as object)).toEqual(Object.keys(fromProduction.props as object));
    expect("bindValue" in (fromProduction.props as object)).toBe(false);
  });
});

describe("production behavior of the moved checks", () => {
  it("conflicting React props: bindValue/bindChecked together, with value/defaultValue/checked/defaultChecked", () => {
    const text = signal("a");
    const flag = signal(true);
    const list = signal<string[]>([]);
    const created = [
      production("input", { bindValue: text, value: "a" }),
      production("textarea", { bindValue: text, defaultValue: "a" }),
      production("select", { bindValue: text, defaultValue: "a" }),
      production("input", { type: "checkbox", bindChecked: flag, checked: true }),
      production("input", { type: "checkbox", bindChecked: flag, defaultChecked: true }),
      production("input", { type: "radio", name: "r", value: "a", defaultChecked: true, bindValue: text }),
      production("input", { type: "checkbox", value: "a", bindValue: list, bindChecked: flag }),
      jsxs("input", { bindValue: text, bindChecked: flag }),
      createElement("input", { bindValue: text, value: "a" }),
    ];
    for (const element of created) {
      const props = element.props as Props;
      expect("bindValue" in props || "bindChecked" in props).toBe(false);
    }
    // React keeps the prop the author passed; the binding adds its uncontrolled counterpart.
    expect((created[0]!.props as Props).value).toBe("a");
    expect((created[0]!.props as Props).defaultValue).toBe("a");
    expect((created[3]!.props as Props).checked).toBe(true);
    expect((created[3]!.props as Props).defaultChecked).toBe(true);
  });

  it("conflicting props still mount and the signal keeps following typing without a loop", async () => {
    const text = signal("a");
    const consoleErrors = vi.spyOn(console, "error").mockImplementation(() => {});
    const view = render(production("input", { "aria-label": "both", bindValue: text, value: "a" }));
    const input = view.getByLabelText("both") as HTMLInputElement;
    fireEvent.input(input, { target: { value: "typed" } });
    expect(text.value).toBe("typed");
    await nextTask();
    expect(text.value).toBe("typed");
    consoleErrors.mockRestore();
  });

  it("a binding on a host that cannot hold it is inert, even with form controls inside", async () => {
    const text = signal("a");
    const flag = signal(true);
    const date = signal("2020-01-01");
    const writes = vi.fn();
    const view = render(
      <div>
        {production("div", {
          "aria-label": "wrapper",
          bindValue: text,
          bindChecked: flag,
          children: production("input", { "aria-label": "inner", onInput: writes }),
        })}
        {production("input", { "aria-label": "radio", type: "radio", bindChecked: flag })}
        {production("select", { "aria-label": "select checked", bindChecked: flag })}
      </div>,
    );
    const wrapper = view.getByLabelText("wrapper");
    expect(wrapper.hasAttribute("bindvalue")).toBe(false);
    expect(wrapper.hasAttribute("bindchecked")).toBe(false);
    fireEvent.input(view.getByLabelText("inner"), { target: { value: "typed" } });
    fireEvent.click(view.getByLabelText("inner"));
    fireEvent.click(view.getByLabelText("radio"));
    fireEvent.click(view.getByLabelText("select checked"));
    await nextTask();
    // Nothing the inert bindings could listen to reached the signals.
    expect(writes).toHaveBeenCalledOnce();
    expect(text.value).toBe("a");
    expect(flag.value).toBe(true);
    // `date` is a text-like control the production runtime binds as text.
    const dateView = render(production("input", { "aria-label": "date", type: "date", bindValue: date }));
    const dateInput = dateView.getByLabelText("date") as HTMLInputElement;
    expect(dateInput.value).toBe("2020-01-01");
    fireEvent.input(dateInput, { target: { value: "2021-02-03" } });
    expect(date.value).toBe("2021-02-03");
  });

  it("a non-HTML host with a binding creates an element without it", () => {
    const element = production("circle", { bindValue: signal("x"), bindChecked: signal(true), r: 1 });
    expect(element.props).toEqual({ r: 1 });
  });

  it("a Signal passed to a prop that cannot be bound reaches React as the Signal object", () => {
    const href = signal("/signal-url");
    const value = signal("v");
    const checked = signal(true);
    expect(() => production("a", { href })).not.toThrow();
    expect(() => createElement("a", { href })).not.toThrow();
    expect((production("a", { href }).props as Props).href).toBe(href);
    expect((production("svg", { viewBox: signal("0 0 1 1") }).props as Props).viewBox).toBeDefined();
    expect((production("input", { value }).props as Props).value).toBe(value);
    expect((production("input", { checked }).props as Props).checked).toBe(checked);

    // React stringifies it (the Signal object has no string form of its own), so the
    // misuse is visible in the DOM and nothing subscribes or loops.
    const view = render(production("a", { "aria-label": "link", href }));
    expect(view.getByLabelText("link").getAttribute("href")).toBe("[object Object]");
  });

  it("a read-only signal is bound; the first user edit raises the native setter TypeError and the DOM resyncs", async () => {
    const source = signal("start");
    const readonly = computed(() => source.value);
    const flag = computed(() => true);
    const view = render(
      <div>
        {production("input", { "aria-label": "text", bindValue: readonly })}
        {production("input", { "aria-label": "check", type: "checkbox", bindChecked: flag })}
      </div>,
    );
    const text = view.getByLabelText("text") as HTMLInputElement;
    const check = view.getByLabelText("check") as HTMLInputElement;
    expect(text.value).toBe("start");
    expect(check.checked).toBe(true);

    const typed = await reportedErrors(() => {
      fireEvent.input(text, { target: { value: "typed" } });
    });
    expect(typed).toHaveLength(1);
    expect(typed[0]).toBeInstanceOf(TypeError);
    expect((typed[0] as TypeError).message).toMatch(/Cannot set property value|which has only a getter|read.?only/i);
    expect(text.value).toBe("start");
    expect(source.value).toBe("start");

    const clicked = await reportedErrors(() => {
      fireEvent.click(check);
    });
    expect(clicked).toHaveLength(1);
    expect(clicked[0]).toBeInstanceOf(TypeError);
    expect(check.checked).toBe(true);

    // The binding stays usable: a later source change still shows.
    act(() => {
      source.value = "changed";
    });
    expect(text.value).toBe("changed");
  });

  it("a bound value that is not a signal throws the native peek TypeError at creation, not an old message", () => {
    const attempt = () => production("input", { bindValue: "plain" });
    expect(attempt).toThrow(TypeError);
    expect(attempt).not.toThrow(/requires writable signal/);
  });

  it("a radio group without a name still works through its shared signal", async () => {
    const selected = signal("a");
    const view = render(
      <div>
        {production("input", { "aria-label": "a", type: "radio", value: "a", bindValue: selected })}
        {production("input", { "aria-label": "b", type: "radio", value: "b", bindValue: selected })}
      </div>,
    );
    const a = view.getByLabelText("a") as HTMLInputElement;
    const b = view.getByLabelText("b") as HTMLInputElement;
    expect([a.checked, b.checked]).toEqual([true, false]);
    fireEvent.click(b);
    await nextTask();
    expect(selected.value).toBe("b");
    expect([a.checked, b.checked]).toEqual([false, true]);
    fireEvent.click(a);
    await nextTask();
    expect(selected.value).toBe("a");
    expect([a.checked, b.checked]).toEqual([true, false]);
    // No name means no native group: a name-less radio is not part of form data.
    expect(a.name).toBe("");
  });

  it("keeps the data checks in production", () => {
    const text = signal("a");
    const list = signal<string[]>(["a"]);
    expect(() => production("select", { bindValue: list })).toThrow(/Invalid select bindValue/);
    expect(() => production("select", { multiple: true, bindValue: text })).toThrow(/Invalid select bindValue/);
    expect(() => production("input", { type: "checkbox", value: "a", bindValue: text })).toThrow(/array of strings/);
    expect(() => production("input", { type: "radio", name: "r", value: "a", bindValue: list })).toThrow(
      /Radio bindValue requires a string/,
    );
    expect(() => production("input", { type: "checkbox", bindValue: list })).toThrow(/requires a string value option/);
    expect(() => production("input", { type: "radio", name: "r", bindValue: text })).toThrow(
      /requires a string value option/,
    );
  });
});
