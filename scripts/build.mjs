// Bundles the server and its dependencies into dist/server.js, so the plugin runs without npm install.
import { build } from "esbuild";

await build({
  entryPoints: ["server/index.js"],
  outfile: "dist/server.js",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  logLevel: "warning",
  // Some dependencies still use require(), which an ES module bundle has to provide itself.
  banner: { js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);' },
});
