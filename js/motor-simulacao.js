/*
 * Manager Brasil — Motor de Simulação de Partida (js/motor-simulacao.js)
 *
 * Gera uma partida completa, do apito inicial ao apito final:
 * 90 minutos + acréscimos dos dois tempos, a partir de escalações,
 * posições, táticas e atributos (0-100) dos jogadores.
 *
 * Princípios (pedido do Ricardo, 21/12/2026):
 * - O motor decide o que acontece; a apresentação (vídeo/campo) só mostra
 *   o que foi simulado, a partir do registro (frames + eventos).
 * - Sem placar predeterminado e sem copiar lances de referência:
 *   vídeos do São Paulo Futebol Clube e capturas do Score! Match são só
 *   referência de câmera/apresentação para quem renderiza.
 * - Semente aleatória reproduzível: mesma configuração + mesma semente
 *   = mesma partida, quadro a quadro. O time mais forte tende a vencer,
 *   mas nunca tem a vitória garantida.
 * - Cada ação combina os atributos relevantes com pressão, distância,
 *   ângulo, espaço, fadiga e oposição. Um ponta rápido ganha mais
 *   corridas (velocidade), mas não finaliza melhor por isso
 *   (finalização é outro atributo).
 * - Valores faltantes usam padrões por posição e são listados em
 *   `padroesAssumidos` no resultado.
 *
 * Uso:
 *   var resultado = MB.Simulacao.simularPartida({
 *     semente: "classico-1",
 *     mandante:  { nome: "São Paulo Futebol Clube", tatica: {...},
 *                  titulares: [ {nome, posicao, numero, atributos:{...}} x11 ],
 *                  banco: [ ... ] },
 *     visitante: { ... }
 *   });
 *   // resultado: { placar, eventos, passes, frames, estatisticas,
 *   //              notas, padroesAssumidos, acrescimos, checksum }
 *
 * Coordenadas do campo: x 0..100 (comprimento), y 0..64 (largura).
 * No 1º tempo o mandante ataca para +x; no 2º tempo os lados invertem.
 * Frames são gravados a cada 1 segundo de relógio de jogo, incluindo
 * bola parada (com marca de replay quando cabível) e o intervalo —
 * quem renderiza não precisa pular tempo de bola rolando.
 */
(function (global) {
  "use strict";

  /* ---------------- utilidades determinísticas ---------------- */

  function hashSemente(semente) {
    var s = String(semente == null ? "manager-brasil" : semente);
    var h = 2166136261 >>> 0;
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  // mulberry32: PRNG rápido e reproduzível a partir da semente.
  function criarRng(semente) {
    var a = hashSemente(semente);
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function clamp(v, min, max) { return v < min ? min : v > max ? max : v; }
  function dist(ax, ay, bx, by) { var dx = ax - bx, dy = ay - by; return Math.sqrt(dx * dx + dy * dy); }
  // Probabilidade logística a partir de uma "vantagem" em pontos de atributo.
  function prob(vantagem, escala) { return 1 / (1 + Math.exp(-vantagem / (escala || 9))); }

  /* ---------------- atributos e padrões ---------------- */

  var ATRIBUTOS = ["velocidade", "passe", "controle", "finalizacao",
    "marcacao", "resistencia", "decisao"];
  var ATRIBUTOS_GOL = ["reflexos", "posicionamento"];

  // Padrões por posição quando o valor não é informado (0-100).
  var PADRAO_POSICAO = {
    GOL: { velocidade: 45, passe: 55, controle: 50, finalizacao: 20, marcacao: 40, resistencia: 60, decisao: 65, reflexos: 68, posicionamento: 66 },
    ZAG: { velocidade: 62, passe: 62, controle: 58, finalizacao: 40, marcacao: 72, resistencia: 70, decisao: 64 },
    LD:  { velocidade: 74, passe: 66, controle: 64, finalizacao: 45, marcacao: 66, resistencia: 74, decisao: 62 },
    LE:  { velocidade: 74, passe: 66, controle: 64, finalizacao: 45, marcacao: 66, resistencia: 74, decisao: 62 },
    VOL: { velocidade: 64, passe: 70, controle: 66, finalizacao: 48, marcacao: 70, resistencia: 74, decisao: 68 },
    MC:  { velocidade: 68, passe: 74, controle: 72, finalizacao: 58, marcacao: 60, resistencia: 72, decisao: 70 },
    MEI: { velocidade: 70, passe: 78, controle: 78, finalizacao: 66, marcacao: 48, resistencia: 66, decisao: 74 },
    PD:  { velocidade: 82, passe: 68, controle: 74, finalizacao: 64, marcacao: 42, resistencia: 68, decisao: 64 },
    PE:  { velocidade: 82, passe: 68, controle: 74, finalizacao: 64, marcacao: 42, resistencia: 68, decisao: 64 },
    ATA: { velocidade: 76, passe: 60, controle: 70, finalizacao: 74, marcacao: 40, resistencia: 66, decisao: 66 }
  };

  // Âncora tática (x,y) de cada posição, no referencial de quem ataca +x.
  var ANCORA = {
    GOL: [4, 32], ZAG: [20, 32], LD: [24, 8], LE: [24, 56],
    VOL: [36, 32], MC: [46, 32], MEI: [58, 32],
    PD: [66, 9], PE: [66, 55], ATA: [72, 32]
  };

  function normalizarJogador(bruto, timeIdx, idx, padroes) {
    var pos = String((bruto && bruto.posicao) || "MC").toUpperCase();
    if (!PADRAO_POSICAO[pos]) pos = "MC";
    var nome = (bruto && bruto.nome) || ("Jogador " + (idx + 1));
    var attrsBrutos = (bruto && bruto.atributos) || {};
    var attrs = {};
    var lista = ATRIBUTOS.concat(pos === "GOL" ? ATRIBUTOS_GOL : []);
    lista.forEach(function (a) {
      var v = attrsBrutos[a];
      if (typeof v !== "number" || !isFinite(v)) {
        attrs[a] = PADRAO_POSICAO[pos][a];
        padroes.push(nome + " (" + pos + "): " + a + " = " + attrs[a] + " (padrão da posição)");
      } else {
        attrs[a] = clamp(v, 0, 100);
      }
    });
    return {
      id: timeIdx + "-" + idx,
      idExterno: bruto && bruto.idExterno != null ? bruto.idExterno : null,
      instrucao: (bruto && bruto.instrucao) || null,
      nome: nome,
      posicao: pos,
      numero: (bruto && bruto.numero) || (idx + 1),
      atributos: attrs,
      time: timeIdx,
      x: 50, y: 32, fadiga: 0, emCampo: false, expulso: false,
      amarelos: 0, minutos: 0, entrou: null, saiu: null,
      stats: { passes: 0, passesCertos: 0, chutes: 0, chutesNoGol: 0, gols: 0,
        assistencias: 0, desarmes: 0, interceptacoes: 0, dribles: 0, driblesCertos: 0,
        faltas: 0, faltasSofridas: 0, defesas: 0, golsSofridos: 0, distancia: 0,
        corridasGanhas: 0, corridasPerdidas: 0, xg: 0 }
    };
  }

  function normalizarTatica(bruta, nomeTime, padroes) {
    var t = bruta || {};
    function campo(nome, padrao, min, max) {
      var v = t[nome];
      if (typeof v !== "number" || !isFinite(v)) {
        padroes.push(nomeTime + ": tática " + nome + " = " + padrao + " (padrão)");
        return padrao;
      }
      return clamp(v, min, max);
    }
    return {
      formacao: t.formacao || "4-3-3",
      // -2 retranca ... +2 ataque total
      mentalidade: campo("mentalidade", 0, -2, 2),
      // 0..100
      pressao: campo("pressao", 50, 0, 100),
      ritmo: campo("ritmo", 50, 0, 100),
      largura: campo("largura", 50, 0, 100),
      linhaDefensiva: campo("linhaDefensiva", 50, 0, 100),
      jogoDireto: campo("jogoDireto", 50, 0, 100)
    };
  }

  /* ---------------- motor ---------------- */

  function simularPartida(config) {
    config = config || {};
    var rng = criarRng(config.semente);
    var padroes = [];

    var times = [config.mandante || {}, config.visitante || {}].map(function (cfg, ti) {
      var nome = cfg.nome || (ti === 0 ? "Mandante" : "Visitante");
      var titularesBrutos = (cfg.titulares || []).slice(0, 11);
      while (titularesBrutos.length < 11) {
        padroes.push(nome + ": titular " + (titularesBrutos.length + 1) + " ausente — jogador genérico criado");
        titularesBrutos.push({ nome: nome + " " + (titularesBrutos.length + 1), posicao: "MC" });
      }
      var titulares = titularesBrutos.map(function (j, i) { return normalizarJogador(j, ti, i, padroes); });
      var banco = (cfg.banco || []).map(function (j, i) {
        return normalizarJogador(j, ti, 11 + i, padroes);
      });
      titulares.forEach(function (j) { j.emCampo = true; j.entrou = 0; });
      return {
        nome: nome, tatica: normalizarTatica(cfg.tatica, nome, padroes),
        jogadores: titulares.concat(banco), substituicoes: 0, gols: 0,
        // Time do técnico humano: quem substitui é ele (comando manual),
        // não a IA do motor. Padrão: automático.
        subAutomatica: cfg.subAutomatica !== false
      };
    });

    // Deslocamento lateral das âncoras repetidas (ex.: dois ZAG, dois MC).
    times.forEach(function (time) {
      var contagem = {};
      time.jogadores.forEach(function (j) {
        var n = contagem[j.posicao] = (contagem[j.posicao] || 0) + 1;
        j.ordemPosicao = n;
      });
      var total = {};
      time.jogadores.forEach(function (j) { total[j.posicao] = (total[j.posicao] || 0) + 1; });
      time.jogadores.forEach(function (j) {
        var t = total[j.posicao];
        j.deslocY = t > 1 ? (j.ordemPosicao - (t + 1) / 2) * 11 : 0;
        j.deslocX = (j.posicao === "MC" && t > 1) ? (j.ordemPosicao - (t + 1) / 2) * 6 : 0;
      });
    });

    // Comandos do técnico durante a partida (substituição manual, tática,
    // formação, instrução individual). Aplicados no início do minuto
    // indicado, SEM consumir o RNG: re-simular com a mesma semente +
    // comandos mantém idêntico tudo o que aconteceu antes do comando —
    // é assim que a partida ao vivo aceita ordens sem reescrever o passado.
    var comandosPendentes = (config.comandos || []).slice().sort(function (a, b) {
      return (a.tempo - b.tempo) || (a.minuto - b.minuto);
    });
    var comandosAplicados = [], comandosRejeitados = [];

    var eventos = [];   // eventos narráveis (apito, gol, cartão, substituição...)
    var passes = [];    // registro de TODOS os passes
    var frames = [];    // 1 frame por segundo de relógio
    var stats = [0, 1].map(function () {
      return { posseSegundos: 0, passes: 0, passesCertos: 0, chutes: 0, chutesNoGol: 0,
        xg: 0, defesas: 0, faltas: 0, amarelos: 0, vermelhos: 0, escanteios: 0,
        impedimentos: 0, desarmes: 0, interceptacoes: 0, gols: 0 };
    });

    var estado = {
      tempo: 1, relogio: 0, // segundos dentro do tempo atual
      acrescimos: [0, 0], bolaParada: 0, replayAte: -1,
      posse: 0, portador: null, bola: { x: 50, y: 32 },
      voo: null, // {deX,deY,paraX,paraY,t, dur, aoChegar}
      decisaoEm: 2, ultimoPasse: null, bolaRolando: false
    };

    function dirAtaque(ti) { // +1 se ataca para +x neste tempo
      var base = ti === 0 ? 1 : -1;
      return estado.tempo === 1 ? base : -base;
    }
    function progresso(j) { // 0 = próprio gol, 100 = gol adversário
      return dirAtaque(j.time) > 0 ? j.x : 100 - j.x;
    }
    function emCampo(ti) {
      return times[ti].jogadores.filter(function (j) { return j.emCampo && !j.expulso; });
    }
    function goleiro(ti) {
      return emCampo(ti).filter(function (j) { return j.posicao === "GOL"; })[0] || emCampo(ti)[0];
    }
    function relogioTexto() {
      var base = estado.tempo === 1 ? 0 : 45;
      var min = base + Math.floor(estado.relogio / 60);
      var seg = Math.floor(estado.relogio % 60);
      return (min < 10 ? "0" : "") + min + ":" + (seg < 10 ? "0" : "") + seg;
    }
    function registrar(tipo, texto, extra) {
      var ev = { tempo: estado.tempo, relogio: relogioTexto(),
        minuto: (estado.tempo === 1 ? 0 : 45) + Math.floor(estado.relogio / 60) + 1,
        tipo: tipo, texto: texto, placar: [times[0].gols, times[1].gols] };
      if (extra) for (var k in extra) ev[k] = extra[k];
      eventos.push(ev);
      return ev;
    }
    // Atributo efetivo: fadiga corrói mais quem tem pouca resistência.
    function ef(j, atributo) {
      var base = j.atributos[atributo];
      var desgaste = j.fadiga * (1.15 - j.atributos.resistencia / 160);
      return clamp(base * (1 - 0.22 * desgaste), 5, 100);
    }
    function pressaoSobre(j) { // 0 livre ... 1 cercado
      var menor = 99;
      emCampo(1 - j.time).forEach(function (o) {
        var d = dist(j.x, j.y, o.x, o.y);
        if (d < menor) menor = d;
      });
      return clamp(1 - menor / 14, 0, 1);
    }
    function adversarioMaisPerto(j) {
      var melhor = null, menor = 99;
      emCampo(1 - j.time).forEach(function (o) {
        var d = dist(j.x, j.y, o.x, o.y);
        if (d < menor) { menor = d; melhor = o; }
      });
      return { jogador: melhor, distancia: menor };
    }

    function posicionarParaSaida(timeComBola) {
      times.forEach(function (time, ti) {
        emCampo(ti).forEach(function (j) {
          var a = ANCORA[j.posicao];
          var x = dirAtaque(ti) > 0 ? a[0] + j.deslocX : 100 - a[0] - j.deslocX;
          var y = clamp(a[1] + j.deslocY, 4, 60);
          j.x = x; j.y = y;
        });
      });
      var emCampoSaida = emCampo(timeComBola);
      var ata = emCampoSaida.filter(function (j) { return j.posicao === "ATA"; })[0]
        || emCampoSaida[emCampoSaida.length - 1];
      ata.x = 50; ata.y = 32;
      estado.bola.x = 50; estado.bola.y = 32;
      estado.portador = ata; estado.posse = timeComBola;
      estado.voo = null; estado.decisaoEm = 2.5;
    }

    /* ---------- ações ---------- */

    function iniciarVoo(paraX, paraY, velocidade, aoChegar) {
      var d = dist(estado.bola.x, estado.bola.y, paraX, paraY);
      estado.voo = { deX: estado.bola.x, deY: estado.bola.y, paraX: paraX, paraY: paraY,
        t: 0, dur: Math.max(0.35, d / velocidade), aoChegar: aoChegar };
      estado.portador = null;
    }

    function bolaParada(segundos, comReplay) {
      estado.bolaParada = Math.max(estado.bolaParada, segundos);
      estado.bolaRolando = false;
      if (comReplay) estado.replayAte = estado.relogio + segundos;
    }

    function darCartao(j, motivo) {
      var ti = j.time;
      var vermelhoDireto = rng() < 0.004;
      if (vermelhoDireto || j.amarelos >= 1) {
        j.expulso = true; j.emCampo = false; j.saiu = estado.relogio;
        stats[ti].vermelhos++;
        registrar("vermelho", "Cartão vermelho para " + j.nome + " (" + times[ti].nome + ") — " + motivo + ".",
          { jogador: j.nome, jogadorId: j.idExterno, time: ti });
        bolaParada(14, true);
      } else {
        j.amarelos++; stats[ti].amarelos++;
        registrar("amarelo", "Cartão amarelo para " + j.nome + " (" + times[ti].nome + ") — " + motivo + ".",
          { jogador: j.nome, jogadorId: j.idExterno, time: ti });
        bolaParada(8, false);
      }
    }

    function faltaDe(defensor, vitima, local) {
      var ti = defensor.time;
      stats[ti].faltas++; defensor.stats.faltas++; vitima.stats.faltasSofridas++;
      var progVitima = progresso(vitima);
      var naArea = progVitima > 84 && vitima.y > 14 && vitima.y < 50;
      registrar("falta", "Falta de " + defensor.nome + " em " + vitima.nome + ".",
        { jogador: defensor.nome, jogadorId: defensor.idExterno,
          vitima: vitima.nome, vitimaId: vitima.idExterno, time: ti });
      // Lesão rara na entrada: a vítima sai e o time precisa substituir
      // (manual no time do técnico; automática no time da IA).
      if (vitima.posicao !== "GOL" && rng() < 0.012) {
        vitima.emCampo = false; vitima.saiu = estado.relogio; vitima.lesionado = true;
        registrar("lesao", vitima.nome + " fica no chão após a entrada e não tem condições de continuar.",
          { jogador: vitima.nome, jogadorId: vitima.idExterno, time: vitima.time });
        bolaParada(20, false);
      }
      if (rng() < 0.16) darCartao(defensor, "falta " + (naArea ? "dentro da área" : "para parar o ataque"));
      if (naArea) {
        registrar("penalti", "Pênalti para " + times[vitima.time].nome + "!",
          { time: vitima.time, vitima: vitima.nome, vitimaId: vitima.idExterno });
        cobrarPenalti(vitima.time);
      } else {
        bolaParada(10, false);
        estado.posse = vitima.time;
        estado.bola.x = vitima.x; estado.bola.y = vitima.y;
        estado.portador = vitima;
        estado.decisaoEm = 1.5;
        if (progVitima > 72 && rng() < 0.55) {
          // Falta perigosa: cobrança direta ou cruzamento na área.
          estado.decisaoEm = 0.1;
          estado.cobrancaFalta = true;
        }
      }
    }

    function cobrarPenalti(ti) {
      var cobrador = emCampo(ti).filter(function (j) { return j.posicao !== "GOL"; })
        .sort(function (a, b) {
        var bonus = function (j) { return j.posicao === "ATA" ? 9 : j.posicao === "MEI" ? 4 : 0; };
        return (b.atributos.finalizacao + bonus(b)) - (a.atributos.finalizacao + bonus(a));
      })[0];
      var gol = goleiro(1 - ti);
      bolaParada(16, true);
      estado.bola.x = dirAtaque(ti) > 0 ? 89 : 11; estado.bola.y = 32;
      estado.portador = cobrador; estado.posse = ti;
      finalizar(cobrador, { penalti: true, xg: 0.76 });
    }

    function finalizar(j, opcoes) {
      opcoes = opcoes || {};
      var ti = j.time, dir = dirAtaque(ti);
      var golX = dir > 0 ? 100 : 0;
      var d = dist(j.x, j.y, golX, 32);
      var angulo = Math.atan2(7.32, Math.max(d, 1)); // abertura do gol vista do chute
      var pressao = pressaoSobre(j);
      var xg = opcoes.xg != null ? opcoes.xg
        : clamp(0.045 * Math.exp(-d / 22) * (0.35 + angulo * 0.8) * (1 - 0.45 * pressao), 0.01, 0.85);
      stats[ti].chutes++; j.stats.chutes++; stats[ti].xg += xg; j.stats.xg += xg;

      // No alvo? finalização + decisão contra pressão, distância e fadiga.
      var pAlvo = opcoes.penalti ? 0.86
        : prob((ef(j, "finalizacao") - 58) + (ef(j, "decisao") - 65) * 0.35
            - d * 0.4 - pressao * 12, 11);
      var alvoY = 32 + (rng() * 2 - 1) * 3.4;
      var destinoX = golX, destinoY = alvoY;
      var resultado;
      var gk = goleiro(1 - ti);

      if (rng() > pAlvo) {
        resultado = rng() < 0.16 ? "trave" : "fora";
        destinoY = 32 + (rng() < 0.5 ? -1 : 1) * (4.2 + rng() * 4);
        registrar(resultado === "trave" ? "trave" : "chute_fora",
          (resultado === "trave" ? "Na trave! " : "Para fora. ") + j.nome + " finaliza" +
          (opcoes.penalti ? " o pênalti" : "") + " e a bola não entra.",
          { jogador: j.nome, jogadorId: j.idExterno, time: ti, xg: +xg.toFixed(3),
            penalti: !!opcoes.penalti, longe: d > 24 });
      } else {
        stats[ti].chutesNoGol++; j.stats.chutesNoGol++;
        // Gol? qualidade do chute contra reflexos + posicionamento do goleiro.
        var qualidade = ef(j, "finalizacao") * 0.55 + ef(j, "decisao") * 0.2
          + xg * 40 - pressao * 10;
        var defesa = (ef(gk, "reflexos") * 0.6 + ef(gk, "posicionamento") * 0.4)
          + (opcoes.penalti ? 12 : 2);
        if (rng() < prob(qualidade - defesa, 10)) {
          resultado = "gol";
        } else if (rng() < 0.72) {
          resultado = "defesa";
          stats[1 - ti].defesas++; gk.stats.defesas++;
          registrar("defesa", "Defesa de " + gk.nome + "! " + j.nome + " finaliza e o goleiro salva.",
            { jogador: gk.nome, jogadorId: gk.idExterno, chutador: j.nome,
              chutadorId: j.idExterno, time: 1 - ti, xg: +xg.toFixed(3),
              penalti: !!opcoes.penalti, longe: d > 24 });
        } else {
          resultado = "bloqueio";
          registrar("bloqueio", "Bloqueado! O chute de " + j.nome + " explode na defesa.",
            { jogador: j.nome, jogadorId: j.idExterno, time: ti, xg: +xg.toFixed(3),
              penalti: !!opcoes.penalti, longe: d > 24 });
        }
      }

      var assistente = estado.ultimoPasse && estado.ultimoPasse.para === j.id
        ? estado.ultimoPasse.de : null;
      iniciarVoo(destinoX, destinoY, 30, function () {
        if (resultado === "gol") confirmarGol(j, assistente, xg, opcoes);
        else if (resultado === "defesa" && rng() < 0.45) escanteio(ti);
        else if (resultado === "bloqueio" && rng() < 0.5) escanteio(ti);
        else if (resultado === "trave" && rng() < 0.4) rebote(ti);
        else if (resultado === "fora" && rng() < 0.25) escanteio(ti);
        else tiroDeMeta(1 - ti);
      });
    }

    function confirmarGol(j, assistente, xg, opcoes) {
      var ti = j.time;
      // Validação: impedimento/falta na origem podem anular via VAR.
      var revisado = rng() < 0.14;
      if (revisado) {
        registrar("var", "VAR revisando o gol de " + j.nome + "...", { time: ti });
        bolaParada(22, true);
        if (rng() < 0.18) {
          registrar("gol_anulado", "Gol anulado! O VAR marca impedimento na origem da jogada de " +
            times[ti].nome + ".", { jogador: j.nome, jogadorId: j.idExterno, time: ti });
          tiroDeMeta(1 - ti);
          return;
        }
        registrar("var", "Gol validado pelo VAR.", { time: ti });
      }
      times[ti].gols++; stats[ti].gols++; j.stats.gols++;
      var golContra = goleiro(1 - ti); golContra.stats.golsSofridos++;
      var textoAssistencia = "", assistenteObj = null;
      if (assistente) {
        var a = times[ti].jogadores.filter(function (p) { return p.id === assistente; })[0];
        if (a && a !== j) {
          a.stats.assistencias++; assistenteObj = a;
          textoAssistencia = " Assistência de " + a.nome + ".";
        }
      }
      registrar("gol", "GOL de " + times[ti].nome + "! " + j.nome + " balança a rede." + textoAssistencia,
        { jogador: j.nome, jogadorId: j.idExterno, time: ti, xg: +xg.toFixed(3),
          validado: true, penalti: !!opcoes.penalti,
          assistente: assistenteObj ? assistenteObj.nome : null,
          assistenteId: assistenteObj ? assistenteObj.idExterno : null });
      bolaParada(24, true);
      posicionarParaSaida(1 - ti);
      estado.decisaoEm = 3;
    }

    function rebote(ti) {
      var candidatos = emCampo(ti).filter(function (j) { return progresso(j) > 70; });
      var j = candidatos.length ? candidatos[Math.floor(rng() * candidatos.length)] : emCampo(ti)[9];
      estado.posse = ti; estado.portador = j;
      estado.bola.x = j.x; estado.bola.y = j.y; estado.decisaoEm = 1.2;
      registrar("rebote", "A bola sobra para " + j.nome + " na área!", { jogador: j.nome, jogadorId: j.idExterno, time: ti });
    }

    function escanteio(ti) {
      stats[ti].escanteios++;
      registrar("escanteio", "Escanteio para " + times[ti].nome + ".", { time: ti });
      bolaParada(12, false);
      var cobrador = emCampo(ti).filter(function (j) { return j.posicao === "PD" || j.posicao === "PE" || j.posicao === "MEI"; })[0]
        || emCampo(ti)[8];
      estado.posse = ti; estado.portador = cobrador;
      estado.bola.x = dirAtaque(ti) > 0 ? 99 : 1;
      estado.bola.y = rng() < 0.5 ? 1 : 63;
      cobrador.x = estado.bola.x; cobrador.y = estado.bola.y;
      estado.decisaoEm = 0.6; estado.cobrancaEscanteio = true;
    }

    function tiroDeMeta(ti) {
      var gk = goleiro(ti);
      estado.posse = ti; estado.portador = gk;
      estado.bola.x = gk.x; estado.bola.y = gk.y;
      estado.decisaoEm = 2.5;
      bolaParada(7, false);
    }

    function lateralPara(ti, x, y) {
      var cobrador = emCampo(ti).filter(function (j) { return j.posicao !== "GOL"; })
        .sort(function (a, b) { return dist(a.x, a.y, x, y) - dist(b.x, b.y, x, y); })[0];
      estado.posse = ti; estado.portador = cobrador;
      estado.bola.x = x; estado.bola.y = clamp(y, 1, 63);
      cobrador.x = x; cobrador.y = estado.bola.y;
      estado.decisaoEm = 2;
      bolaParada(6, false);
    }

    function tentarPasse(j, opcoes) {
      opcoes = opcoes || {};
      var ti = j.time, dir = dirAtaque(ti);
      var companheiros = emCampo(ti).filter(function (c) { return c !== j && c.posicao !== "GOL"; });
      if (!companheiros.length) return;
      var tat = times[ti].tatica;
      // Escolha do alvo: avanço, espaço livre e qualidade do recebedor,
      // ponderados pela decisão de quem passa e pelo jogo direto do time.
      var melhor = null, melhorNota = -1e9;
      companheiros.forEach(function (c) {
        var d = dist(j.x, j.y, c.x, c.y);
        var avanco = (progresso(c) - progresso(j));
        var espaco = 14 - Math.min(14, adversarioMaisPerto(c).distancia);
        var nota = avanco * (0.5 + tat.jogoDireto / 90)
          + (14 - espaco) * 0.8
          - Math.abs(d - (12 + tat.jogoDireto * 0.22)) * 0.55
          + ef(c, "controle") * 0.06
          + (rng() - 0.5) * (46 - ef(j, "decisao") * 0.32);
        if (opcoes.enfiada) nota += avanco * 1.6 + ef(c, "velocidade") * 0.22;
        if (opcoes.cruzamento) nota += (c.posicao === "ATA" ? 26 : 0) + progresso(c) * 0.3;
        if (nota > melhorNota) { melhorNota = nota; melhor = c; }
      });
      var alvo = melhor;
      var d = dist(j.x, j.y, alvo.x, alvo.y);
      var pressao = pressaoSobre(j);
      var marcador = adversarioMaisPerto(alvo);
      var anguloDificil = Math.abs(alvo.y - j.y) / Math.max(d, 1); // passe lateral longo é mais arriscado

      // Impedimento em passe em profundidade.
      if (progresso(alvo) > 62 && progresso(alvo) - progresso(j) > 12 && rng() < 0.02
          * (1.25 - ef(alvo, "decisao") / 100)) {
        stats[ti].impedimentos++;
        registrar("impedimento", alvo.nome + " é flagrado em impedimento.",
          { jogador: alvo.nome, jogadorId: alvo.idExterno, time: ti });
        bolaParada(8, false);
        tiroDeMeta(1 - ti);
        return;
      }

      var vantagem = ef(j, "passe") * 0.38 + ef(alvo, "controle") * 0.22
        + ef(j, "decisao") * 0.12
        - d * (opcoes.enfiada ? 0.72 : 0.5)
        - pressao * 10 - anguloDificil * 4
        - ef(marcador.jogador, "marcacao") * 0.07
        + 3;
      var pCerto = clamp(prob(vantagem, 14), 0.08, 0.985);

      stats[ti].passes++; j.stats.passes++;
      var destinoX = alvo.x + dir * (opcoes.enfiada ? 7 : 1.5);
      var destinoY = alvo.y + (rng() * 2 - 1) * 2;
      var certo = rng() < pCerto;
      passes.push({ tempo: estado.tempo, relogio: relogioTexto(), de: j.nome, para: alvo.nome,
        time: ti, certo: certo, enfiada: !!opcoes.enfiada, cruzamento: !!opcoes.cruzamento,
        distancia: +d.toFixed(1) });

      iniciarVoo(destinoX, destinoY, opcoes.cruzamento ? 24 : 21, function () {
        if (certo) {
          stats[ti].passesCertos++; j.stats.passesCertos++;
          alvo.x = clamp(destinoX, 2, 98); alvo.y = clamp(destinoY, 2, 62);
          estado.posse = ti; estado.portador = alvo;
          estado.ultimoPasse = { de: j.id, para: alvo.id };
          estado.decisaoEm = progresso(alvo) > 78 ? 0.5 + rng() * 0.7
            : 3.6 + rng() * 3.6 * (1.15 - tat.ritmo / 160);
          if (opcoes.cruzamento && progresso(alvo) > 78 && rng() < 0.45) {
            // Cabeceio após cruzamento/escanteio.
            finalizar(alvo, { xg: 0.05 + ef(alvo, "finalizacao") / 900 });
          }
        } else if (rng() < 0.30) {
          lateralPara(rng() < 0.5 ? ti : 1 - ti, clamp(destinoX, 3, 97), destinoY < 32 ? 1 : 63);
        } else if (rng() < 0.55) {
          // Bola solta: quem estiver mais perto fica com ela, sem virar interceptação.
          var todos = emCampo(0).concat(emCampo(1)).filter(function (p) { return p.posicao !== "GOL"; });
          var dono = todos.sort(function (a, b) {
            return dist(a.x, a.y, destinoX, destinoY) - dist(b.x, b.y, destinoX, destinoY);
          })[0];
          estado.posse = dono.time; estado.portador = dono;
          estado.bola.x = dono.x; estado.bola.y = dono.y;
          estado.ultimoPasse = null; estado.decisaoEm = 2.6 + rng() * 2.0;
        } else {
          var interceptador = marcador.jogador;
          stats[1 - ti].interceptacoes++; interceptador.stats.interceptacoes++;
          estado.posse = 1 - ti; estado.portador = interceptador;
          estado.bola.x = interceptador.x; estado.bola.y = interceptador.y;
          estado.ultimoPasse = null;
          estado.decisaoEm = 2.2 + rng() * 2.0;
        }
      });
    }

    function tentarDrible(j) {
      var ti = j.time;
      var marcador = adversarioMaisPerto(j);
      var defensor = marcador.jogador;
      j.stats.dribles++;
      var espaco = clamp(marcador.distancia / 10, 0, 1);
      // Controle e velocidade contra marcação e velocidade do defensor:
      // o ponta rápido ganha a corrida; finalizar depois é outra história.
      var vantagem = ef(j, "controle") * 0.5 + ef(j, "velocidade") * 0.42
        + ef(j, "decisao") * 0.14
        - ef(defensor, "marcacao") * 0.52 - ef(defensor, "velocidade") * 0.34
        + espaco * 9 - pressaoSobre(j) * 8 - 12;
      if (rng() < prob(vantagem, 10)) {
        j.stats.driblesCertos++; j.stats.corridasGanhas++;
        defensor.stats.corridasPerdidas++;
        var dir = dirAtaque(ti);
        j.x = clamp(j.x + dir * (5 + ef(j, "velocidade") / 14), 2, 98);
        j.y = clamp(j.y + (j.y < 32 ? -3 : 3), 3, 61);
        estado.bola.x = j.x; estado.bola.y = j.y;
        estado.decisaoEm = 2.0 + rng() * 1.8;
        if (progresso(j) > 66) {
          registrar("drible", j.nome + " passa por " + defensor.nome + " e ganha o fundo!",
            { jogador: j.nome, jogadorId: j.idExterno, time: ti });
        }
      } else if (rng() < 0.3 && !(progresso(j) > 84 && rng() < 0.65)) {
        faltaDe(defensor, j);
      } else {
        stats[1 - ti].desarmes++; defensor.stats.desarmes++;
        estado.posse = 1 - ti; estado.portador = defensor;
        estado.bola.x = defensor.x; estado.bola.y = defensor.y;
        estado.ultimoPasse = null;
        estado.decisaoEm = 2.4 + rng() * 2.0;
      }
    }

    function decidir(j) {
      var ti = j.time, tat = times[ti].tatica;
      var prog = progresso(j);
      var pressao = pressaoSobre(j);

      if (estado.cobrancaEscanteio) {
        estado.cobrancaEscanteio = false;
        registrar("cruzamento", j.nome + " cobra o escanteio na área.",
          { jogador: j.nome, jogadorId: j.idExterno, time: ti });
        tentarPasse(j, { cruzamento: true });
        return;
      }
      if (estado.cobrancaFalta) {
        estado.cobrancaFalta = false;
        if (rng() < 0.3) { finalizar(j, {}); }
        else tentarPasse(j, { cruzamento: true });
        return;
      }
      if (j.posicao === "GOL") { tentarPasse(j, {}); return; }

      // Pesos das opções conforme zona, tática e atributos de quem decide.
      var podeChutar = prog > 58;
      var pesoChute = podeChutar
        ? (prog - 58) * 0.003 * (0.55 + ef(j, "finalizacao") / 90)
          * (1 + tat.mentalidade * 0.16) * (1 - pressao * 0.35)
        : 0;
      var pesoDrible = (j.posicao === "PD" || j.posicao === "PE" || j.posicao === "MEI" || j.posicao === "ATA")
        ? 0.55 + ef(j, "controle") / 70 + (prog > 55 ? 0.45 : 0)
        : 0.18;
      var pesoEnfiada = prog > 42 ? 0.8 + tat.jogoDireto / 55 + ef(j, "passe") / 60 : 0.12;
      var pesoCruzamento = (prog > 68 && (j.y < 16 || j.y > 48)) ? 1.1 : 0;
      var pesoPasse = 5.2 * (1.18 - tat.jogoDireto / 260) * (0.8 + ef(j, "decisao") / 130);
      // Instrução individual do técnico.
      var ins = j.instrucao || {};
      if (ins.chuta === "sempre") pesoChute = Math.max(pesoChute, 0.22) * 1.8;
      else if (ins.chuta === "longe") pesoChute = Math.max(pesoChute, prog > 45 ? 0.16 : 0) * 1.5;
      else if (ins.chuta === "toca") { pesoChute *= 0.35; pesoPasse *= 1.25; }
      if (ins.ponta === "dentro") { pesoDrible *= 1.35; pesoCruzamento *= 0.45; }
      else if (ins.ponta === "linha") { pesoCruzamento *= 1.7; pesoDrible *= 0.8; }

      var total = pesoChute + pesoDrible + pesoEnfiada + pesoCruzamento + pesoPasse;
      var sorteio = rng() * total;
      if ((sorteio -= pesoChute) < 0) finalizar(j, {});
      else if ((sorteio -= pesoCruzamento) < 0) tentarPasse(j, { cruzamento: true });
      else if ((sorteio -= pesoEnfiada) < 0) tentarPasse(j, { enfiada: true });
      else if ((sorteio -= pesoDrible) < 0) tentarDrible(j);
      else tentarPasse(j, {});
    }

    /* ---------- movimentação ---------- */

    function moverJogadores(dt) {
      var bolaX = estado.bola.x;
      times.forEach(function (time, ti) {
        var tat = time.tatica;
        var comBola = estado.posse === ti;
        var dir = dirAtaque(ti);
        // Bloco do time acompanha a bola; linha defensiva e mentalidade empurram o bloco.
        var deslocBloco = clamp((bolaX - 50) * 0.34, -17, 17)
          + dir * (tat.mentalidade * 2.4 + (tat.linhaDefensiva - 50) * 0.09
            + (comBola ? 3.5 : -2.5));
        emCampo(ti).forEach(function (j) {
          if (j === estado.portador) return;
          var a = ANCORA[j.posicao];
          var alvoX = (dir > 0 ? a[0] + j.deslocX : 100 - a[0] - j.deslocX) + deslocBloco;
          var insJ = j.instrucao || {};
          if (insJ.apoio === "apoia") alvoX += dir * 7;
          else if (insJ.apoio === "fica") alvoX -= dir * 6;
          if (insJ.area === "area") alvoX += dir * 6;
          else if (insJ.area === "sai") alvoX -= dir * 7;
          if (insJ.recompor === "sim" && !comBola) alvoX -= dir * 8;
          var larguraFator = 0.72 + tat.largura / 130;
          var alvoY = 32 + (a[1] + j.deslocY - 32) * larguraFator;
          // Pressão: os dois mais próximos da bola adversária caçam o portador.
          if (!comBola && estado.portador && j.posicao !== "GOL") {
            var dBola = dist(j.x, j.y, estado.bola.x, estado.bola.y);
            var vontade = tat.pressao / 100;
            if (dBola < 15 + vontade * 14) {
              alvoX = estado.bola.x - dir * -1.2;
              alvoY = estado.bola.y;
            }
          }
          if (j.posicao === "GOL") {
            alvoX = dir > 0 ? 4.5 : 95.5;
            alvoY = 32 + clamp((estado.bola.y - 32) * 0.22, -4, 4);
          }
          var d = dist(j.x, j.y, alvoX, alvoY);
          if (d > 0.4) {
            var vel = (2.1 + ef(j, "velocidade") / 26) * dt; // unidades/s
            var passo = Math.min(d, vel);
            j.x += (alvoX - j.x) / d * passo;
            j.y += (alvoY - j.y) / d * passo;
            j.stats.distancia += passo * 0.78; // ~metros
          }
          j.x = clamp(j.x, 1, 99); j.y = clamp(j.y, 2, 62);
        });
      });

      // Portador conduz: avança conforme velocidade, espaço e pressão.
      var p = estado.portador;
      if (p && estado.bolaRolando) {
        var dirP = dirAtaque(p.time);
        var pressao = pressaoSobre(p);
        var velConducao = (1.6 + ef(p, "velocidade") / 24) * (1 - pressao * 0.45) * dt;
        p.x = clamp(p.x + dirP * velConducao * (progresso(p) > 88 ? 0.25 : 1), 2, 98);
        p.y = clamp(p.y + Math.sin(estado.relogio / 7 + p.numero) * 0.35 * dt * 3, 3, 61);
        p.stats.distancia += velConducao * 0.78;
        estado.bola.x = p.x + dirP * 0.8;
        estado.bola.y = p.y;
      }
    }

    function desgastar(dt) {
      times.forEach(function (time) {
        var tat = time.tatica;
        emCampo(time === times[0] ? 0 : 1).forEach(function (j) {
          var carga = (0.55 + tat.ritmo / 130 + tat.pressao / 240)
            * (j.posicao === "GOL" ? 0.25 : 1);
          j.fadiga = clamp(j.fadiga + dt * carga / (150 + j.atributos.resistencia * 3.4), 0, 1);
          j.minutos += dt / 60;
        });
      });
    }

    /* ---------- substituições e lesões ---------- */

    function fazerSubstituicao(time, ti, sai, entra, manual) {
      sai.emCampo = false; if (sai.saiu === null) sai.saiu = estado.relogio;
      entra.emCampo = true; entra.entrou = estado.relogio;
      entra.x = sai.x; entra.y = sai.y;
      entra.deslocY = sai.deslocY; entra.deslocX = sai.deslocX;
      entra.posicao = sai.posicao; // entra na vaga de quem saiu
      if (estado.portador === sai) estado.portador = entra;
      time.substituicoes++;
      registrar("substituicao", "Substituição no " + time.nome + ": sai " + sai.nome +
        ", entra " + entra.nome + ".",
        { jogador: entra.nome, jogadorId: entra.idExterno, entraId: entra.idExterno,
          sai: sai.nome, saiId: sai.idExterno, time: ti, manual: !!manual });
      bolaParada(14, false);
    }

    function talvezSubstituir() {
      var minuto = (estado.tempo === 1 ? 0 : 45) + estado.relogio / 60;
      times.forEach(function (time, ti) {
        if (time.substituicoes >= 5) return;
        var bancoLivre = time.jogadores.filter(function (j) {
          return !j.emCampo && !j.expulso && !j.lesionado && j.entrou === null;
        });
        // Lesionado em time da IA: reposição imediata, em qualquer minuto.
        var lesionado = time.jogadores.filter(function (j) {
          return j.lesionado && j.entrou !== null && !j.substituido;
        })[0];
        if (lesionado && time.subAutomatica && bancoLivre.length) {
          var reposicao = bancoLivre.filter(function (j) { return j.posicao === lesionado.posicao; })[0]
            || bancoLivre.filter(function (j) { return j.posicao !== "GOL"; })[0];
          if (reposicao) {
            lesionado.substituido = true;
            fazerSubstituicao(time, ti, lesionado, reposicao, false);
            return;
          }
        }
        if (!time.subAutomatica) return; // técnico humano decide as trocas
        if (minuto < 52) return;
        var banco = time.jogadores.filter(function (j) { return !j.emCampo && !j.expulso && j.entrou === null; });
        if (!banco.length) return;
        var cansados = emCampo(ti).filter(function (j) {
          return j.posicao !== "GOL" && (j.fadiga > 0.52 || (minuto > 74 && j.fadiga > 0.4));
        }).sort(function (a, b) { return b.fadiga - a.fadiga; });
        var perdendo = times[ti].gols < times[1 - ti].gols;
        var querMexer = cansados.length && rng() < (perdendo ? 0.05 : 0.032);
        if (!querMexer) return;
        var sai = cansados[0];
        var entra = banco.filter(function (j) { return j.posicao === sai.posicao; })[0]
          || banco.filter(function (j) { return j.posicao !== "GOL"; })[0];
        if (!entra) return;
        fazerSubstituicao(time, ti, sai, entra, false);
      });
    }

    /* ---------- comandos do técnico ---------- */

    function jogadorPorIdExterno(ti, idExterno) {
      return times[ti].jogadores.filter(function (j) {
        return String(j.idExterno) === String(idExterno);
      })[0] || null;
    }

    function aplicarComando(cmd) {
      var ti = cmd.time === 1 ? 1 : 0, time = times[ti];
      try {
        if (cmd.tipo === "substituicao") {
          var sai = jogadorPorIdExterno(ti, cmd.saiId);
          var entra = jogadorPorIdExterno(ti, cmd.entraId);
          if (!sai || !entra || time.substituicoes >= 5) throw new Error("troca inválida");
          if (!sai.emCampo && !sai.lesionado) throw new Error("quem sai não está em campo");
          if (entra.emCampo || entra.expulso || entra.lesionado || entra.entrou !== null) {
            throw new Error("quem entra não está disponível");
          }
          sai.substituido = true;
          fazerSubstituicao(time, ti, sai, entra, true);
        } else if (cmd.tipo === "tatica") {
          var nova = normalizarTatica(Object.assign({}, time.tatica, cmd.tatica || {}),
            time.nome, []);
          time.tatica = nova;
          registrar("tatica", "O técnico do " + time.nome + " muda a postura do time" +
            (cmd.rotulo ? ": " + cmd.rotulo : "") + ".", { time: ti, manual: true });
        } else if (cmd.tipo === "formacao") {
          if (cmd.formacao) time.tatica.formacao = cmd.formacao;
          var posicoes = cmd.posicoes || {};
          Object.keys(posicoes).forEach(function (idExt) {
            var j = jogadorPorIdExterno(ti, idExt);
            if (j && ANCORA[posicoes[idExt]]) j.posicao = posicoes[idExt];
          });
          registrar("tatica", "O técnico do " + time.nome + " muda o desenho" +
            (cmd.formacao ? " para " + cmd.formacao : "") + ".", { time: ti, manual: true });
        } else if (cmd.tipo === "instrucao") {
          var alvo = jogadorPorIdExterno(ti, cmd.jogadorId);
          if (!alvo) throw new Error("jogador da instrução não encontrado");
          alvo.instrucao = Object.assign({}, alvo.instrucao || {}, cmd.instrucao || {});
          registrar("tatica", "O técnico do " + time.nome + " chama " + alvo.nome +
            " na beira do campo" + (cmd.rotulo ? ": " + cmd.rotulo : "") + ".",
            { time: ti, jogador: alvo.nome, jogadorId: alvo.idExterno, manual: true });
        } else {
          throw new Error("comando desconhecido: " + cmd.tipo);
        }
        comandosAplicados.push(cmd);
      } catch (e) {
        comandosRejeitados.push({ comando: cmd, motivo: String(e && e.message || e) });
      }
    }

    function aplicarComandosDoMinuto() {
      var minutoAtual = (estado.tempo === 1 ? 0 : 45) + Math.floor(estado.relogio / 60) + 1;
      while (comandosPendentes.length) {
        var cmd = comandosPendentes[0];
        var cmdMinuto = cmd.minuto != null ? cmd.minuto : 1;
        if (cmd.tempo < estado.tempo ||
            (cmd.tempo === estado.tempo && cmdMinuto <= minutoAtual)) {
          comandosPendentes.shift();
          aplicarComando(cmd);
        } else break;
      }
    }

    /* ---------- relógio e acréscimos ---------- */

    function acrescimoCalculado(tempoIdx) {
      var evs = eventos.filter(function (e) { return e.tempo === tempoIdx + 1; });
      var seg = 30
        + evs.filter(function (e) { return e.tipo === "gol"; }).length * 18
        + evs.filter(function (e) { return e.tipo === "substituicao"; }).length * 12
        + evs.filter(function (e) { return e.tipo === "amarelo" || e.tipo === "vermelho"; }).length * 10
        + evs.filter(function (e) { return e.tipo === "var" || e.tipo === "penalti"; }).length * 30;
      return clamp(Math.round(seg / 60), 1, 6);
    }

    function gravarFrame(rotulo) {
      frames.push({
        tempo: estado.tempo,
        relogio: rotulo || relogioTexto(),
        minuto: (estado.tempo === 1 ? 0 : 45) + Math.floor(estado.relogio / 60),
        placar: [times[0].gols, times[1].gols],
        posse: estado.posse,
        bolaRolando: estado.bolaRolando,
        replay: estado.relogio <= estado.replayAte,
        bola: { x: +estado.bola.x.toFixed(1), y: +estado.bola.y.toFixed(1),
          portador: estado.portador ? estado.portador.nome : null },
        jogadores: [0, 1].map(function (ti) {
          return emCampo(ti).map(function (j) {
            return { nome: j.nome, numero: j.numero, posicao: j.posicao,
              idExterno: j.idExterno,
              x: +j.x.toFixed(1), y: +j.y.toFixed(1),
              comBola: estado.portador === j };
          });
        })
      });
    }

    function rodarTempo(tempoIdx) {
      estado.tempo = tempoIdx + 1;
      estado.relogio = 0;
      estado.replayAte = -1;
      posicionarParaSaida(tempoIdx === 0 ? 0 : 1);
      estado.bolaRolando = true;
      registrar(tempoIdx === 0 ? "apito_inicial" : "segundo_tempo",
        tempoIdx === 0 ? "Apita o árbitro! Começa " + times[0].nome + " x " + times[1].nome + "."
          : "Começa o segundo tempo.", {});
      bolaParada(3, false);

      var dt = 0.5;
      var limite = 45 * 60;
      var proximoFrame = 0;
      while (true) {
        var acrescimo = acrescimoCalculado(tempoIdx);
        estado.acrescimos[tempoIdx] = acrescimo;
        if (estado.relogio >= limite + acrescimo * 60) break;

        estado.relogio += dt;
        aplicarComandosDoMinuto();
        stats[estado.posse].posseSegundos += dt;

        if (estado.bolaParada > 0) {
          estado.bolaParada -= dt;
          if (estado.bolaParada <= 0) estado.bolaRolando = true;
        } else {
          estado.bolaRolando = true;
        }

        moverJogadores(dt);
        desgastar(dt);

        if (estado.voo) {
          var v = estado.voo;
          v.t += dt;
          var f = clamp(v.t / v.dur, 0, 1);
          estado.bola.x = v.deX + (v.paraX - v.deX) * f;
          estado.bola.y = v.deY + (v.paraY - v.deY) * f;
          if (f >= 1) {
            var aoChegar = v.aoChegar;
            estado.voo = null;
            aoChegar();
          }
        } else if (estado.bolaRolando && estado.portador) {
          estado.decisaoEm -= dt;
          // Desarme por pressão contínua.
          var marcador = adversarioMaisPerto(estado.portador);
          if (marcador.distancia < 2.2 && rng() < dt * 0.025
              * prob(ef(marcador.jogador, "marcacao") - ef(estado.portador, "controle"), 10)) {
            var defensor = marcador.jogador;
            if (rng() < 0.2 && !(progresso(estado.portador) > 84 && rng() < 0.65)) {
              faltaDe(defensor, estado.portador);
            } else {
              stats[defensor.time].desarmes++; defensor.stats.desarmes++;
              estado.posse = defensor.time; estado.portador = defensor;
              estado.ultimoPasse = null; estado.decisaoEm = 1.8;
            }
          } else if (estado.decisaoEm <= 0) {
            decidir(estado.portador);
          }
        }

        talvezSubstituir();

        if (estado.relogio >= proximoFrame) {
          gravarFrame();
          proximoFrame += 1;
        }
      }
      registrar(tempoIdx === 0 ? "intervalo" : "apito_final",
        tempoIdx === 0
          ? "Fim do primeiro tempo: " + times[0].nome + " " + times[0].gols + " x " +
            times[1].gols + " " + times[1].nome + "."
          : "Fim de jogo! " + times[0].nome + " " + times[0].gols + " x " +
            times[1].gols + " " + times[1].nome + ".", {});
    }

    rodarTempo(0);
    // Intervalo: frames de replay/resumo para a apresentação, sem bola rolando.
    for (var i = 0; i < 30; i++) {
      estado.replayAte = estado.relogio + 1;
      gravarFrame("INT");
    }
    rodarTempo(1);

    /* ---------- estatísticas e notas ---------- */

    var posseTotal = stats[0].posseSegundos + stats[1].posseSegundos;
    var estatisticas = times.map(function (time, ti) {
      var s = stats[ti];
      return {
        time: time.nome, gols: time.gols,
        posse: Math.round(1000 * s.posseSegundos / Math.max(posseTotal, 1)) / 10,
        passes: s.passes, passesCertos: s.passesCertos,
        precisaoPasse: s.passes ? Math.round(1000 * s.passesCertos / s.passes) / 10 : 0,
        chutes: s.chutes, chutesNoGol: s.chutesNoGol, xg: +s.xg.toFixed(2),
        defesas: s.defesas, faltas: s.faltas, amarelos: s.amarelos,
        vermelhos: s.vermelhos, escanteios: s.escanteios,
        impedimentos: s.impedimentos, desarmes: s.desarmes,
        interceptacoes: s.interceptacoes, substituicoes: time.substituicoes
      };
    });

    function nota(j) {
      var s = j.stats;
      var n = 6.0
        + s.gols * 1.15 + s.assistencias * 0.75
        + s.chutesNoGol * 0.12 + (s.xg - s.gols) * -0.18
        + Math.min(s.desarmes, 8) * 0.09 + Math.min(s.interceptacoes, 6) * 0.09
        + s.driblesCertos * 0.07 + s.corridasGanhas * 0.05
        + (s.passes ? (s.passesCertos / s.passes - 0.78) * 1.1 : 0)
        - s.faltas * 0.09 - j.amarelos * 0.35 - (j.expulso ? 1.6 : 0);
      if (j.posicao === "GOL") {
        n = 6.0 + s.defesas * 0.24 - s.golsSofridos * 0.55
          + (s.golsSofridos === 0 && j.minutos > 60 ? 0.7 : 0);
      }
      if ((j.posicao === "ZAG" || j.posicao === "LD" || j.posicao === "LE" || j.posicao === "VOL")
          && stats[1 - j.time].gols === 0 && j.minutos > 60) n += 0.45;
      if (j.minutos < 12) n = 6.0 + (n - 6.0) * 0.35; // pouco tempo: nota perto da base
      return Math.round(clamp(n, 3.0, 10.0) * 10) / 10;
    }

    var notas = times.map(function (time) {
      return time.jogadores
        .filter(function (j) { return j.minutos > 0 || j.entrou !== null; })
        .map(function (j) {
          return { nome: j.nome, numero: j.numero, posicao: j.posicao,
            idExterno: j.idExterno,
            minutos: Math.round(j.minutos), nota: nota(j),
            gols: j.stats.gols, assistencias: j.stats.assistencias,
            chutes: j.stats.chutes, passes: j.stats.passes,
            passesCertos: j.stats.passesCertos, desarmes: j.stats.desarmes,
            dribles: j.stats.dribles, driblesCertos: j.stats.driblesCertos,
            corridasGanhas: j.stats.corridasGanhas, xg: +j.stats.xg.toFixed(2),
            defesas: j.stats.defesas, distanciaKm: +(j.stats.distancia / 1000).toFixed(1) };
        })
        .sort(function (a, b) { return b.nota - a.nota; });
    });

    var checksumBase = times[0].gols + "-" + times[1].gols + "|" + eventos.length + "|"
      + passes.length + "|" + frames.length + "|"
      + eventos.map(function (e) { return e.tipo + e.minuto; }).join(",");
    var checksum = hashSemente(checksumBase).toString(16);

    return {
      semente: config.semente,
      placar: [times[0].gols, times[1].gols],
      times: [times[0].nome, times[1].nome],
      acrescimos: estado.acrescimos.slice(),
      duracaoSegundos: frames.length,
      eventos: eventos,
      passes: passes,
      frames: frames,
      estatisticas: estatisticas,
      notas: notas,
      padroesAssumidos: padroes,
      comandosAplicados: comandosAplicados,
      comandosRejeitados: comandosRejeitados,
      checksum: checksum
    };
  }

  var api = { simularPartida: simularPartida, criarRng: criarRng,
    ATRIBUTOS: ATRIBUTOS, PADRAO_POSICAO: PADRAO_POSICAO };
  global.MB = global.MB || {};
  global.MB.Simulacao = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
