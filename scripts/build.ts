import { cp, mkdir } from "node:fs/promises";
import * as esbuild from "esbuild";

const options: esbuild.BuildOptions = {
  entryPoints: ["web/main.ts"],
  outdir: "dist",
  bundle: true,
  format: "esm",
  target: "es2023",
  minify: true,
  sourcemap: true,
};

await mkdir("dist", { recursive: true });
for (const f of ["index.html", "style.css"]) await cp(`web/${f}`, `dist/${f}`);

if (process.argv.includes("--serve")) {
  const ctx = await esbuild.context(options);
  const { port } = await ctx.serve({ servedir: "dist", host: "127.0.0.1", port: 4173 });
  console.log(`http://localhost:${port}`);
} else {
  await esbuild.build(options);
}
