module.exports = {
  forbidden: [
    {
      name: "no-circular",
      severity: "error",
      from: {},
      to: { circular: true },
    },
    {
      name: "contracts-are-leaves",
      severity: "error",
      from: { path: "^contracts/" },
      to: { path: "^(?!contracts/|node_modules/)" },
    },
    {
      name: "shared-contracts-are-leaves",
      severity: "error",
      from: { path: "^shared/contracts/" },
      to: { path: "^(?!shared/contracts/|contracts/|node_modules/)" },
    },
    {
      name: "shared-does-not-depend-up",
      severity: "error",
      from: { path: "^shared/" },
      to: { path: "^(app|features|context|lib)/" },
    },
    {
      name: "shared-api-is-not-ui",
      severity: "error",
      from: { path: "^shared/api/" },
      to: { path: "^(app|features|context)/" },
    },
    {
      name: "feature-domain-does-not-render",
      severity: "error",
      from: {
        path: "^features/[^/]+/(model|store|transport)/",
        pathNot: "^features/settings/store/SettingsStore\\.tsx$",
      },
      to: {
        path: "^(app|context)/",
        // app-shell-storage is the plain localStorage helper behind the shell
        // context; the settings store reads and writes the same keys.
        pathNot: "^context/app-shell-storage\\.ts$",
      },
    },
    {
      name: "lib-does-not-depend-on-ui",
      severity: "error",
      from: { path: "^lib/" },
      to: { path: "^(app|features|context)/" },
    },
    {
      name: "no-route-page-imports",
      severity: "error",
      from: {},
      to: { path: "/page\\.(?:ts|tsx)$" },
    },
  ],
  options: {
    doNotFollow: { path: "node_modules" },
    exclude: "(^|/)node_modules/|(^|/)\\.next/",
    tsConfig: { fileName: "tsconfig.json" },
    tsPreCompilationDeps: true,
    enhancedResolveOptions: {
      extensions: [".ts", ".tsx", ".js", ".jsx", ".json"],
    },
    reporterOptions: {
      dot: { collapsePattern: "node_modules/[^/]+" },
    },
  },
};
