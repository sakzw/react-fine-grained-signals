/** @jsxImportSource react-fine-grained-signals/jsx */
// @vitest-environment jsdom

import { act, createRef } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement as createSignalAwareElement } from "../src/jsx.js";
import { jsx } from "../src/jsx/jsx-runtime.js";
import { computed, signal, useComputed, useSignal } from "../src/index.js";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

// React DOM drops an element's own mouse handlers on these tags while the
// fiber's `props.disabled` is truthy, whatever the DOM says.
describe("Signal disabled on controls React gates", () => {
  it("delivers onClick once a disabled signal turns false, without re-rendering the owner", () => {
    const disabled = signal(true);
    const onClick = vi.fn();
    let ownerRenders = 0;
    function Owner() {
      ownerRenders += 1;
      return (
        <button type="button" disabled={disabled} onClick={onClick}>
          go
        </button>
      );
    }
    render(<Owner />);
    const button = screen.getByRole("button") as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();

    act(() => {
      disabled.value = false;
    });
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);

    act(() => {
      disabled.value = true;
    });
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(ownerRenders).toBe(1);
    expect(screen.getByRole("button")).toBe(button);
  });

  it("follows a radio-driven computed, as in the reported repro", () => {
    const onClick = vi.fn();
    function Repro() {
      const choice = useSignal("a");
      const isSame = useComputed(() => choice.value === "a");
      return (
        <>
          <input type="radio" name="x" value="a" bindValue={choice} />
          <input type="radio" name="x" value="b" bindValue={choice} />
          <button type="button" disabled={isSame} onClick={onClick}>
            change
          </button>
        </>
      );
    }
    render(<Repro />);
    const second = screen.getAllByRole("radio")[1] as HTMLInputElement;
    act(() => {
      fireEvent.click(second);
    });
    const button = screen.getByRole("button") as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("keeps the user's ref and the element's other bindings", () => {
    const disabled = signal(true);
    const title = signal("first");
    const text = signal("x");
    const ref = createRef<HTMLInputElement>();
    const onMouseDown = vi.fn();
    render(<input ref={ref} disabled={disabled} title={title} bindValue={text} onMouseDown={onMouseDown} />);
    const input = screen.getByRole("textbox") as HTMLInputElement;
    expect(ref.current).toBe(input);
    expect(input.value).toBe("x");

    act(() => {
      disabled.value = false;
      title.value = "second";
      text.value = "y";
    });
    expect(input.disabled).toBe(false);
    expect(input.title).toBe("second");
    expect(input.value).toBe("y");
    fireEvent.mouseDown(input);
    expect(onMouseDown).toHaveBeenCalledTimes(1);
  });

  it("applies to the classic createElement fallback", () => {
    const disabled = signal(true);
    const onClick = vi.fn();
    render(createSignalAwareElement("button", { type: "button", disabled, onClick, key: "k" }, "go"));
    const button = screen.getByRole("button") as HTMLButtonElement;
    act(() => {
      disabled.value = false;
    });
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("server-renders the current value and hydrates without a mismatch", async () => {
    const disabled = signal(true);
    const onClick = vi.fn();
    const app = () => (
      <button type="button" disabled={computed(() => disabled.value)} onClick={onClick}>
        go
      </button>
    );
    const html = renderToString(app());
    expect(html).toContain("disabled");

    const container = document.createElement("div");
    container.innerHTML = html;
    document.body.append(container);
    const consoleError = vi.spyOn(console, "error");
    const root = await act(async () => hydrateRoot(container, app()));
    expect(consoleError).not.toHaveBeenCalled();

    const button = container.querySelector("button") as HTMLButtonElement;
    act(() => {
      disabled.value = false;
    });
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
    act(() => root.unmount());
    container.remove();
  });

  it("keeps the direct binding when the element has no handler React would drop", () => {
    const disabled = signal(true);
    const text = signal("x");
    const onParentClick = vi.fn();
    let ownerRenders = 0;
    function Owner() {
      ownerRenders += 1;
      return (
        <div onClick={onParentClick}>
          <input disabled={disabled} bindValue={text} />
          <button type="submit" disabled={disabled}>
            send
          </button>
        </div>
      );
    }
    const element = jsx("button", { disabled, children: "x" });
    expect(element.type).toBe("button");

    render(<Owner />);
    const input = screen.getByRole("textbox") as HTMLInputElement;
    const button = screen.getByRole("button") as HTMLButtonElement;
    disabled.value = false;
    // Written by the binding during the write, not at React's next commit.
    expect(input.disabled).toBe(false);
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    expect(onParentClick).toHaveBeenCalledTimes(1);
    expect(ownerRenders).toBe(1);
  });

  it("wraps for a capture or mouse handler, not only onClick", () => {
    const disabled = signal(true);
    expect(jsx("select", { disabled, onMouseDownCapture: () => {} }).type).not.toBe("select");
    expect(jsx("textarea", { disabled, onMouseEnter: () => {} }).type).not.toBe("textarea");
    expect(jsx("button", { disabled, onClick: undefined }).type).toBe("button");
    expect(jsx("button", { disabled, onKeyDown: () => {} }).type).toBe("button");
    expect(jsx("div", { disabled, onClick: () => {} }).type).toBe("div");
  });

  it("keeps binding disabled directly on tags React does not gate", () => {
    const disabled = signal(true);
    let ownerRenders = 0;
    function Owner() {
      ownerRenders += 1;
      return (
        <fieldset disabled={disabled}>
          <legend>group</legend>
        </fieldset>
      );
    }
    render(<Owner />);
    const fieldset = screen.getByRole("group") as HTMLFieldSetElement;
    act(() => {
      disabled.value = false;
    });
    expect(fieldset.disabled).toBe(false);
    expect(ownerRenders).toBe(1);
  });
});
