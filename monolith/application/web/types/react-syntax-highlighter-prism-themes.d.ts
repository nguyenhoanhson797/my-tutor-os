declare module "react-syntax-highlighter/dist/esm/prism-light" {
  import type { ComponentType } from "react";
  import type { SyntaxHighlighterProps } from "react-syntax-highlighter";

  interface PrismLightComponent extends ComponentType<SyntaxHighlighterProps> {
    registerLanguage(name: string, language: unknown): void;
  }

  const PrismLight: PrismLightComponent;
  export default PrismLight;
}

declare module "react-syntax-highlighter/dist/esm/languages/prism/python" {
  const python: unknown;
  export default python;
}

declare module "react-syntax-highlighter/dist/esm/styles/prism/*" {
  import type { CSSProperties } from "react";

  const theme: Record<string, CSSProperties>;
  export default theme;
}
