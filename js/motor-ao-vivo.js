/*
 * Manager Brasil — Motor de simulação na partida ao vivo
 * (js/motor-ao-vivo.js)
 *
 * Liga o motor novo (js/motor-simulacao.js, MB.Simulacao) na partida ao
 * vivo: o motor decide o que acontece (escalações/atributos reais do
 * save, tática e comandos do técnico, semente registrada) e a tela que
 * já existe — campo 3D, vídeos de técnico/reação, narração, placar —
 * mostra os eventos do registro, no mesmo formato de sempre.
 *
 * Como funciona, sem quebrar o fluxo atual:
 * - Este arquivo carrega logo depois de js/motor.js e envolve
 *   MB.novaPartida/MB.simularMinuto ANTES dos outros wrappers
 *   (gestão, obediência, preparo, sala...), que continuam envolvendo
 *   este adaptador e pós-processando cada minuto normalmente.
 * - A partida é montada pelo código antigo (escalação, público, tática)
 *   e então pré-simulada inteira pelo motor novo. Cada
 *   MB.simularMinuto avança um minuto do registro e traduz os eventos
 *   para o formato que partida.js/videos.js/lance2d.js já entendem.
 * - Comando do técnico (substituição, postura, formação, instrução)
 *   vira comando do motor com minuto marcado e a partida é
 *   re-simulada com a mesma semente: como o motor não consome RNG ao
 *   aplicar comando, tudo o que já foi mostrado permanece idêntico e
 *   só o futuro muda. Se o prefixo divergir por algum motivo, a
 *   re-simulação é descartada e o jogo segue no registro anterior.
 * - Fallback: sala online, partida sem texto (simulação de fundo),
 *   motor ausente, escalação incompleta ou qualquer erro na montagem
 *   => fluxo antigo, sem tocar no save. Desligar manualmente:
 *   localStorage "mb-motor-ao-vivo" = "nao".
 *
 * Limitações conhecidas nesta etapa:
 * - Lance decisivo interativo não dispara no motor novo (ele nascia
 *   dentro do motor antigo); comandos de técnico continuam valendo.
 * - O campo 3D anima cada evento como hoje; os frames segundo a
 *   segundo ficam em P.motor.frames para a próxima etapa consumir.
 */
(function () {
  "use strict";
  var MB = globalThis.MB = globalThis.MB || {};
  if (!MB.novaPartida || !MB.simularMinuto || MB.motorAoVivo) return;

  var novaPartidaOriginal = MB.novaPartida;
  var simularMinutoOriginal = MB.simularMinuto;

  function ligado() {
    try { return localStorage.getItem("mb-motor-ao-vivo") !== "nao"; }
    catch (e) { return true; }
  }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function nomeDe(S, id) {
    var j = S.jogadores[id];
    return j ? (MB.apelido ? MB.apelido(j.n) : j.n) : "Jogador";
  }

  /* ---------- conversão save -> motor ---------- */

  // Atributos do save são 1..20 (MB.attr); o motor usa 0..100.
  function esc100(v) { return clamp(Math.round((v - 1) / 19 * 100), 5, 100); }
  function mediaAttr(S, jog, nomes) {
    var soma = 0, n = 0;
    nomes.forEach(function (nome) {
      var v = MB.attr ? MB.attr(jog, nome) : null;
      if (typeof v === "number" && isFinite(v)) { soma += v; n++; }
    });
    return n ? esc100(soma / n) : null;
  }

  function jogadorMotor(S, id, posicao) {
    var j = S.jogadores[id];
    if (!j) return null;
    var cond = typeof j.cond === "number" ? j.cond : 95;
    var moral = typeof j.moral === "number" ? j.moral : 65;
    // Condição física e moral do save pesam um pouco no atributo efetivo.
    var fator = clamp(0.92 + cond / 100 * 0.06 + (moral - 65) / 100 * 0.04, 0.88, 1.02);
    function A(nomes) {
      var v = mediaAttr(S, j, nomes);
      return v == null ? undefined : clamp(Math.round(v * fator), 5, 100);
    }
    var atributos = {
      velocidade: A(["veloc"]),
      passe: A(["passe", "visao"]),
      controle: A(["tecnica", "drible"]),
      finalizacao: A(["final", "longe"]),
      marcacao: A(["marc", "desarme"]),
      resistencia: A(["folego"]),
      decisao: A(["decis", "antec"])
    };
    if (posicao === "GOL") {
      atributos.reflexos = A(["reflexos", "umx1"]);
      atributos.posicionamento = A(["posic", "maos"]);
    }
    Object.keys(atributos).forEach(function (k) {
      if (atributos[k] === undefined) delete atributos[k]; // motor usa padrão e informa
    });
    return {
      nome: nomeDe(S, id), posicao: posicao,
      numero: j.num || undefined, idExterno: id, atributos: atributos
    };
  }

  function taticaMotor(t) {
    var ins = t.ins || {};
    var mentalidade = t.estilo === "of" ? 1 : t.estilo === "def" ? -1 : 0;
    if (ins.contra === "sim") mentalidade += 0.3;
    return {
      formacao: t.form || "4-3-3",
      mentalidade: clamp(mentalidade, -2, 2),
      pressao: clamp(({ baixa: 30, media: 55, alta: 82 })[ins.pressao] != null
        ? ({ baixa: 30, media: 55, alta: 82 })[ins.pressao] : 55, 0, 100) +
        (ins.transicao === "contrapressao" ? 10 : ins.transicao === "recompor" ? -8 : 0),
      ritmo: ({ lento: 35, normal: 55, rapido: 78 })[ins.ritmo] || 55,
      largura: ({ fechado: 32, normal: 55, aberto: 80 })[ins.largura] || 55,
      linhaDefensiva: ({ baixa: 32, media: 52, alta: 76 })[ins.linha] || 52,
      jogoDireto: clamp((({ curto: 28, misto: 50, direto: 78 })[ins.passe] || 50) +
        (ins.contra === "sim" ? 12 : 0), 0, 100)
    };
  }

  // Escalação e tática iniciais ficam congeladas: re-simular após um
  // comando usa a mesma base + comandos com minuto, nunca o estado
  // atual do campo (que já tem substituições feitas).
  function configBase(P) {
    function timeCfg(t) {
      var titulares = t.campo.slice().sort(function (a, b) { return a.slot - b.slot; })
        .map(function (c) {
          var jm = jogadorMotor(P.S, c.id, c.pos);
          if (jm && c.ord) jm.instrucao = c.ord;
          return jm;
        });
      var banco = (t.reservas || []).map(function (id) {
        var j = P.S.jogadores[id];
        return j ? jogadorMotor(P.S, id, j.p || "MC") : null;
      }).filter(Boolean);
      return {
        nome: (P.S.clubes[t.id] && (P.S.clubes[t.id].nome || P.S.clubes[t.id].curto)) || t.nome,
        tatica: taticaMotor(t),
        titulares: titulares,
        banco: banco,
        // Técnico humano substitui na mão; IA substitui sozinha.
        subAutomatica: !t.humano || !!P.auto
      };
    }
    return { mandante: timeCfg(P.t[0]), visitante: timeCfg(P.t[1]) };
  }

  function simular(P) {
    if (!P.motor.base) P.motor.base = configBase(P);
    var resultado = MB.Simulacao.simularPartida({
      semente: P.motor.semente,
      mandante: P.motor.base.mandante,
      visitante: P.motor.base.visitante,
      comandos: P.motor.comandos.slice()
    });

    P.motor.resultado = resultado;
    P.motor.frames = resultado.frames;
    P.motor.estatisticas = resultado.estatisticas;
    P.motor.notas = resultado.notas;
    P.motor.checksum = resultado.checksum;
    P.motor.padroesAssumidos = resultado.padroesAssumidos;
    P.acr = resultado.acrescimos.slice();
    return resultado;
  }

  /* ---------- tradução de eventos ---------- */

  function empurrar(P, ev) {
    ev.min = ev.min != null ? ev.min : P.min;
    ev.per = ev.per || P.periodo;
    ev.placar = P.placar.slice();
    ev.seq = P.ev.length;
    P.ev.push(ev);
    return ev;
  }

  function campoDe(P, lado, id) {
    if (id == null) return null;
    return P.t[lado].campo.filter(function (c) { return String(c.id) === String(id); })[0] || null;
  }

  function traduzir(P, e) {
    var t = e.time;
    var base = { min: e.minuto, per: e.tempo, txt: e.texto, motor: true };
    function ev(tipo, imp, extra) {
      var o = Object.assign({}, base, { tipo: tipo, t: t, imp: imp }, extra || {});
      return empurrar(P, o);
    }
    switch (e.tipo) {
      case "gol": {
        P.placar[t]++; P.t[t].gols = (P.t[t].gols || 0) + 1;
        P.gols.push({ min: e.minuto, per: e.tempo, t: t, j: e.jogadorId,
          a: e.assistenteId != null ? e.assistenteId : null, pen: !!e.penalti });
        var autor = campoDe(P, t, e.jogadorId);
        if (autor) { autor.nota += 0.95; autor.chu = (autor.chu || 0) + 1; }
        var ass = campoDe(P, t, e.assistenteId);
        if (ass) ass.nota += 0.55;
        P.st.chutes[t]++; P.st.alvo[t]++;
        return ev("gol", 3, {
          jog: e.jogadorId, ass: e.assistenteId != null ? e.assistenteId : null,
          pen: !!e.penalti, origem: e.penalti ? "penalti" : "jogada",
          narr: [
            { s: "gol", t: "Gol do " + P.t[t].nome + "! " + (e.jogador || "") + " balança a rede!" },
            { s: "normal", t: P.t[0].nome + " " + P.placar[0] + ", " +
              P.t[1].nome + " " + P.placar[1] + "." }
          ]
        });
      }
      case "defesa": {
        var atk = 1 - t;
        P.st.chutes[atk]++; P.st.alvo[atk]++;
        var gk = campoDe(P, t, e.jogadorId);
        if (gk) gk.nota += 0.18;
        var chutador = campoDe(P, atk, e.chutadorId);
        if (chutador) chutador.chu = (chutador.chu || 0) + 1;
        var grande = e.penalti || (e.xg || 0) >= 0.25;
        return ev("defesa", grande ? 2 : 1, {
          t: atk, jog: e.chutadorId, goleiro: e.jogadorId, longe: !!e.longe,
          origem: e.penalti ? "penalti" : "jogada",
          narr: grande ? [{ s: "rapido", t: e.texto }] : null
        });
      }
      case "trave": case "chute_fora": case "bloqueio": {
        P.st.chutes[t]++;
        var c2 = campoDe(P, t, e.jogadorId);
        if (c2) c2.chu = (c2.chu || 0) + 1;
        var tipo = e.tipo === "chute_fora" ? "fora" : e.tipo;
        var imp = e.tipo === "trave" || e.penalti ? 2 : 1;
        return ev(tipo, imp, {
          jog: e.jogadorId, longe: !!e.longe,
          origem: e.penalti ? "penalti" : "jogada",
          narr: imp >= 2 ? [{ s: "rapido", t: e.texto }] : null
        });
      }
      case "penalti":
        return ev("falta", 2, {
          jog: e.vitimaId, origem: "penalti",
          narr: [{ s: "rapido", t: e.texto }]
        });
      case "amarelo": {
        P.st.am[t]++;
        var ca = campoDe(P, t, e.jogadorId);
        if (ca) { ca.cartao = 1; ca.nota -= 0.3; }
        return ev("amarelo", 1, { jog: e.jogadorId });
      }
      case "vermelho": {
        P.st.vm[t]++;
        var cv = campoDe(P, t, e.jogadorId);
        if (cv) {
          cv.tinhaAmarelo = cv.cartao === 1;
          cv.cartao = 2; cv.saiu = true; cv.expulso = true; cv.saiuMin = e.minuto;
          cv.nota -= 1.5;
        }
        if (MB.recalcular) MB.recalcular(P);
        return ev("vermelho", 2, {
          jog: e.jogadorId,
          narr: [{ s: "rapido", t: e.texto }]
        });
      }
      case "lesao": {
        var cl = campoDe(P, t, e.jogadorId);
        if (cl) { cl.lesionado = true; cl.precisaSair = true; }
        var jogLesao = P.S.jogadores[e.jogadorId];
        if (jogLesao && !jogLesao.lesao) jogLesao.lesao = 7; // dias; disciplina trata o resto
        return ev("lesao", 1, { jog: e.jogadorId });
      }
      case "substituicao": {
        var time = P.t[t];
        var sai = campoDe(P, t, e.saiId);
        var notaSai = sai ? sai.nota : 6;
        if (sai) { sai.saiu = true; sai.saiuMin = e.minuto; sai.precisaSair = false; }
        time.reservas = (time.reservas || []).filter(function (id) {
          return String(id) !== String(e.entraId);
        });
        if (!campoDe(P, t, e.entraId)) {
          time.campo.push({
            id: e.entraId, slot: sai ? sai.slot : time.campo.length,
            pos: sai ? sai.pos : "MC", nota: 6, cartao: 0, saiu: false,
            entrou: e.minuto, dia: 0,
            ord: time.humano ? {} : (MB.ordensNaturais && P.S.jogadores[e.entraId]
              ? MB.ordensNaturais(P.S.jogadores[e.entraId], sai ? sai.pos : "MC") : {})
          });
        }
        time.subs = (time.subs || 0) + 1;
        if (MB.recalcular) MB.recalcular(P);
        return ev("sub", 1, { jog: e.entraId, saiJ: e.saiId, notaSai: notaSai });
      }
      case "escanteio":
        P.st.esc[t]++;
        return ev("escanteio", 0, {});
      case "impedimento":
        P.st.imp[t]++;
        return ev("impedimento", 0, { jog: e.jogadorId });
      case "falta":
        P.st.faltas[t]++;
        return ev("falta", 0, { jog: e.jogadorId });
      case "var":
        return ev("var", 2, {
          varTit: /validado/i.test(e.texto) ? "VAR: gol validado" : "VAR revisando o gol",
          narr: [{ s: "tensao", t: e.texto }]
        });
      case "gol_anulado":
        return ev("var", 2, {
          jog: e.jogadorId, varTit: "VAR: gol anulado",
          narr: [{ s: "tensao", t: e.texto }]
        });
      case "tatica":
        return ev("tatica", 0, { jog: e.jogadorId });
      case "drible": case "cruzamento": case "rebote":
        // Lance a lance leve: aparece no feed, sem interromper a transmissão.
        return ev("passe", 0, { jog: e.jogadorId });
      default:
        return null; // apitos tratados no avanço do relógio
    }
  }

  /* ---------- comandos do técnico ---------- */

  function rotuloIns(ins) {
    if (!MB.INSTRUCOES) return "";
    return Object.keys(ins).map(function (k) {
      return MB.INSTRUCOES[k] && MB.INSTRUCOES[k].op[ins[k]]
        ? MB.INSTRUCOES[k].op[ins[k]].toLowerCase() : "";
    }).filter(Boolean).join(", ");
  }

  // Converte os cmds enfileirados pela tela (t.cmds) em comandos do motor
  // e aplica o lado cosmético (postura/formação/ordens no objeto P).
  function coletarComandos(P, tempo, minuto) {
    var novos = [];
    P.t.forEach(function (time, lado) {
      var lote = (time.cmds || []).splice(0);
      var paradas = 0;
      lote.forEach(function (cmd) {
        if (cmd.tipo === "sub") {
          novos.push({ tempo: tempo, minuto: minuto, time: lado,
            tipo: "substituicao", saiId: cmd.sai, entraId: cmd.entra });
          if (!cmd.intervalo) paradas++;
        } else if (cmd.tipo === "ins") {
          Object.assign(time.ins, cmd.ins);
          novos.push({ tempo: tempo, minuto: minuto, time: lado, tipo: "tatica",
            tatica: taticaMotor(time), rotulo: rotuloIns(cmd.ins) });
        } else if (cmd.tipo === "estilo") {
          time.estilo = cmd.estilo;
          novos.push({ tempo: tempo, minuto: minuto, time: lado, tipo: "tatica",
            tatica: taticaMotor(time),
            rotulo: "time mais " + ({ of: "ofensivo", def: "defensivo", eq: "equilibrado" })[cmd.estilo] });
        } else if (cmd.tipo === "form") {
          if (MB.mudarFormacao) MB.mudarFormacao(P, time, cmd.form, cmd.mapa);
          else time.form = cmd.form;
          var posicoes = {};
          time.campo.forEach(function (c) { if (!c.saiu) posicoes[c.id] = c.pos; });
          novos.push({ tempo: tempo, minuto: minuto, time: lado, tipo: "formacao",
            formacao: cmd.form, posicoes: posicoes });
        } else if (cmd.tipo === "troca") {
          if (MB.trocarPosicoes) MB.trocarPosicoes(P, time, cmd.a, cmd.b);
          var pos2 = {};
          time.campo.forEach(function (c) { if (!c.saiu) pos2[c.id] = c.pos; });
          novos.push({ tempo: tempo, minuto: minuto, time: lado, tipo: "formacao",
            formacao: time.form, posicoes: pos2 });
        } else if (cmd.tipo === "ordem") {
          var alvo = campoDe(P, lado, cmd.id);
          if (alvo) alvo.ord = Object.assign({}, cmd.ord);
          novos.push({ tempo: tempo, minuto: minuto, time: lado, tipo: "instrucao",
            jogadorId: cmd.id, instrucao: cmd.ord });
        }
        // "aquece" não muda o jogo: aquecimento é só apresentação.
      });
      if (paradas) time.paradas = (time.paradas || 0) + 1;
    });
    if (novos.length && MB.recalcular) MB.recalcular(P);
    return novos;
  }

  function prefixoIgual(antes, depois, tempo, minuto) {
    function chave(e) { return e.tempo + "|" + e.minuto + "|" + e.tipo + "|" + e.texto; }
    var a = antes.eventos.filter(function (e) {
      return e.tempo < tempo || (e.tempo === tempo && e.minuto < minuto);
    }).map(chave);
    var b = depois.eventos.filter(function (e) {
      return e.tempo < tempo || (e.tempo === tempo && e.minuto < minuto);
    }).map(chave);
    return a.length === b.length && a.every(function (x, i) { return x === b[i]; });
  }

  function aplicarComandosEResimular(P, tempo, minuto) {
    var novos = coletarComandos(P, tempo, minuto);
    if (!novos.length) return;
    var antes = P.motor.resultado;
    P.motor.comandos = P.motor.comandos.concat(novos);
    try {
      var depois = simular(P);
      if (!prefixoIgual(antes, depois, tempo, minuto)) {
        // Não reescreve o passado: volta ao registro anterior.
        P.motor.comandos = P.motor.comandos.slice(0, -novos.length);
        P.motor.resultado = antes;
        P.motor.frames = antes.frames;
        P.motor.estatisticas = antes.estatisticas;
        P.motor.notas = antes.notas;
        P.motor.checksum = antes.checksum;
        P.acr = antes.acrescimos.slice();
        if (typeof console !== "undefined") {
          console.warn("[Manager Brasil] comando descartado: re-simulação mudaria o passado");
        }
      }
    } catch (e) {
      P.motor.comandos = P.motor.comandos.slice(0, -novos.length);
      P.motor.resultado = antes;
      if (typeof console !== "undefined") console.warn("[Manager Brasil] comando falhou", e);
    }
  }

  /* ---------- avanço minuto a minuto ---------- */

  function posseDoMinuto(P, tempo, minuto) {
    // Frames são 1/s; soma a posse dos segundos deste minuto.
    var frames = P.motor.frames || [];
    var alvoFrame = minuto - 1; // frame.minuto é 0-based dentro do relógio
    var cont = [0, 0], total = 0;
    for (var i = 0; i < frames.length; i++) {
      var f = frames[i];
      if (f.tempo === tempo && f.minuto === alvoFrame) {
        cont[f.posse]++; total++;
      }
    }
    if (total) {
      P.st.posse[0] += cont[0] / total;
      P.st.posse[1] += cont[1] / total;
    } else {
      P.st.posse[0] += 0.5; P.st.posse[1] += 0.5;
    }
  }

  function cansar(P) {
    P.t.forEach(function (time) {
      time.campo.forEach(function (c) {
        if (c.saiu) return;
        var j = P.S.jogadores[c.id];
        if (!j) return;
        var folego = MB.attr ? MB.attr(j, "folego") : 10;
        var desgaste = (0.3 - (isFinite(folego) ? folego : 10) * 0.0065) *
          (time.estilo === "of" ? 1.1 : 1);
        j.cond = Math.max(20, (typeof j.cond === "number" ? j.cond : 95) -
          (isFinite(desgaste) ? desgaste : 0.25));
      });
    });
  }

  function avancarMinuto(P) {
    if (P.fim) return;
    var tempo = P.periodo;
    var proximoMin = P.min + 1;
    // Comandos valem a partir do minuto que vai começar.
    aplicarComandosEResimular(P, tempo, proximoMin);
    P.min = proximoMin;
    cansar(P);
    posseDoMinuto(P, tempo, proximoMin);

    var resultado = P.motor.resultado;
    resultado.eventos.forEach(function (e) {
      if (e.tempo !== tempo || e.minuto !== proximoMin) return;
      if (["apito_inicial", "segundo_tempo", "intervalo", "apito_final"].indexOf(e.tipo) >= 0) return;
      traduzir(P, e);
    });

    if (P.min === 45 && tempo === 1) {
      empurrar(P, { tipo: "acrescimo", t: 0, imp: 1,
        txt: "Mais " + P.acr[0] + " minutos de acréscimo." });
    }
    if (P.min === 90 && tempo === 2) {
      empurrar(P, { tipo: "acrescimo", t: 0, imp: 1,
        txt: "Mais " + P.acr[1] + " minutos de acréscimo." });
    }

    var limite = tempo === 1 ? 45 + P.acr[0] : 90 + P.acr[1];
    if (P.min >= limite) {
      if (tempo === 1) {
        P.periodo = 2; P.min = 45;
        empurrar(P, { tipo: "intervalo", t: 0, imp: 2, min: 45 + P.acr[0], per: 1,
          txt: "Fim do primeiro tempo.",
          narr: [{ s: "calmo", t: "Fim do primeiro tempo. " + P.t[0].nome + " " +
            P.placar[0] + ", " + P.t[1].nome + " " + P.placar[1] + "." }] });
        P.t.forEach(function (time) {
          time.campo.forEach(function (c) {
            var j = P.S.jogadores[c.id];
            if (j && !c.saiu) j.cond = Math.min(100, (j.cond || 95) + 3);
          });
          // IA volta do intervalo ajustando a postura pelo placar.
          if (!time.humano) {
            var dif = P.placar[time.lado] - P.placar[1 - time.lado];
            time.estilo = dif < 0 ? "of" : dif > 1 ? "def" : time.estilo;
          }
        });
        if (MB.recalcular) MB.recalcular(P);
      } else {
        P.fim = true;
        // Notas finais vêm do motor (pelo que cada um fez em campo);
        // finalizarPartida ainda aplica moral/resultado por cima.
        (P.motor.notas || []).forEach(function (lista, lado) {
          lista.forEach(function (n) {
            var c = campoDe(P, lado, n.idExterno);
            if (c) c.nota = n.nota;
          });
        });
        var est = P.motor.estatisticas || [];
        if (est.length === 2) {
          empurrar(P, { tipo: "contexto", t: 0, imp: 1,
            txt: "Estatísticas do motor: posse " + Math.round(est[0].posse) + "% x " +
              Math.round(est[1].posse) + "%, passes " + est[0].passes + " x " + est[1].passes +
              " (" + Math.round(est[0].precisaoPasse) + "% x " + Math.round(est[1].precisaoPasse) +
              "% certos), finalizações " + est[0].chutes + " x " + est[1].chutes +
              ", xG " + est[0].xg + " x " + est[1].xg + "." });
        }
        var publico = (P.publico || 0).toLocaleString("pt-BR");
        empurrar(P, { tipo: "fim", t: 0, imp: 3,
          txt: "Fim de jogo! Público pagante: " + publico + " torcedores" +
            (P.jogo.neutro ? "" : " no " + ((P.S.clubes[P.jogo.m] || {}).estadio || "estádio")) + ".",
          narr: [{ s: "normal", t: "Fim de jogo! " + P.t[0].nome + " " + P.placar[0] +
            ", " + P.t[1].nome + " " + P.placar[1] + "." }] });
      }
    }
  }

  /* ---------- ligação ---------- */

  function elegivel(S, jogo, opts) {
    if (!ligado() || !MB.Simulacao || !S || !jogo) return false;
    if (opts && opts.texto === false) return false; // simulação de fundo: fluxo antigo
    if (String(jogo.id).indexOf("aovivo-") === 0) return false; // sala online
    return true;
  }

  MB.novaPartida = function (S, jogo, opts) {
    var P = novaPartidaOriginal.apply(this, arguments);
    try {
      if (!P || !elegivel(S, jogo, opts || {})) return P;
      if (!P.t || P.t.length !== 2 ||
          P.t.some(function (t) { return !t.campo || t.campo.length < 11; })) return P;
      // Semente registrada no jogo: abandonar e voltar reproduz a mesma
      // partida (mesma escalação/tática), sem save-scum de placar.
      if (!jogo.motorSemente) {
        jogo.motorSemente = "mb-" + jogo.id + "-" + Date.now().toString(36);
      }
      P.motorNovo = true;
      P.motor = { semente: jogo.motorSemente, comandos: [], resultado: null, frames: [] };
      simular(P);
      var inicio = P.ev.filter(function (e) { return e.tipo === "inicio"; })[0];
      if (inicio) {
        inicio.txt += " (motor de simulação novo · semente " + P.motor.semente + ")";
      }
    } catch (e) {
      // Qualquer falha: partida segue no motor antigo, save intacto.
      if (P) { P.motorNovo = false; delete P.motor; }
      if (typeof console !== "undefined") {
        console.warn("[Manager Brasil] motor novo indisponível, usando o antigo", e);
      }
    }
    return P;
  };

  MB.simularMinuto = function (P) {
    if (!P || !P.motorNovo || !P.motor || !P.motor.resultado) {
      return simularMinutoOriginal.apply(this, arguments);
    }
    try {
      avancarMinuto(P);
    } catch (e) {
      // Nunca trava a partida ao vivo por causa do adaptador.
      if (typeof console !== "undefined") console.error("[Manager Brasil] motor ao vivo", e);
      P.motorNovo = false;
      return simularMinutoOriginal.apply(this, arguments);
    }
  };

  MB.motorAoVivo = {
    ligado: ligado,
    desligar: function () {
      try { localStorage.setItem("mb-motor-ao-vivo", "nao"); } catch (e) {}
    },
    ligar: function () {
      try { localStorage.removeItem("mb-motor-ao-vivo"); } catch (e) {}
    },
    // Frame do registro para o relógio atual (campo 3D consome depois).
    frameAtual: function (P) {
      if (!P || !P.motor || !P.motor.frames) return null;
      var alvo = P.periodo === 1 ? P.min : P.min;
      var achado = null;
      P.motor.frames.forEach(function (f) {
        if (f.tempo === P.periodo && f.minuto <= alvo) achado = f;
      });
      return achado;
    }
  };
})();
