const CACHE = "mb-92a301b3cb";
const ARQS = ["./", "css/celular.css", "css/estilo.css", "css/gestao.css", "css/online.css", "css/telas2.css", "dados/atributos_estimados.json", "dados/db.json", "dados/novidades.json", "icone-192.png", "icone-512.png", "img/estadio.jpg", "index.html", "js/album.js", "js/app.js", "js/arbitragem.js", "js/atleta3d.js", "js/bola3d.js", "js/carreira.js", "js/cartas.js", "js/celular.js", "js/ciclo.js", "js/clubes.js", "js/coletiva.js", "js/comando.js", "js/competicoes.js", "js/conquistas.js", "js/contratos.js", "js/copinha.js", "js/corre3d.js", "js/diretoria.js", "js/disciplina.js", "js/duelo3d.js", "js/escalacao.js", "js/estadio3d.js", "js/estaduais.js", "js/extras6.js", "js/fase1.js", "js/fase2.js", "js/formatos.js", "js/gestao.js", "js/gestos3d.js", "js/imprensa.js", "js/jogo.js", "js/lance2d.js", "js/leitura.js", "js/midia.js", "js/motor.js", "js/movimento.js", "js/mundo.js", "js/mundoreal.js", "js/narrador.js", "js/negociacao.js", "js/novidades.js", "js/obediencia.js", "js/online.js", "js/ordem3d.js", "js/partida.js", "js/perguntas.js", "js/plano.js", "js/pretemporada.js", "js/rodada8.js", "js/sala.js", "js/satisfacao.js", "js/selecao.js", "js/sorteio.js", "js/telas.js", "js/telas2.js", "js/transferencias.js", "js/ultimodia.js", "js/util.js", "js/var.js", "js/videos.js", "js/visao3d.js", "js/web.js", "lib/THREE_LICENSE.txt", "lib/atleta.json", "lib/three-mb.js", "manifest.json", "sons/CREDITOS.txt", "sons/apito_curto.mp3", "sons/apito_longo.mp3", "sons/aplausos.mp3", "sons/bola_chute.wav", "sons/bola_passe.wav", "sons/cartao_adversario.mp3", "sons/entrada_times.mp3", "sons/estadio_camada.mp3", "sons/estadio_loop.mp3", "sons/estadio_lotado.mp3", "sons/falta_dura.mp3", "sons/festa_classificacao.mp3", "sons/fogos.mp3", "sons/gol_visitante.mp3", "sons/meu_gol.mp3", "sons/ole.mp3", "sons/treino_ambiente.mp3", "sons/uh_antigo.mp3", "sons/uh_torcida.mp3", "sons/vaia.mp3", "sons/vinheta.mp3", "videos/_tecnicos/elenco/t01/bronca.webp", "videos/_tecnicos/elenco/t01/cabisbaixo.webp", "videos/_tecnicos/elenco/t01/festa.webp", "videos/_tecnicos/elenco/t01/maos.webp", "videos/_tecnicos/elenco/t01/ordem.webp", "videos/_tecnicos/elenco/t01/tenso.webp", "videos/_tecnicos/elenco/t02/bronca.webp", "videos/_tecnicos/elenco/t02/cabisbaixo.webp", "videos/_tecnicos/elenco/t02/festa.webp", "videos/_tecnicos/elenco/t02/maos.webp", "videos/_tecnicos/elenco/t02/ordem.webp", "videos/_tecnicos/elenco/t02/tenso.webp", "videos/_tecnicos/elenco/t03/bronca.webp", "videos/_tecnicos/elenco/t03/cabisbaixo.webp", "videos/_tecnicos/elenco/t03/festa.webp", "videos/_tecnicos/elenco/t03/maos.webp", "videos/_tecnicos/elenco/t03/ordem.webp", "videos/_tecnicos/elenco/t03/tenso.webp", "videos/_tecnicos/elenco/t04/bronca.webp", "videos/_tecnicos/elenco/t04/cabisbaixo.webp", "videos/_tecnicos/elenco/t04/festa.webp", "videos/_tecnicos/elenco/t04/maos.webp", "videos/_tecnicos/elenco/t04/ordem.webp", "videos/_tecnicos/elenco/t04/tenso.webp", "videos/_tecnicos/elenco/t05/bronca.webp", "videos/_tecnicos/elenco/t05/cabisbaixo.webp", "videos/_tecnicos/elenco/t05/festa.webp", "videos/_tecnicos/elenco/t05/maos.webp", "videos/_tecnicos/elenco/t05/ordem.webp", "videos/_tecnicos/elenco/t05/tenso.webp", "videos/_tecnicos/elenco/t06/bronca.webp", "videos/_tecnicos/elenco/t06/cabisbaixo.webp", "videos/_tecnicos/elenco/t06/festa.webp", "videos/_tecnicos/elenco/t06/maos.webp", "videos/_tecnicos/elenco/t06/ordem.webp", "videos/_tecnicos/elenco/t06/tenso.webp", "videos/_tecnicos/tecnico-2/entrada.mp4", "videos/_tecnicos/tecnico-2/entrada.webp", "videos/_tecnicos/tecnico-2/gol_favor.mp4", "videos/_tecnicos/tecnico-2/gol_favor.webp", "videos/_tecnicos/tecnico-2/gol_favor_feliz.webp", "videos/_tecnicos/tecnico-2/orienta.mp4", "videos/_tecnicos/tecnico-2/orienta.webp", "videos/_tecnicos/tecnico-2/tecnico.mp4", "videos/_tecnicos/tecnico-2/tecnico.webp", "videos/_tecnicos/tecnico-2/tecnico_bronca.webp", "videos/_tecnicos/tecnico-2/tecnico_ordem.webp", "videos/_tecnicos/tecnico-2/tecnico_tenso.webp", "videos/manifest.json"];
const MIDIA = a => /\.(mp3|ogg|wav|m4a|mp4|webm|webp|jpg|png|svg)$/i.test(a); let t0 = 0;
const pegar = a => new Request(encodeURI(a), { cache: "no-cache" });
self.addEventListener("install", e => { t0 = Date.now(); e.waitUntil(caches.open(CACHE).then(c => c.addAll(ARQS.filter(a => !MIDIA(a)).map(pegar))).then(() => self.skipWaiting())); });
self.addEventListener("activate", e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()).then(avisar).then(midias)); });
async function midias() {
  const c = await caches.open(CACHE), l = ARQS.filter(MIDIA);
  for (let i = 0; i < l.length; i += 6) await Promise.all(l.slice(i, i + 6).map(async a => { try { const q = pegar(a); if (!await c.match(q)) await c.add(q); } catch (er) { } }));
}
async function avisar() {
  for (const c of await self.clients.matchAll({ type: "window" })) {
    const v = await new Promise(ok => { const m = new MessageChannel(); m.port1.onmessage = e => ok(e.data); c.postMessage("mb-versao", [m.port2]); setTimeout(() => ok(null), 1500); });
    if (v && v.v) { if ("mb-" + v.v !== CACHE) c.postMessage("mb-nova"); continue; }
    if ((t0 && Date.now() - t0 < 30000) || (!v && /[?&](desafio|sala)=/.test(c.url))) c.navigate(c.url).catch(() => {});
  }
}
self.addEventListener("fetch", e => {
  if (e.request.method !== "GET" || new URL(e.request.url).pathname.startsWith("/api/")) return;
  const faixa = /^bytes=([0-9]+)-([0-9]*)$/.exec(e.request.headers.get("range") || "");
  if (faixa) {
    e.respondWith(caches.match(e.request.url, { ignoreSearch: true }).then(async r => {
      if (!r) return fetch(e.request);
      const b = await r.blob(), de = +faixa[1], ate = Math.min(faixa[2] ? +faixa[2] : b.size - 1, b.size - 1);
      if (de >= b.size) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${b.size}` } });
      return new Response(b.slice(de, ate + 1), { status: 206, headers: { "Content-Type": r.headers.get("Content-Type") || "video/mp4",
        "Content-Range": `bytes ${de}-${ate}/${b.size}`, "Content-Length": String(ate - de + 1), "Accept-Ranges": "bytes" } });
    }));
    return;
  }
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(r => r || fetch(e.request)));
});
