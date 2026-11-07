"use client";

import { forwardRef, type ComponentRef } from "react";
import { Button as AntdButton, type ButtonProps } from "antd";

/**
 * Compatibility bridge for feature files that currently import antd's Button.
 * It preserves antd semantics (default type, `type`/`size`/`htmlType`) while
 * routing the import through the design-system boundary. New code should use
 * `@/shared/ui/Button` and its variant API.
 */
export const Button = forwardRef<ComponentRef<typeof AntdButton>, ButtonProps>(
  function Button(props, ref) {
    return <AntdButton ref={ref} {...props} />;
  },
);

export default Button;
