/** @jsxImportSource react-fine-grained-signals/jsx */
// @vitest-environment jsdom

import { Activity, act, startTransition, use } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { batch, effect, isSignal, linkedSignal, signal, useLinkedSignal, useSignalValue } from "../src/index.js";
import type { Signal } from "../src/index.js";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("linkedSignal", () => {
  it("shows the computed value until written, and drops the write when the source changes", () => {
    const role = signal("editor");
    const selected = linkedSignal(() => role.value);
    expect(isSignal(selected)).toBe(true);
    expect(selected.value).toBe("editor");

    selected.value = "admin";
    expect(selected.value).toBe("admin");
    expect(selected.peek()).toBe("admin");

    role.value = "viewer";
    expect(selected.value).toBe("viewer");
  });

  it("notifies subscribers of writes and of the reset, and not of an unchanged write", () => {
    const role = signal("editor");
    const selected = linkedSignal(() => role.value);
    const seen: string[] = [];
    const stop = effect(() => {
      seen.push(selected.value);
    });

    selected.value = "admin";
    selected.value = "admin";
    role.value = "viewer";
    selected.value = "viewer";
    stop();

    expect(seen).toEqual(["editor", "admin", "viewer"]);
  });

  it("does not bring a dropped write back when the source returns to an earlier value", () => {
    const role = signal("editor");
    const selected = linkedSignal(() => role.value);
    selected.value = "admin";
    role.value = "viewer";
    expect(selected.value).toBe("viewer");

    role.value = "editor";
    expect(selected.value).toBe("editor");
  });

  it("keeps a write when the source changes and comes back before anything reads it", () => {
    const role = signal("editor");
    const selected = linkedSignal(() => role.value);
    selected.value = "admin";
    role.value = "viewer";
    role.value = "editor";
    expect(selected.value).toBe("admin");
  });

  it("compares at reads: a change undone before the next read keeps the write, one a read saw drops it", () => {
    const source = signal("a");
    const linked = linkedSignal(() => source.value);
    expect(linked.value).toBe("a");
    linked.value = "x";

    batch(() => {
      source.value = "b";
      source.value = "a";
    });
    expect(linked.value).toBe("x");

    source.value = "b";
    expect(linked.value).toBe("b");
    source.value = "a";
    expect(linked.value).toBe("a");
  });

  it("drops a write once an effect has read the change, even if the source then returns", () => {
    const source = signal("a");
    const linked = linkedSignal(() => source.value);
    const seen: string[] = [];
    const dispose = effect(() => {
      seen.push(linked.value);
    });
    linked.value = "x";
    source.value = "b";
    source.value = "a";
    expect(linked.value).toBe("a");
    expect(seen).toEqual(["a", "x", "b", "a"]);
    dispose();
  });

  it("drops a write when the source changes inside the batch that made it", () => {
    const role = signal("editor");
    const selected = linkedSignal(() => role.value);
    batch(() => {
      selected.value = "admin";
      role.value = "viewer";
    });
    expect(selected.value).toBe("viewer");
  });

  it("keeps a write made before the first read until the source changes", () => {
    const role = signal("editor");
    const selected = linkedSignal(() => role.value);
    selected.value = "admin";
    expect(selected.value).toBe("admin");

    role.value = "viewer";
    expect(selected.value).toBe("viewer");
  });

  it("keeps a write while a source signal changes but the computed value does not", () => {
    const role = signal<string | undefined>("editor");
    const fallback = signal(0);
    const selected = linkedSignal(() => {
      void fallback.value;
      return role.value ?? "editor";
    });
    selected.value = "admin";

    fallback.value = 1;
    expect(selected.value).toBe("admin");
    role.value = undefined;
    expect(selected.value).toBe("admin");

    role.value = "viewer";
    expect(selected.value).toBe("viewer");
  });

  it("keeps a write when its last reader leaves and a computation building a new array is read again", () => {
    const items = signal([1, 2, 3]);
    let runs = 0;
    const picked = linkedSignal(() => {
      runs += 1;
      return items.value.filter((item) => item > 1);
    });
    const stop = effect(() => {
      void picked.value;
    });
    picked.value = [9];
    stop();
    expect(picked.value).toEqual([9]);
    expect(runs).toBe(1);
    // A source change while nothing reads still drops it.
    items.value = [1, 2];
    expect(picked.value).toEqual([2]);
  });

  it("rethrows a failing computation from reads but not from writes", () => {
    const role = signal<string | Error>(new Error("not loaded"));
    const selected = linkedSignal(() => {
      const value = role.value;
      if (value instanceof Error) throw value;
      return value;
    });
    expect(() => selected.value).toThrow("not loaded");

    expect(() => {
      selected.value = "admin";
    }).not.toThrow();
    expect(() => selected.value).toThrow("not loaded");

    role.value = "editor";
    expect(selected.value).toBe("editor");
  });
});

describe("useLinkedSignal", () => {
  type Role = "admin" | "editor" | "viewer";
  const roles: readonly Role[] = ["admin", "editor", "viewer"];

  function RolePicker({ role, onRender }: { role: Role | undefined; onRender?: () => void }) {
    onRender?.();
    const selected = useLinkedSignal<Role>(() => role ?? "editor", [role]);
    return (
      <form aria-label="role">
        {roles.map((value) => (
          <input key={value} type="radio" name="role" value={value} aria-label={value} bindValue={selected} />
        ))}
      </form>
    );
  }

  function checked(): Role | undefined {
    return roles.find((value) => (screen.getByLabelText(value) as HTMLInputElement).checked);
  }

  it("binds a radio group that starts at the prop, takes the user's choice, and resets when the prop changes", () => {
    const view = render(<RolePicker role={undefined} />);
    expect(checked()).toBe("editor");

    view.rerender(<RolePicker role="viewer" />);
    expect(checked()).toBe("viewer");

    fireEvent.click(screen.getByLabelText("admin"));
    expect(checked()).toBe("admin");

    view.rerender(<RolePicker role="viewer" />);
    expect(checked()).toBe("admin");

    view.rerender(<RolePicker role="editor" />);
    expect(checked()).toBe("editor");
  });

  it("keeps the user's choice when a render with new dependencies is thrown away", async () => {
    const never = new Promise<never>(() => {});
    function SuspendingPicker({ role, wait }: { role: Role; wait: boolean }) {
      const selected = useLinkedSignal<Role>(() => role, [role]);
      if (wait) use(never);
      return (
        <form aria-label="role">
          {roles.map((value) => (
            <input key={value} type="radio" name="role" value={value} aria-label={value} bindValue={selected} />
          ))}
        </form>
      );
    }
    const view = render(<SuspendingPicker role="viewer" wait={false} />);
    fireEvent.click(screen.getByLabelText("admin"));
    expect(checked()).toBe("admin");

    // This render runs with ["editor"] and suspends inside the transition, so
    // React keeps the committed UI and later replaces the render.
    await act(async () => {
      startTransition(() => view.rerender(<SuspendingPicker role="editor" wait />));
    });
    expect(checked()).toBe("admin");
    await act(async () => {
      view.rerender(<SuspendingPicker role="viewer" wait={false} />);
    });
    expect(checked()).toBe("admin");
  });

  it("keeps the same signal and its write across renders that keep the dependencies", () => {
    const identities: Signal<Role>[] = [];
    function Reader({ role, label }: { role: Role; label: string }) {
      const selected = useLinkedSignal<Role>(() => role, [role]);
      identities.push(selected);
      return <output aria-label={label}>{useSignalValue(selected)}</output>;
    }
    const view = render(<Reader role="viewer" label="a" />);
    act(() => {
      identities[0]!.value = "admin";
    });
    view.rerender(<Reader role="viewer" label="b" />);
    expect(screen.getByLabelText("b").textContent).toBe("admin");
    expect(new Set(identities).size).toBe(1);

    view.rerender(<Reader role="editor" label="b" />);
    expect(screen.getByLabelText("b").textContent).toBe("editor");
    expect(new Set(identities).size).toBe(2);
  });

  it("renders once when the dependency changes", () => {
    const onRender = vi.fn();
    const view = render(<RolePicker role={undefined} onRender={onRender} />);
    onRender.mockClear();

    view.rerender(<RolePicker role="admin" onRender={onRender} />);
    expect(onRender).toHaveBeenCalledTimes(1);
    expect(checked()).toBe("admin");
  });

  it("keeps its identity and resets when a signal read by the computation changes", () => {
    const role = signal<Role>("editor");
    const identities: Signal<Role>[] = [];
    let selected!: Signal<Role>;
    function Reader() {
      selected = useLinkedSignal(() => role.value);
      identities.push(selected);
      return <output aria-label="selected">{useSignalValue(selected)}</output>;
    }
    render(<Reader />);

    act(() => {
      selected.value = "admin";
    });
    expect(screen.getByLabelText("selected").textContent).toBe("admin");

    act(() => {
      role.value = "viewer";
    });
    expect(screen.getByLabelText("selected").textContent).toBe("viewer");
    expect(new Set(identities).size).toBe(1);
  });

  it("treats omitted and empty dependencies as the same", () => {
    const identities: unknown[] = [];
    function Reader({ dependencies }: { dependencies: number[] | undefined }) {
      const value = useLinkedSignal(() => 1, dependencies);
      identities.push(value);
      return <output>{useSignalValue(value)}</output>;
    }
    const view = render(<Reader dependencies={undefined} />);
    view.rerender(<Reader dependencies={[]} />);
    expect(new Set(identities).size).toBe(1);
  });

  it("keeps a draft edited under Activity through a hide and show", () => {
    const user = signal({ name: "Ada" });
    let draft: Signal<{ name: string }> | undefined;
    function Editor({ value }: { value: Signal<{ name: string }> }) {
      return <output aria-label="draft">{useSignalValue(value).name}</output>;
    }
    function Page({ mode }: { mode: "visible" | "hidden" }) {
      // A new object on every run: only a re-run of the computation drops the write.
      draft = useLinkedSignal(() => ({ ...user.value }));
      return (
        <Activity mode={mode}>
          <Editor value={draft} />
        </Activity>
      );
    }
    const view = render(<Page mode="visible" />);
    act(() => {
      draft!.value = { name: "Grace" };
    });
    view.rerender(<Page mode="hidden" />);
    view.rerender(<Page mode="visible" />);
    expect(screen.getByLabelText("draft").textContent).toBe("Grace");
    act(() => {
      user.value = { name: "Lin" };
    });
    expect(screen.getByLabelText("draft").textContent).toBe("Lin");
  });

  it("reports a dependency length change", () => {
    function Reader({ dependencies }: { dependencies: number[] }) {
      const value = useLinkedSignal(() => 1, dependencies);
      return <output>{useSignalValue(value)}</output>;
    }
    vi.spyOn(console, "error").mockImplementation(() => {});
    const view = render(<Reader dependencies={[1]} />);
    expect(() => view.rerender(<Reader dependencies={[1, 2]} />)).toThrow(
      /useLinkedSignal: dependencies length changed from 1 to 2/,
    );
  });
});
