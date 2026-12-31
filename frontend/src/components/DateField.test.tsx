import { useState, type ComponentProps } from "react";
import { describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DateField } from "./DateField";
import { toSwissDate } from "../lib/swissDate";

type Props = Partial<ComponentProps<typeof DateField>>;

function Field({ initial = "", ...props }: Props & { initial?: string }) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <DateField label="When" value={value} onChange={setValue} {...props} />
      <button>elsewhere</button>
    </>
  );
}
function setup(props: ComponentProps<typeof Field> = {}) {
  render(<Field {...props} />);
  return userEvent.setup();
}
const field = () => screen.getByRole("textbox", { name: "When" });
const calendar = () => screen.queryByRole("dialog", { name: "Choose a date" });
const toggle = () => screen.getByRole("button", { name: "Open calendar" });
const dayButton = (name: string) => screen.getByRole("button", { name });

describe("DateField - the calendar", () => {
  it("opens on the field's month, and a click picks the day", async () => {
    const user = setup({ initial: "20.11.2026" });
    expect(calendar()).not.toBeInTheDocument();
    await user.click(toggle());
    expect(calendar()).toHaveTextContent("November 2026");
    expect(dayButton("November 20, 2026")).toHaveAttribute("aria-pressed", "true");
    await user.click(dayButton("November 7, 2026"));
    expect(field()).toHaveValue("07.11.2026");
    expect(calendar()).not.toBeInTheDocument();
  });

  it("opens on today when the field is empty", async () => {
    const user = setup();
    await user.click(field());
    expect(screen.getByRole("button", { current: "date" })).toBeInTheDocument();
  });

  it("turns the months", async () => {
    const user = setup({ initial: "20.12.2026" });
    await user.click(toggle());
    await user.click(screen.getByRole("button", { name: "Next month" }));
    expect(calendar()).toHaveTextContent("January 2027");
    await user.click(screen.getByRole("button", { name: "Previous month" }));
    await user.click(screen.getByRole("button", { name: "Previous month" }));
    expect(calendar()).toHaveTextContent("November 2026");
  });

  it("works from the keyboard", async () => {
    const user = setup({ initial: "20.11.2026" });
    await user.click(field());
    await user.keyboard("{ArrowDown}");
    expect(dayButton("November 20, 2026")).toHaveFocus();
    await user.keyboard("{ArrowRight}{ArrowDown}{PageDown}");
    expect(dayButton("December 28, 2026")).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(field()).toHaveValue("28.12.2026");
    expect(field()).toHaveFocus();
  });

  it("closes on Escape without touching the date, and on a click elsewhere", async () => {
    const user = setup({ initial: "20.11.2026" });
    await user.click(toggle());
    await user.keyboard("{Escape}");
    expect(calendar()).not.toBeInTheDocument();
    expect(field()).toHaveValue("20.11.2026");
    await user.click(toggle());
    await user.click(screen.getByRole("button", { name: "elsewhere" }));
    expect(calendar()).not.toBeInTheDocument();
  });

  it("doesn't offer days outside the limits", async () => {
    const user = setup({
      initial: "20.11.2026",
      min: new Date(2026, 10, 10, 15, 0),
      max: new Date(2026, 10, 25, 9, 0),
    });
    await user.click(toggle());
    expect(dayButton("November 9, 2026")).toBeDisabled();
    expect(dayButton("November 10, 2026")).toBeEnabled();
    expect(dayButton("November 25, 2026")).toBeEnabled();
    expect(dayButton("November 26, 2026")).toBeDisabled();
  });
});

describe("DateField - with a time", () => {
  it("gives a picked day the default time, then stays open for another", async () => {
    const user = setup({ withTime: true, defaultTime: "23:59" });
    await user.click(toggle());
    const today = toSwissDate(new Date());
    await user.click(screen.getByRole("button", { current: "date" }));
    expect(field()).toHaveValue(`${today} 23:59`);
    await user.selectOptions(screen.getByRole("combobox", { name: "Hour" }), "18");
    await user.selectOptions(screen.getByRole("combobox", { name: "Minute" }), "30");
    expect(field()).toHaveValue(`${today} 18:30`);
    await user.click(screen.getByRole("button", { name: "Done" }));
    expect(calendar()).not.toBeInTheDocument();
  });

  it("keeps the time when another day is picked", async () => {
    const user = setup({ withTime: true, initial: "20.11.2026 17:42" });
    await user.click(toggle());
    expect(screen.getByRole("combobox", { name: "Minute" })).toHaveValue("42");
    await user.click(dayButton("November 7, 2026"));
    expect(field()).toHaveValue("07.11.2026 17:42");
  });

  it("holds a time chosen before the day", async () => {
    const user = setup({ withTime: true });
    await user.click(toggle());
    await user.selectOptions(screen.getByRole("combobox", { name: "Hour" }), "08");
    expect(field()).toHaveValue("");
    await user.click(screen.getByRole("button", { current: "date" }));
    expect(field()).toHaveValue(`${toSwissDate(new Date())} 08:00`);
  });
});

describe("DateField - shortcuts", () => {
  it("offers named days under the calendar", async () => {
    const user = setup({
      initial: "20.11.2026",
      shortcuts: [{ label: "Moving day", date: new Date(2026, 10, 3) }],
    });
    await user.click(toggle());
    await user.click(screen.getByRole("button", { name: "Moving day (03.11.2026)" }));
    expect(field()).toHaveValue("03.11.2026");
    expect(calendar()).not.toBeInTheDocument();
  });
});

describe("DateField - typing", () => {
  it("adds the separators, and the calendar follows", async () => {
    const user = setup({ withTime: true });
    await user.click(field());
    await user.keyboard("070320271830");
    expect(field()).toHaveValue("07.03.2027 18:30");
    expect(calendar()).toHaveTextContent("March 2027");
  });

  it("doesn't move anything when a digit in the middle is deleted", () => {
    setup({ initial: "20.11.2026" });
    fireEvent.change(field(), { target: { value: "2.11.2026" } });
    expect(field()).toHaveValue("2.11.2026");
  });

  it("writes the date out in full on leaving the field", async () => {
    const user = setup();
    await user.click(field());
    await user.keyboard("7.3.2027");
    expect(field()).toHaveValue("7.3.2027");
    await user.click(screen.getByRole("button", { name: "elsewhere" }));
    expect(field()).toHaveValue("07.03.2027");
  });

  it("gives a typed day the default time too, on Enter as well", async () => {
    const user = setup({ withTime: true, defaultTime: "23:59" });
    await user.click(field());
    await user.keyboard("7.3.2027{Enter}");
    expect(field()).toHaveValue("07.03.2027 23:59");
  });

  it("drops a pasted time where only a date belongs", () => {
    setup();
    fireEvent.change(field(), { target: { value: "07.03.2027, 18:30" } });
    expect(field()).toHaveValue("07.03.2027");
  });
});
