// Monta o site público das ferramentas (GitHub Pages) a partir de ferramentas/.
//
// Só entram as ferramentas que passam no mesmo controle de qualidade da Bridge.
// O painel da Apex (index.html, app.js...) nunca é publicado aqui.
//
// Uso: node scripts/build-tools-site.mjs [pasta de saída] (padrão: _site)
// SITE_URL (opcional) é o endereço público; no GitHub Actions é calculado a
// partir de GITHUB_REPOSITORY (https://dono.github.io/repositorio/).
import fs from "node:fs";
import path from "node:path";
import { TOOL_CSP, validateTool } from "../supabase/functions/bridge/core.js";

const SOURCE = "ferramentas";
const out = process.argv[2] || "_site";

function siteUrl() {
  if (process.env.SITE_URL) return process.env.SITE_URL.replace(/\/?$/, "/");
  const [owner, repo] = String(process.env.GITHUB_REPOSITORY || "").split("/");
  return owner && repo ? `https://${owner.toLowerCase()}.github.io/${repo}/` : "/";
}

const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, ch => (
  { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]
));

export function readTools(dir = SOURCE) {
  if (!fs.existsSync(dir)) return { tools: [], rejected: [] };
  const tools = [];
  const rejected = [];
  for (const slug of fs.readdirSync(dir).sort()) {
    const file = path.join(dir, slug, "index.html");
    if (!/^[a-z0-9][a-z0-9-]*$/.test(slug) || !fs.existsSync(file)) continue;
    const html = fs.readFileSync(file, "utf8");
    const problems = validateTool(html);
    if (problems.length) {
      rejected.push({ slug, problems });
      continue;
    }
    tools.push({
      slug,
      html,
      title: html.match(/<title>([^<]*)<\/title>/i)?.[1]?.trim() ?? slug,
      description: html.match(/<meta[^>]*name\s*=\s*["']description["'][^>]*content\s*=\s*["']([^"']*)["']/i)?.[1]?.trim() ?? ""
    });
  }
  return { tools, rejected };
}

export function catalogHtml(tools) {
  const cards = tools.map(tool => `    <li><a href="./${tool.slug}/"><strong>${escapeHtml(tool.title)}</strong><span>${escapeHtml(tool.description)}</span></a></li>`).join("\n");
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${TOOL_CSP}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Ferramentas grátis da Apex</title>
<meta name="description" content="Calculadoras, geradores e conversores gratuitos que funcionam no navegador, sem cadastro e sem enviar os seus dados.">
<style>
body{margin:0;font-family:system-ui,sans-serif;background:#0e1828;color:#eaf2fc}
main{max-width:760px;margin:auto;padding:32px 18px}
h1{font-size:28px;margin:0 0 8px}p{color:#a5b4c8}
ul{list-style:none;padding:0;display:grid;gap:12px}
a{display:block;padding:16px;border:1px solid #2a3b55;border-radius:14px;background:#14223a;color:inherit;text-decoration:none}
a:hover{border-color:#78a9ff}a span{display:block;color:#a5b4c8;font-size:14px;margin-top:6px}
</style>
</head>
<body>
<main>
  <h1>Ferramentas grátis da Apex</h1>
  <p>Tudo roda no seu navegador: sem cadastro e sem enviar os seus dados.</p>
  <ul>
${cards || "    <li><p>As primeiras ferramentas chegam em breve.</p></li>"}
  </ul>
</main>
</body>
</html>
`;
}

export function sitemapXml(tools, base) {
  const urls = [base, ...tools.map(tool => `${base}${tool.slug}/`)];
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(url => `  <url><loc>${escapeHtml(url)}</loc></url>`).join("\n")}
</urlset>
`;
}

export function buildSite(target = out, base = siteUrl()) {
  const { tools, rejected } = readTools();
  fs.rmSync(target, { recursive: true, force: true });
  fs.mkdirSync(target, { recursive: true });
  for (const tool of tools) {
    fs.mkdirSync(path.join(target, tool.slug), { recursive: true });
    fs.writeFileSync(path.join(target, tool.slug, "index.html"), tool.html);
  }
  fs.writeFileSync(path.join(target, "index.html"), catalogHtml(tools));
  fs.writeFileSync(path.join(target, "sitemap.xml"), sitemapXml(tools, base));
  fs.writeFileSync(path.join(target, "robots.txt"), `User-agent: *\nAllow: /\nSitemap: ${base}sitemap.xml\n`);
  fs.writeFileSync(path.join(target, ".nojekyll"), "");
  return { tools, rejected };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { tools, rejected } = buildSite();
  console.log(`Site das ferramentas: ${tools.length} publicada(s) em ${out}/ (${siteUrl()}).`);
  for (const item of rejected) console.log(`Fora do site (reprovada): ${item.slug}: ${item.problems.join("; ")}`);
  if (rejected.length) process.exitCode = 1;
}
