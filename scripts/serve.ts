// Servidor estático mínimo para dist/ (http://localhost:3000). Rode `bun run build` antes.
import { file, serve } from "bun";

const root = `${import.meta.dir}/..`;
const port = Number(process.env.PORT ?? 3000);

const server = serve({
  port,
  async fetch(req) {
    const path = new URL(req.url).pathname;
    if (path !== "/" && path !== "/index.html") return new Response("Não encontrado", { status: 404 });
    const page = file(`${root}/dist/index.html`);
    return new Response(await page.text(), { headers: { "content-type": "text/html; charset=utf-8" } });
  },
});

console.log(`Invencible IA em http://localhost:${server.port}`);
