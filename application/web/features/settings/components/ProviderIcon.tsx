import { Bot } from "lucide-react";
import { providerIconSpec } from "@/lib/provider-branding";

/** Locally bundled provider marks; no third-party request is needed to render them. */
export default function ProviderIcon({
  provider,
  size = 13,
  className = "",
}: {
  provider?: string | null;
  size?: number;
  className?: string;
}) {
  const spec = providerIconSpec(provider);
  if (!spec) {
    return <Bot size={size} strokeWidth={1.7} aria-hidden className={`shrink-0 ${className}`.trim()} />;
  }
  // The colour-mode swap is CSS keyed on [data-mode="dark"] (app/globals.css, dt-provider-mark--*).
  const primaryMarkClass = spec.darkFile
    ? "dt-provider-mark--hide-in-dark"
    : spec.mono
      ? "dt-provider-mark--invert-in-dark"
      : "";
  return (
    <span
      aria-hidden
      className={`inline-flex shrink-0 items-center justify-center ${className}`.trim()}
      style={{ width: size, height: size }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={`/provider-icons/${spec.file}`}
        alt=""
        width={size}
        height={size}
        draggable={false}
        className={`h-full w-full select-none object-contain ${primaryMarkClass}`.trim()}
      />
      {spec.darkFile && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={`/provider-icons/${spec.darkFile}`}
          alt=""
          width={size}
          height={size}
          draggable={false}
          className="dt-provider-mark--show-in-dark h-full w-full select-none object-contain"
        />
      )}
    </span>
  );
}
