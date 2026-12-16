"use client";

/**
 * Antd-free compatibility surface.
 *
 * Feature and shell code still imports antd component names from this module so
 * the product routes do not ship antd's runtime on first paint. Every export is
 * a lightweight local implementation that preserves the DOM/ARIA contract the
 * call sites and tests rely on. Real antd remains available to heavy surfaces
 * through `@/shared/antd/AntdProvider` and their own lazy boundaries.
 */

export { Alert } from "./antd-alert";
export type { AlertProps } from "./antd-alert";
export { Button } from "./antd-button";
export type { ButtonProps } from "./antd-button";
export { Modal } from "./antd-modal";
export type { ModalProps } from "./antd-modal";
export { Tag } from "./antd-tag";
export type { TagProps } from "./antd-tag";

export {
  Avatar,
  Badge,
  Card,
  Drawer,
  Empty,
  Skeleton,
  Space,
  Tooltip,
} from "./antd-compat/layout";
export type {
  AvatarProps,
  BadgeProps,
  CardProps,
  DrawerProps,
  EmptyProps,
  SkeletonProps,
  SpaceProps,
  TooltipProps,
} from "./antd-compat/layout";

export { Input, InputNumber } from "./antd-compat/inputs";
export type { InputNumberProps, InputProps, TextAreaProps } from "./antd-compat/inputs";

export { Checkbox, Form, Radio, Switch } from "./antd-compat/forms";
export type {
  CheckboxGroupProps,
  CheckboxProps,
  FormInstance,
  FormItemProps,
  FormProps,
  RadioGroupProps,
  RadioProps,
  SwitchProps,
} from "./antd-compat/forms";

export { Select } from "./antd-compat/select";
export type {
  SelectOptionEntry,
  SelectOptionGroup,
  SelectOptionItem,
  SelectProps,
} from "./antd-compat/select";

export { Dropdown } from "./antd-compat/menu";
export type { DropdownProps, MenuItem, MenuProps } from "./antd-compat/menu";

export { Calendar, Rate, Segmented, Tabs } from "./antd-compat/widgets";
export type {
  CalendarProps,
  RateProps,
  SegmentedOption,
  SegmentedProps,
  TabItem,
  TabsProps,
} from "./antd-compat/widgets";

export { App, ConfigProvider, Popconfirm } from "./antd-compat/overlays";
export type { ConfigProviderProps, PopconfirmProps } from "./antd-compat/overlays";

export interface ThemeConfig {
  token?: Record<string, unknown>;
  components?: Record<string, Record<string, unknown>>;
  algorithm?: unknown;
  [key: string]: unknown;
}
