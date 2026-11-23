import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { Badge, Button as AntdButton, Calendar, Card, Checkbox, Drawer, Dropdown, Input, InputNumber, Modal, Radio, Select, Switch, Tabs } from "antd";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Button } from "@/shared/ui/Button";
import { Sender } from "@/shared/ui/x";
import { allSelectors, staticSelector } from "./antd-css";

// Every selector in shared/ui/antd-overrides.css must match markup that antd renders.
// The fixture renders each component the stylesheet targets, in the states the rules
// name: open popups, focused inputs, checked controls, selected items, prefix and affix
// wrappers, and each product button variant. A selector that matches nothing here is dead
// and fails. Pointer and focus parts (:hover, :active, :focus-visible) are dropped by
// staticSelector, because jsdom does not track them; the element that carries them is
// still required to exist.

function Fixture() {
  return (
    <>
      <Button>Default</Button>
      <Button variant="primary" danger>
        Delete
      </Button>
      <Button variant="ink">Ink</Button>
      <Button variant="secondary">Secondary</Button>
      <Button variant="soft">Soft</Button>
      <Button variant="success">Success</Button>
      <Button variant="start">Start</Button>
      <Button variant="danger">Danger</Button>
      <Button variant="ghost">Ghost</Button>
      <Button variant="outline">Outline</Button>
      {/* Raw antd primaries still exist inside antd-owned popups (for example Popconfirm). */}
      <AntdButton type="primary">Raw primary</AntdButton>
      <AntdButton type="primary" danger>
        Raw danger
      </AntdButton>
      <Card title="Card">Body</Card>
      <Input placeholder="plain" />
      <Input prefix="@" placeholder="affix" />
      <InputNumber defaultValue={1} />
      <InputNumber prefix="$" defaultValue={2} />
      {/* Disabled fields: the stylesheet rests them flat. */}
      <Input disabled placeholder="off" />
      <Input disabled prefix="@" placeholder="off affix" />
      <InputNumber disabled defaultValue={3} />
      {/* The home composer: the wrapper is the panel, the Sender has no chrome. */}
      <div className="dt-composer home-composer">
        <Sender placeholder="Ask your learning agent…" />
      </div>
      <Select open defaultValue="a" options={[{ value: "a", label: "A" }]} />
      <Select disabled defaultValue="a" options={[{ value: "a", label: "A" }]} />
      <Tabs items={[{ key: "1", label: "One", children: "Tab body" }]} />
      <Checkbox checked>Read</Checkbox>
      <Radio checked>Pick</Radio>
      <Switch checked />
      <Badge count={3}>
        <span>Bell</span>
      </Badge>
      <Calendar fullscreen={false} />
      <Dropdown menu={{ items: [{ key: "1", label: <a href="/settings">One</a> }], selectable: true, selectedKeys: ["1"] }} open>
        <span>Menu</span>
      </Dropdown>
      <Modal open title="Modal" footer={null}>
        Body
      </Modal>
      <Drawer open title="Drawer">
        Body
      </Drawer>
      <Drawer open placement="left" title="Left">
        Body
      </Drawer>
      <Drawer open placement="top" title="Top">
        Body
      </Drawer>
      <Drawer open placement="bottom" title="Bottom">
        Body
      </Drawer>
    </>
  );
}

/** Focuses the first element matching `selector`, so its focused class applies. Call inside act. */
function focusWithin(selector: string) {
  const el = document.querySelector<HTMLElement>(selector);
  if (!el) throw new Error(`fixture has no ${selector} to focus`);
  fireEvent.focus(el);
}

// Rendered per test: RTL's automatic cleanup empties the document after each test, so a
// fixture rendered once in beforeAll would be gone after the first test. The render and the
// focus steps run inside an async act, and a macrotask turn lets antd's motion and resize
// timers settle inside it, so no state update lands outside act.
beforeEach(async () => {
  render(<Fixture />);
  await act(async () => {
    focusWithin(".ant-input-affix-wrapper input");
    for (const input of Array.from(document.querySelectorAll<HTMLElement>(".ant-input-number input"))) {
      fireEvent.focus(input);
    }
    focusWithin(".ant-select input");
    await new Promise(resolve => setTimeout(resolve, 0));
  });
});

afterEach(cleanup);

describe("every antd override selector matches rendered antd markup", () => {
  for (const selector of allSelectors()) {
    it(selector, () => {
      const probe = staticSelector(selector);
      expect(probe, selector).not.toBe("");
      expect(document.querySelectorAll(probe).length, `${selector} matched nothing as ${probe}`).toBeGreaterThan(0);
    });
  }
});

describe("the fixture reaches the states the stylesheet names", () => {
  it("renders the focused input, number, and select states", () => {
    expect(document.querySelector(".ant-input-affix-wrapper-focused")).not.toBeNull();
    expect(document.querySelector(".ant-input-number.ant-input-number-focused")).not.toBeNull();
    expect(document.querySelector(".ant-select.ant-select-focused")).not.toBeNull();
  });
});
