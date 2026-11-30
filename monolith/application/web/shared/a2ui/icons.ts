import { createElement, type ReactElement } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Globe,
  GraduationCap,
  Heart,
  Info,
  Link as LinkIcon,
  Lock,
  Mail,
  MessageCircle,
  Minus,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings,
  Share2,
  Sparkles,
  Star,
  Trash2,
  Upload,
  User,
  Users,
  X,
  type LucideIcon,
} from "lucide-react";

/**
 * The Lucide names generated UI asks for most, mapped to static imports.
 *
 * The catalog declares `icon` as a Lucide name, not a component. A dynamic
 * lookup would pull every icon into the graph (or fail outside the browser's
 * resolver), so this keeps the surface small; an unknown name draws no icon,
 * exactly as the library's own fallback does. Both `arrow-right` and
 * `ArrowRight` resolve.
 */
const ICONS: Record<string, LucideIcon> = {
  "alert-circle": AlertCircle,
  "alert-triangle": AlertTriangle,
  "arrow-left": ArrowLeft,
  "arrow-right": ArrowRight,
  "arrow-up-right": ArrowUpRight,
  "book-open": BookOpen,
  check: Check,
  "check-circle": CheckCircle2,
  "chevron-down": ChevronDown,
  "chevron-right": ChevronRight,
  clock: Clock,
  copy: Copy,
  download: Download,
  external: ExternalLink,
  "external-link": ExternalLink,
  "file-text": FileText,
  globe: Globe,
  "graduation-cap": GraduationCap,
  heart: Heart,
  info: Info,
  link: LinkIcon,
  lock: Lock,
  mail: Mail,
  "message-circle": MessageCircle,
  minus: Minus,
  pause: Pause,
  pencil: Pencil,
  play: Play,
  plus: Plus,
  "refresh-cw": RefreshCw,
  search: Search,
  send: Send,
  settings: Settings,
  "share-2": Share2,
  sparkles: Sparkles,
  star: Star,
  "trash-2": Trash2,
  upload: Upload,
  user: User,
  users: Users,
  x: X,
};

/** The icon element for a Lucide name; `null` draws nothing. */
export function iconElement(name: string | undefined, size = 16): ReactElement | null {
  if (!name) return null;
  const kebab = name.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
  const Icon = ICONS[name] ?? ICONS[kebab];
  return Icon ? createElement(Icon, { "aria-hidden": true, size }) : null;
}
