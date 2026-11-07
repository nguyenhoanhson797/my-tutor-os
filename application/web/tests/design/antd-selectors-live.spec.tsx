import { cleanup, fireEvent, render } from "@testing-library/react";
import { Calendar, Checkbox, InputNumber, Radio, Switch } from "antd";
import { afterEach, describe, expect, it } from "vitest";

// Each antd selector kept in shared/ui/antd-overrides.css must match markup the app
// can render. The base selector is checked, with its :hover, :active and :not() parts
// dropped, because jsdom does not track pointer state.
afterEach(cleanup);

describe("kept antd override selectors match rendered antd markup", () => {
  it("brand text on the selected calendar date", () => {
    render(<Calendar fullscreen={false} />);
    expect(
      document.querySelector(
        ".ant-picker-cell-selected .ant-picker-calendar-date .ant-picker-calendar-date-value",
      ),
    ).not.toBeNull();
  });

  it("brand glyph on a checked checkbox", () => {
    render(<Checkbox checked>Read</Checkbox>);
    expect(document.querySelector(".ant-checkbox.ant-checkbox-checked")).not.toBeNull();
  });

  it("brand glyph on a checked radio", () => {
    render(<Radio checked>Pick</Radio>);
    expect(document.querySelector(".ant-radio-wrapper .ant-radio.ant-radio-checked")).not.toBeNull();
  });

  it("brand handle on a checked switch", () => {
    render(<Switch checked />);
    expect(document.querySelector(".ant-switch.ant-switch-checked .ant-switch-handle")).not.toBeNull();
  });

  it("focused number input takes the focus edge", () => {
    const { container } = render(<InputNumber defaultValue={1} />);
    const input = container.querySelector("input");
    if (!input) throw new Error("InputNumber rendered no input");
    fireEvent.focus(input);
    expect(document.querySelector(".ant-input-number.ant-input-number-focused")).not.toBeNull();
  });
});
