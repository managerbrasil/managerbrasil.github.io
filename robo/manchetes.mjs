// Guarda as manchetes do mercado da bola, separadas por dia: so titulo, link e nome do site. Nada do texto das materias.
// node robo/manchetes.mjs manchetes.json
import { readFileSync, writeFileSync } from "node:fs";
const ARQ = process.argv[2] || "manchetes.json", POR_DIA = 8, DIAS = 800;
const FONTES = [
  { site: "ge", rss: "https://ge.globo.com/rss/ge/futebol/", ok: u => u.startsWith("https://ge.globo.com/") },
  { site: "Gazeta Esportiva", rss: "https://www.gazetaesportiva.com/feed/", ok: u => /^https:\/\/www\.gazetaesportiva\.com\/(times|campeonatos|futebol)/.test(u) }];
const MERCADO = /contrat|refor[cç]|novo t[eé]cnico|treinador|negoci|acert[ao]|anuncia|empr[eé]st|renov|proposta|transfer|mercado da bola|vend[ae]|vendid|interess|rescis|rescind|despede|de sa[ií]da/i;
const FORA = /feminin|futsal|sub-?\d\d|ingresso|ao vivo|onde assistir|enquete|aposta|doping|pol[ií]cia|preso|morre|morte|patroc|novo est[aá]dio|demiss|copa do mundo \d|divis[aã]o de vagas/i;
const limpa = s => s.replace(/<!\[CDATA\[|\]\]>/g, "").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").trim();
const diaBR = d => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(d);
const chave = t => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9 ]/g, "").split(" ").filter(p => p.length > 4);
const igual = (a, b) => { const x = chave(a), y = new Set(chave(b)); return x.filter(p => y.has(p)).length >= Math.max(3, Math.min(x.length, y.size) * 0.6); };
let d = { dias: {} }; try { d = JSON.parse(readFileSync(ARQ, "utf8")); } catch { }
let certo = 0, novas = 0; const agora = Date.now();
for (const f of FONTES) try {
  const r = await fetch(f.rss, { headers: { "User-Agent": "Mozilla/5.0 (leitor RSS)" }, signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error(r.status);
  const xml = await r.text(); certo++;
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const campo = k => { const x = new RegExp(`<${k}>([\\s\\S]*?)</${k}>`).exec(m[1]); return x ? limpa(x[1]) : ""; };
    const t = campo("title").slice(0, 160), u = campo("link").split("?")[0], q = new Date(campo("pubDate"));
    if (!t || !f.ok(u) || isNaN(q) || q > agora + 36e5 || !MERCADO.test(t) || FORA.test(t)) continue;
    const l = d.dias[diaBR(q)] ||= []; if (l.length >= POR_DIA || l.some(x => x.u === u || igual(x.t, t))) continue;
    l.push({ t, u, s: f.site }); novas++;
  }
} catch (e) { console.error(f.site, String(e)); }
if (!certo) process.exit(1);
d.dias = Object.fromEntries(Object.entries(d.dias).sort().slice(-DIAS)); if (novas || !d.em) d.em = new Date().toISOString();
writeFileSync(ARQ, JSON.stringify(d)); console.log(novas, "novas;", Object.keys(d.dias).length, "dias");
