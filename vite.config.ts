/// <reference types="node" />
import { execSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Connect, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

/** The commit being built: GitHub Actions sets GITHUB_SHA; locally, ask git. Empty if neither works. */
function commitHash(): string {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA;
  try {
    return execSync("git rev-parse HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    return "";
  }
}

/**
 * The Library is a view of the editor app at /library (the editor itself is
 * at /editor/). The dev and preview servers answer /library with the editor's
 * page; the build writes a copy of it as library.html, which GitHub Pages
 * serves at /library.
 */
function libraryRoute(): Plugin {
  let outDir = "dist";
  const rewrite: Connect.NextHandleFunction = (req, _res, next) => {
    const [path, query] = (req.url ?? "").split("?");
    if (/^\/library(\/|\.html)?$/.test(path)) req.url = `/editor/index.html${query ? `?${query}` : ""}`;
    next();
  };
  return {
    name: "library-route",
    configResolved(config) {
      outDir = config.build.outDir;
    },
    configureServer(server) {
      server.middlewares.use(rewrite);
    },
    configurePreviewServer(server) {
      server.middlewares.use(rewrite);
    },
    closeBundle() {
      const html = readFileSync(join(outDir, "editor/index.html"), "utf8");
      writeFileSync(join(outDir, "library.html"), html.replace(/(rel="canonical" href="[^"]*\/)editor\/"/, '$1library"'));
    },
  };
}

export default defineConfig({
  plugins: [react(), libraryRoute()],
  // Two pages: the home page at / and the editor at /editor/ (also served at /library, see libraryRoute).
  appType: "mpa",
  build: {
    rollupOptions: {
      input: {
        home: fileURLToPath(new URL("index.html", import.meta.url)),
        editor: fileURLToPath(new URL("editor/index.html", import.meta.url)),
      },
    },
  },
  define: {
    __COMMIT_HASH__: JSON.stringify(commitHash()),
  },
  server: {
    // Cloudflare quick tunnels (`cloudflared tunnel --url http://localhost:5179`) give the
    // dev server a public HTTPS address, which Google Drive's "Open with" needs.
    // For a named tunnel on your own domain, start the dev server with
    // __VITE_ADDITIONAL_SERVER_ALLOWED_HOSTS=editor.example.com (see docs/google-drive.md).
    allowedHosts: [".trycloudflare.com"],
  },
});
