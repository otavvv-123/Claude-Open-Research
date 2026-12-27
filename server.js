import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createHash, timingSafeEqual } from "node:crypto";
import express from "express";
import { z } from "zod";

const BRAVE_KEY = process.env.BRAVE_API_KEY;

async function brave(path, params) {
  if (!BRAVE_KEY) throw new Error("BRAVE_API_KEY não configurada. Adicione em Environment, no painel do Render.");
  const url = new URL(`https://api.search.brave.com/res/v1/${path}`);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
  const res = await fetch(url, { signal: AbortSignal.timeout(15000), headers: { "Accept": "application/json", "X-Subscription-Token": BRAVE_KEY } });
  if (!res.ok) throw new Error(`Brave Search retornou HTTP ${res.status}`);
  return res.json();
}

function resultText(data) {
  return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
}

function buildServer() {
const server = new McpServer({ name: "claude-open-research", version: "2.1.0" });

server.tool(
  "search_public_figure_images",
  "Pesquisa fotografias encontradas na web de uma figura pública. Retorna URL da imagem, página de origem e metadados disponíveis; não presume que a imagem esteja licenciada para republicação.",
  {
    person: z.string().min(2).describe("Nome público da pessoa"),
    context: z.string().optional().describe("Contexto para desambiguar, como cargo, país ou caso"),
    count: z.number().int().min(1).max(30).default(15)
  },
  async ({ person, context, count }) => {
    const query = [person, context, "photo"].filter(Boolean).join(" ");
    const data = await brave("images/search", { q: query, count, safesearch: "moderate", search_lang: "pt-br", country: "BR" });
    const items = (data.results || []).map((x) => ({
      title: x.title,
      image_url: x.properties?.url || x.thumbnail?.src,
      thumbnail_url: x.thumbnail?.src,
      source_page: x.url,
      source_domain: x.meta_url?.hostname,
      source_name: x.meta_url?.netloc,
      dimensions: x.properties?.width && x.properties?.height ? `${x.properties.width}x${x.properties.height}` : undefined,
      format: x.properties?.format,
      license: "Não confirmada pelo mecanismo de busca; verificar na página de origem antes de reutilizar."
    }));
    return resultText({ query, count: items.length, results: items, usage_note: "Confirme identidade, contexto, data, autoria e direitos na página de origem. Não apresente imagem ilustrativa como fotografia documental do caso." });
  }
);

server.tool(
  "search_case_news",
  "Pesquisa notícias recentes sobre um caso público e retorna veículos, datas, links e trechos para checagem factual.",
  {
    query: z.string().min(3),
    count: z.number().int().min(1).max(20).default(10),
    freshness: z.enum(["pd", "pw", "pm", "py"]).optional().describe("pd=24h, pw=7 dias, pm=31 dias, py=1 ano")
  },
  async ({ query, count, freshness }) => {
    const data = await brave("news/search", { q: query, count, freshness, search_lang: "pt-br", country: "BR" });
    const items = (data.results || []).map((x) => ({
      title: x.title,
      url: x.url,
      source: x.meta_url?.hostname,
      published: x.age || x.page_age || x.meta_url?.page_age,
      description: x.description
    }));
    return resultText({ query, results: items, editorial_note: "Separe fatos confirmados, acusações, decisões judiciais e versões das partes. Não trate prisão ou investigação como prova de culpa." });
  }
);

server.tool(
  "search_commons_person_images",
  "Pesquisa imagens no Wikimedia Commons e retorna a página do arquivo e metadados de licença/autoria quando disponíveis.",
  {
    person: z.string().min(2),
    count: z.number().int().min(1).max(25).default(12)
  },
  async ({ person, count }) => {
    const params = new URLSearchParams({
      action: "query", format: "json", generator: "search", gsrsearch: `filetype:bitmap ${person}`,
      gsrnamespace: "6", gsrlimit: String(count), prop: "imageinfo", iiprop: "url|extmetadata", iiurlwidth: "640"
    });
    // o Wikimedia pede um User-Agent com contato, e às vezes devolve o erro dentro de uma resposta 200
    let data;
    for (let attempt = 1; ; attempt++) {
      const res = await fetch(`https://commons.wikimedia.org/w/api.php?${params}`, { signal: AbortSignal.timeout(15000), headers: { "Accept": "application/json", "User-Agent": "ClaudeOpenResearchMCP/2.1 (https://github.com/otavvv-123/claude-open-research)" } });
      data = res.ok ? await res.json() : null;
      const problem = !res.ok ? `HTTP ${res.status}` : data.error?.code;
      if (!problem) break;
      if (attempt === 3) throw new Error(`O Wikimedia Commons recusou a busca (${problem}). Tente de novo em alguns minutos.`);
      await new Promise((r) => setTimeout(r, 1500 * attempt));
    }
    const pages = Object.values(data.query?.pages || {}).sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    const results = pages.map((p) => {
      const info = p.imageinfo?.[0] || {};
      const meta = info.extmetadata || {};
      const plain = (v) => v?.value?.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
      return {
        title: p.title,
        file_page: `https://commons.wikimedia.org/wiki/${encodeURIComponent(p.title.replaceAll(" ", "_"))}`,
        image_url: info.thumburl || info.url,
        author: plain(meta.Artist),
        license: plain(meta.LicenseShortName),
        license_url: meta.LicenseUrl?.value,
        attribution_required: Boolean(meta.AttributionRequired?.value === "true"),
        usage_terms: plain(meta.UsageTerms)
      };
    });
    return resultText({ person, count: results.length, results, note: "Leia a página de cada arquivo e cumpra integralmente a licença, atribuição e eventuais restrições." });
  }
);

server.tool(
  "make_documentary_video_brief",
  "Monta um briefing de vídeo documental com estrutura, cenas e checklist de fontes. Não gera nem sintetiza o vídeo; prepara o material para o editor ou ferramenta de vídeo.",
  {
    person: z.string().min(2),
    case_summary: z.string().min(10),
    duration_minutes: z.number().min(1).max(30).default(3),
    tone: z.enum(["jornalístico", "documental", "acadêmico"]).default("documental")
  },
  async ({ person, case_summary, duration_minutes, tone }) => resultText({
    title: `Dossiê audiovisual: ${person}`,
    format: `${duration_minutes} minutos`, tone,
    editorial_principles: [
      "Distinguir investigação, denúncia, acusação, condenação e recurso.",
      "Atribuir alegações à fonte que as publicou.",
      "Incluir a posição da defesa quando disponível e relevante.",
      "Usar imagens identificadas como arquivo ou ilustração; não sugerir que uma foto foi feita no local/data do fato sem confirmação.",
      "Registrar URL, veículo, autoria, data e licença de cada recurso visual.",
      "Não criar cenas falsas que pareçam gravações reais nem simular declarações da pessoa."
    ],
    suggested_structure: [
      { segment: "Abertura", share: "10%", purpose: "Apresentar o caso e a pergunta central sem antecipar culpa." },
      { segment: "Contexto", share: "20%", purpose: "Quem é a figura pública e por que o caso ganhou relevância." },
      { segment: "Linha do tempo", share: "30%", purpose: "Eventos documentados com datas e fontes verificáveis." },
      { segment: "Processo e versões", share: "25%", purpose: "Situação judicial, acusações, decisões e manifestação da defesa." },
      { segment: "Conclusão", share: "15%", purpose: "O que está confirmado, o que permanece em aberto e próximos marcos." }
    ],
    case_summary,
    deliverables: ["roteiro narrado", "lista de cenas/B-roll", "fontes por afirmação", "créditos e licenças das imagens"]
  })
);

return server;
}

// ---------- servidor HTTP ----------
const ACCESS_KEY = process.env.ACCESS_KEY || "";
if (!/^[A-Za-z0-9_-]{24,}$/.test(ACCESS_KEY)) {
  console.error("Defina ACCESS_KEY em Environment: pelo menos 24 letras e números, sem espaços nem símbolos.");
  process.exit(1);
}
const digest = (v) => createHash("sha256").update(String(v)).digest();
const allowed = (v) => timingSafeEqual(digest(v), digest(ACCESS_KEY));

// limite simples: 60 chamadas por minuto no total, para proteger a cota da Brave
let windowStart = 0, used = 0;
function overLimit() {
  const now = Date.now();
  if (now - windowStart > 60000) { windowStart = now; used = 0; }
  return ++used > 60;
}

const app = express();
app.disable("x-powered-by");
app.get("/", (_req, res) => res.type("text").send("Servidor no ar."));
app.use("/mcp/:key", (req, res, next) => allowed(req.params.key) ? next() : res.status(404).end());
app.use(express.json({ limit: "200kb" }));

app.post("/mcp/:key", async (req, res) => {
  if (overLimit()) return res.status(429).json({ jsonrpc: "2.0", error: { code: -32000, message: "Muitas chamadas. Tente em um minuto." }, id: null });
  const server = buildServer();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on("close", () => { transport.close(); server.close(); });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (e) {
    console.error("Erro na chamada MCP:", e?.name);
    if (!res.headersSent) res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: "Erro interno" }, id: null });
  }
});
app.all("/mcp/:key", (_req, res) => res.status(405).set("Allow", "POST").end());
app.use((err, _req, res, _next) => res.status(err.status || 500).end());

const port = Number(process.env.PORT) || 3000;
app.listen(port, "0.0.0.0", () => console.log(`Servidor MCP ouvindo na porta ${port}`));
