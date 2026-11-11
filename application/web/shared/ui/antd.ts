"use client";

/**
 * The ONLY module in feature/app code allowed to import antd. It re-exports
 * antd's behavior-driven components so the implementation can be replaced or
 * themed centrally without touching feature files.
 *
 * New code should prefer the design-system exports in `@/shared/ui`
 * (Button variants, Card, Badge, ProgressBar, ...). This bridge exists for the
 * migration of existing antd call sites.
 */

export {
  App,
  Avatar,
  Badge,
  Calendar,
  Card,
  Checkbox,
  ConfigProvider,
  Drawer,
  Dropdown,
  Empty,
  Form,
  Input,
  InputNumber,
  Popconfirm,
  Radio,
  Rate,
  Segmented,
  Select,
  Skeleton,
  Space,
  Switch,
  Tabs,
  Tooltip,
} from "antd";

export type {
  ButtonProps,
  FormInstance,
  InputProps,
  MenuProps,
  SelectProps,
  ThemeConfig,
} from "antd";

export { Alert } from "./antd-alert";
export type { AlertProps } from "./antd-alert";
export { Button } from "./antd-button";
export { Modal } from "./antd-modal";
export type { ModalProps } from "./antd-modal";
export { Tag } from "./antd-tag";
export type { TagProps } from "./antd-tag";
