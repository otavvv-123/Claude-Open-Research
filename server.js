import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createHash, timingSafeEqual } from "node:crypto";
import express from "express";
import { z } from "zod";

const VERSION = "2.2.0";
const key = (v) => (v && v.trim().toLowerCase() !== "nenhuma" ? v.trim() : "");
const BRAVE_KEY = key(process.env.BRAVE_API_KEY);
const SERPAPI_KEY = key(process.env.SERPAPI_KEY);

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

// ---------- buscadores de imagem ----------
function googleImagesUrl(query, large, license) {
  const url = new URL("https://www.google.com/search");
  url.searchParams.set("q", query);
  url.searchParams.set("udm", "2");
  const tbs = [large && "isz:l", license === "free" && "il:cl"].filter(Boolean).join(",");
  if (tbs) url.searchParams.set("tbs", tbs);
  return url.href;
}

const isLarge = (w, h) => !w || !h || Math.max(w, h) >= 1000;
const size = (w, h) => (w && h ? `${w}x${h}` : undefined);
const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return undefined; } };

// o Google encerrou a API própria em 1/1/2027; a SerpApi devolve os resultados do Google Imagens
async function googleImages({ query, large_only, license }) {
  if (!SERPAPI_KEY) throw new Error("SERPAPI_KEY não configurada. Adicione em Environment, no painel do Render.");
  const url = new URL("https://serpapi.com/search.json");
  const params = { engine: "google_images", q: query, hl: "pt-br", gl: "br", safe: "active", imgsz: large_only ? "l" : undefined, licenses: license === "free" ? "cl" : undefined, api_key: SERPAPI_KEY };
  for (const [k, v] of Object.entries(params)) if (v) url.searchParams.set(k, v);
  const res = await fetch(url, { signal: AbortSignal.timeout(20000), headers: { "Accept": "application/json" } });
  // a mensagem de erro nunca leva o endereço, porque ele contém a chave
  if (!res.ok) throw new Error(res.status === 401 ? "A SerpApi recusou a chave SERPAPI_KEY." : res.status === 429 ? "As buscas da SerpApi deste mês acabaram." : `A SerpApi retornou HTTP ${res.status}`);
  const data = await res.json();
  return (data.images_results || []).map((x) => ({
    title: x.title,
    image_url: x.original,
    thumbnail_url: x.thumbnail,
    source_page: x.link,
    source_domain: host(x.link),
    source_name: x.source,
    dimensions: size(x.original_width, x.original_height),
    license_page: x.license_details_url,
    license: x.license_details_url ? "Ver license_page" : "Não informada; verificar na página de origem."
  }));
}

async function braveImages({ query, count, large_only }) {
  const data = await brave("images/search", { q: query, count: Math.min(100, large_only ? count * 3 : count), safesearch: "strict", search_lang: "pt-br", country: "BR" });
  return (data.results || [])
    .filter((x) => !large_only || isLarge(x.properties?.width, x.properties?.height))
    .map((x) => ({
      title: x.title,
      image_url: x.properties?.url || x.thumbnail?.src,
      thumbnail_url: x.thumbnail?.src,
      source_page: x.url,
      source_domain: x.meta_url?.hostname || host(x.url),
      dimensions: size(x.properties?.width, x.properties?.height),
      license: "Não informada; verificar na página de origem."
    }));
}

async function wikimediaImages({ query, count, large_only }) {
  const params = new URLSearchParams({
    action: "query", format: "json", generator: "search", gsrsearch: `filetype:bitmap ${query}`,
    gsrnamespace: "6", gsrlimit: String(Math.min(50, large_only ? count * 2 : count)), prop: "imageinfo", iiprop: "url|size|extmetadata", iiurlwidth: "1920"
  });
  // o Wikimedia pede um User-Agent com contato, e às vezes devolve o erro dentro de uma resposta 200
  let data;
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(`https://commons.wikimedia.org/w/api.php?${params}`, { signal: AbortSignal.timeout(15000), headers: { "Accept": "application/json", "User-Agent": `ClaudeOpenResearchMCP/${VERSION} (https://github.com/otavvv-123/claude-open-research)` } });
    data = res.ok ? await res.json() : null;
    const problem = !res.ok ? `HTTP ${res.status}` : data.error?.code;
    if (!problem) break;
    if (attempt === 3) throw new Error(`O Wikimedia Commons recusou a busca (${problem}). Tente de novo em alguns minutos.`);
    await new Promise((r) => setTimeout(r, 1500 * attempt));
  }
  const plain = (v) => v?.value?.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  return Object.values(data.query?.pages || {})
    .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
    .map((p) => ({ p, info: p.imageinfo?.[0] || {} }))
    .filter(({ info }) => !large_only || isLarge(info.width, info.height))
    .map(({ p, info }) => {
      const meta = info.extmetadata || {};
      return {
        title: p.title,
        image_url: info.thumburl || info.url,
        source_page: `https://commons.wikimedia.org/wiki/${encodeURIComponent(p.title.replaceAll(" ", "_"))}`,
        source_domain: "commons.wikimedia.org",
        dimensions: size(info.width, info.height),
        author: plain(meta.Artist),
        license: plain(meta.LicenseShortName),
        license_page: meta.LicenseUrl?.value,
        attribution_required: meta.AttributionRequired?.value === "true"
      };
    });
}

const IMAGE_SOURCES = { google: googleImages, brave: braveImages, wikimedia: wikimediaImages };

function buildServer() {
const server = new McpServer({ name: "claude-open-research", version: VERSION });

server.tool(
  "search_images",
  "Busca livre de imagens na web, sobre qualquer assunto: lugares, objetos, prédios, acontecimentos, mapas, documentos e também pessoas. Prefere os resultados do Google Imagens; se ele não estiver disponível, usa a Brave e, por último, o Wikimedia Commons. Retorna link da imagem, página de origem, site e tamanho. Não presume que a imagem esteja liberada para republicação.",
  {
    query: z.string().min(2).describe("O que procurar, em palavras de busca. Pode ser lugar, objeto, acontecimento ou pessoa. Ex.: 'plenário da Câmara vazio'"),
    count: z.number().int().min(1).max(50).default(20),
    large_only: z.boolean().default(true).describe("Só imagens grandes, boas para vídeo"),
    license: z.enum(["any", "free"]).default("any").describe("free = só imagens marcadas como de uso livre (Creative Commons)"),
    source: z.enum(["auto", "google", "brave", "wikimedia"]).default("auto").describe("auto = Google primeiro, os outros só de reserva. Use wikimedia apenas se a pessoa pedir")
  },
  async ({ query, count, large_only, license, source }) => {
    // com uso livre, a Brave fica fora: ela não sabe filtrar por licença
    const order = source === "auto" ? ["google", "brave", "wikimedia"].filter((n) => license === "any" || n !== "brave") : [source];
    const tried = [];
    for (const name of order) {
      try {
        const results = (await IMAGE_SOURCES[name]({ query, count, large_only, license })).slice(0, count);
        if (results.length) return resultText({
          query, source: name, count: results.length, results,
          google_images_url: googleImagesUrl(query, large_only, license),
          other_sources_tried: tried.length ? tried : undefined,
          note: "Confira na página de origem o que a imagem mostra, a data, o autor e se pode ser publicada. Não apresente imagem ilustrativa como registro do fato."
        });
        tried.push({ source: name, problem: "nenhum resultado" });
      } catch (e) {
        tried.push({ source: name, problem: e?.name === "TimeoutError" ? "demorou demais para responder" : e.message });
      }
    }
    return resultText({ query, count: 0, results: [], tried, google_images_url: googleImagesUrl(query, large_only, license), note: "Nenhum buscador respondeu com imagens. Dá para abrir google_images_url no navegador." });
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
