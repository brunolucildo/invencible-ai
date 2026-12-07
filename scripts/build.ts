// Empacota a interface (src/ui/main.ts) e embute o JS em dist/index.html (arquivo único).
// O resultado abre com duplo clique (file://), sem servidor.
import { build, file, write } from "bun";

const root = `${import.meta.dir}/..`;
const started = Date.now();

const result = await build({
  entrypoints: [`${root}/src/ui/main.ts`],
  target: "browser",
  format: "iife",
  minify: true,
});

if (!result.success) {
  console.error("Falha no build:");
  for (const log of result.logs) console.error(log);
  process.exit(1);
}

const js = await result.outputs[0].text();
const html = await file(`${root}/index.html`).text();
if (!html.includes("/*__APP__*/")) {
  console.error("index.html precisa conter o marcador /*__APP__*/");
  process.exit(1);
}
// Função no replace evita interpretar "$&" e afins; "</script" é escapado para não fechar a tag.
const out = html.replace("/*__APP__*/", () => js.replace(/<\/script/gi, "<\/script"));
await write(`${root}/dist/index.html`, out);
console.log(`dist/index.html gerado (${(out.length / 1024).toFixed(0)} KB) em ${Date.now() - started} ms`);
