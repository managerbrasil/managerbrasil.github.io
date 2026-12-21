/*
 * Manager Brasil — Diretor de transmissão da partida inteira
 * (js/diretor-transmissao.js)
 *
 * O vídeo de referência do Ricardo não é um corte isolado: é a
 * linguagem da partida inteira. Este módulo lê o registro do motor
 * (frames + eventos, via js/campo-motor.js) e dirige a apresentação
 * do apito inicial ao final numa sequência contínua de planos, como
 * numa transmissão de verdade:
 *
 *   entrada (vídeo) -> confronto (vídeo) -> ampla atrás do lance
 *   -> acompanhamento na progressão -> close na condução/drible
 *   -> lateral baixa na corrida pela ponta e no cruzamento
 *   -> atrás do gol na finalização -> replay -> reação do técnico
 *   (vídeo) -> ampla de novo... até o fim (vídeo de vitória/
 *   derrota/empate, já disparado por js/videos.js).
 *
 * Quem decide o que acontece é o motor; o diretor só escolhe como
 * mostrar. Nada aqui copia lance do vídeo de referência nem
 * predetermina placar: os planos nascem do estado simulado (posse,
 * progresso no campo, velocidade da bola, bola parada, replay).
 *
 * Fontes de imagem, na ordem da transmissão:
 * - Vídeo real do clube/avatar (js/videos.js) como imagem principal
 *   nos momentos correspondentes: entrada, confronto, lance a
 *   lance, orientação/reação do técnico, encarada, técnico rival.
 *   A escolha do clipe continua passando por MB.videos.clipe/_tocar,
 *   então as regras de avatar (rosto do Ricardo só se escolhido) e
 *   de clube certo (clipe só do clube/oponente da partida) valem
 *   exatamente como antes — o diretor nunca escolhe arquivo direto.
 * - Campo 3D seguindo os frames (js/campo-motor.js) entre os
 *   vídeos, com a câmera cortando entre ampla, acompanhamento,
 *   close, lateral baixa e atrás do gol.
 * - Coreografia de lance/replay existente (lance2d/visao3d) manda
 *   durante finalização, defesa e replay, goleiro em quadro; o
 *   diretor não briga com ela, só retoma depois.
 *
 * Placar e relógio são os da tela (mesmo relógio dos frames e dos
 * eventos), então vídeo, campo e feed contam a mesma história.
 *
 * Fallback: sem motor novo, sem frames, sala online, vídeo
 * desligado (para a parte de vídeo), câmera fora da TV (para a
 * parte de câmera) ou qualquer erro aqui => apresentação de sempre.
 * Desligar manualmente: localStorage "mb-diretor-transmissao" = "nao".
 *
 * Limitação honesta: hoje só há clipes reais de técnico/reação (e
 * um lance_a_lance do São Paulo Futebol Clube restrito ao clássico).
 * Os planos de jogo (condução, drible, cruzamento, finalização
 * atrás do gol) são mostrados pelo campo 3D seguindo o motor até a
 * biblioteca de vídeos por clube cobrir essas categorias — o plano
 * completo está em MOTOR_SIMULACAO.md ("Vídeo inteiro por clube").
 */
(function () {
  "use strict";
  var MB = globalThis.MB = globalThis.MB || {};
  if (MB.diretorTransmissao) return;

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function lerp(a, b, f) { return a + (b - a) * f; }

  var ROTULOS = {
    entrada: "Entrada dos times",
    confronto: "Técnico contra técnico",
    ampla: "Câmera ampla",
    acompanhamento: "Acompanhamento",
    close: "Close na condução",
    lateral: "Lateral baixa",
    atras_gol: "Atrás do gol",
    replay: "Replay",
    reacao: "Reação do técnico",
    lance_a_lance: "Lance a lance"
  };

  /* ---------- planejador puro (testável, sem DOM) ---------- */

  function dirAtaque(lado, tempo) {
    if (MB.campoMotor && MB.campoMotor.dirAtaque) {
      return MB.campoMotor.dirAtaque(lado, tempo);
    }
    var base = lado === 0 ? 1 : -1;
    return tempo === 1 ? base : -base;
  }

  // Progresso da bola rumo ao gol atacado, 0 (própria área) a 100.
  function progresso(estado) {
    if (!estado || !estado.bola) return 0;
    return dirAtaque(estado.posse, estado.tempo) > 0
      ? estado.bola.x : 100 - estado.bola.x;
  }

  // 0 = meio do campo, 1 = colado na linha lateral.
  function lateralidade(estado) {
    if (!estado || !estado.bola) return 0;
    return clamp(Math.abs(estado.bola.y - 32) / 32, 0, 1);
  }

  /*
   * Transmissão estável (correção 21/12 noite): Ricardo relatou
   * "pulando de cena pra cena, deixa tonto, não tem algo
   * permanente". Medido em simulação na velocidade real da
   * partida ao vivo (1 min de jogo = 1,7 s reais): 54,7 cortes
   * por minuto real, plano mediano de 1,0 s. Agora a imagem
   * permanente é a ampla atrás do lance; close/lateral só em
   * progressão clara E sustentada, com histerese forte (entrar é
   * bem mais difícil que sair) e tempo mínimo de plano em
   * segundos REAIS bem maior. Meta: poucos cortes por minuto.
   */
  var MINIMO_PLANO = { ampla: 6, acompanhamento: 5, close: 5,
                       lateral: 5, atras_gol: 3, replay: 3 };
  var SUSTENTAR_CANDIDATO = 1.5; // s reais de candidato antes do corte

  /*
   * Plano de campo para o estado atual do registro.
   * ctx: { planoAnterior, segundosNoPlano, eventoRecente,
   *        segundosCandidato }
   * Tempos em segundos REAIS de tela. eventoRecente: tipo do
   * último evento grande do motor ou null.
   */
  function planoCampo(estado, ctx) {
    ctx = ctx || {};
    if (!estado) return "ampla";
    var anterior = ctx.planoAnterior || "ampla";
    // Sem histórico (decisão avulsa), não há plano para segurar.
    var noPlano = ctx.planoAnterior ? (ctx.segundosNoPlano || 0) : 1e9;
    if (estado.replay) return "replay"; // replay corta na hora
    var ev = ctx.eventoRecente;
    // Só finalização de verdade corta para atrás do gol; chute
    // para fora/bloqueio/drible/cruzamento não trocam a cena.
    if (ev === "gol" || ev === "defesa" || ev === "trave" ||
        ev === "penalti") {
      return "atras_gol";
    }
    var plano;
    if (!estado.bolaRolando || !estado.portador) {
      plano = "ampla";
    } else {
      var prog = progresso(estado);
      var lat = lateralidade(estado);
      var vel = estado.velocidadeBola || 0;
      // Histerese: quem já está no plano sai por limiar frouxo;
      // quem está fora só entra por limiar apertado.
      if (anterior === "lateral" && prog >= 45 && lat >= 0.45) {
        plano = "lateral";
      } else if (anterior === "close" && prog >= 62) {
        plano = "close";
      } else if (anterior === "acompanhamento" && prog >= 50 &&
                 vel >= 2) {
        plano = "acompanhamento";
      } else if (prog >= 82 && lat >= 0.60) plano = "lateral";
      else if (prog >= 58 && lat >= 0.82 && vel >= 8) plano = "lateral";
      else if (prog >= 72 && vel >= 4) plano = "close";
      else if (prog >= 86) plano = "close";
      else if (prog >= 60 && vel >= 3) plano = "acompanhamento";
      else plano = "ampla";
    }
    if (plano === anterior) return plano;
    // Tempo mínimo do plano atual (replay/atras_gol já cortaram
    // acima; sair deles também respeita o mínimo).
    if (noPlano < (MINIMO_PLANO[anterior] || 5)) return anterior;
    // Candidato precisa se sustentar: oscilação de um instante
    // não vira corte. Sem a informação (testes unitários), vale.
    if (ctx.segundosCandidato != null &&
        ctx.segundosCandidato < SUSTENTAR_CANDIDATO) return anterior;
    return plano;
  }

  /*
   * Categoria de vídeo real para o momento, ou null para ficar no
   * campo. ctx: { minuto, bolaParada, diferencaPlacar, jaMostrou }
   * jaMostrou: conjunto de categorias já usadas nesta partida.
   * A disponibilidade real do clipe (avatar/clube) é conferida
   * depois, em MB.videos.clipe — aqui é só a intenção do diretor.
   */
  function categoriaVideo(estado, ctx) {
    ctx = ctx || {};
    var ja = ctx.jaMostrou || {};
    var min = ctx.minuto || 0;
    if (min < 1 && !ja.entrada) return "entrada";
    if (min < 3 && !ja.confronto) return "confronto";
    if (estado && estado.replay) return null; // replay é do campo
    if (ctx.bolaParada) {
      // Bola parada é o momento clássico do corte para o técnico.
      if (min >= 38 && min < 45 && !ja.encarada) return "encarada";
      if (Math.abs(ctx.diferencaPlacar || 0) >= 2 && !ja.tecnico_rival) {
        return "tecnico_rival";
      }
      return "tecnico";
    }
    // Bola rolando: lance a lance real quando existe; senão campo.
    return "lance_a_lance";
  }

  /*
   * Pose de câmera 3D de cada plano (mundo do visao3d: x = campo
   * 0..100, y = altura, z = largura 0..64). "ampla" devolve null:
   * quem manda é a câmera TV de sempre (campo-motor/visao3d).
   */
  /*
   * Trava dura de câmera (correção da tela marrom, 21/12): pose só
   * vale se estiver alta o bastante, dentro dos limites seguros do
   * estádio, olhando para baixo em direção à bola/campo. Pose
   * inválida => null => câmera ampla TV de sempre. Nunca céu/terra.
   */
  function poseSegura(pose, estado) {
    if (!pose || !pose.pos || !pose.alvo || !estado || !estado.bola) {
      return false;
    }
    var p = pose.pos, a = pose.alvo;
    var nums = [p.x, p.y, p.z, a.x, a.y, a.z, estado.bola.x, estado.bola.y];
    for (var i = 0; i < nums.length; i++) {
      if (!isFinite(nums[i])) return false;
    }
    if (p.y < 4 || p.y > 40) return false;
    if (p.x < -14 || p.x > 114 || p.z < -12 || p.z > 76) return false;
    if (a.x < -4 || a.x > 104 || a.z < -4 || a.z > 68) return false;
    var dx = a.x - p.x, dy = a.y - p.y, dz = a.z - p.z;
    var dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (dist < 8 || dist > 42) return false;
    // Olhar para baixo pelo menos ~12 graus: campo enche a tela.
    if (-dy / dist < 0.21) return false;
    // Bola perto do eixo de visão (ângulo pequeno até a bola).
    var bx = estado.bola.x - p.x, by = 0.5 - p.y, bz = estado.bola.y - p.z;
    var bd = Math.sqrt(bx * bx + by * by + bz * bz) || 1;
    var cos = (dx * bx + dy * by + dz * bz) / (dist * bd);
    return cos > 0.86;
  }

  function poseCamera(plano, estado) {
    if (!estado || !estado.bola || plano === "ampla") return null;
    if (!isFinite(estado.bola.x) || !isFinite(estado.bola.y)) return null;
    var dir = dirAtaque(estado.posse, estado.tempo);
    var bx = clamp(estado.bola.x, 0, 100), bz = clamp(estado.bola.y, 0, 64);
    var lado = bz > 32 ? 1 : -1;
    var pose = null;
    switch (plano) {
      case "acompanhamento":
        pose = { pos: { x: bx - dir * 17, y: 9.5, z: bz + lado * 12 },
                 alvo: { x: bx + dir * 5, y: 0.6, z: bz }, fov: 34 };
        break;
      case "close":
        pose = { pos: { x: bx - dir * 10, y: 6, z: bz + lado * 9 },
                 alvo: { x: bx + dir * 3, y: 0.7, z: bz }, fov: 32 };
        break;
      case "lateral":
        pose = { pos: { x: bx - dir * 6, y: 5.5, z: bz + lado * 17 },
                 alvo: { x: bx + dir * 4, y: 0.7, z: bz - lado * 1 },
                 fov: 33 };
        break;
      case "atras_gol":
      case "replay": {
        var golX = dir > 0 ? 100 : 0;
        pose = { pos: { x: golX + dir * 13, y: 9.5, z: 32 },
                 alvo: { x: bx, y: 0.8, z: bz }, fov: 35 };
        break;
      }
      default:
        return null;
    }
    pose.pos.x = clamp(pose.pos.x, -12, 112);
    pose.pos.z = clamp(pose.pos.z, -10, 74);
    pose.alvo.x = clamp(pose.alvo.x, 0, 100);
    pose.alvo.z = clamp(pose.alvo.z, 0, 64);
    return poseSegura(pose, estado) ? pose : null;
  }

  MB.diretorTransmissao = {
    ROTULOS: ROTULOS,
    progresso: progresso,
    lateralidade: lateralidade,
    planoCampo: planoCampo,
    categoriaVideo: categoriaVideo,
    poseCamera: poseCamera,
    poseSegura: poseSegura,
    MINIMO_PLANO: MINIMO_PLANO,
    SUSTENTAR_CANDIDATO: SUSTENTAR_CANDIDATO,
    plano: function () { return planoAtual; },
    ativo: function () { return !!ligadoAgora; }
  };

  /* ---------- runtime na partida ao vivo ---------- */

  var planoAtual = "ampla";
  var ligadoAgora = false;
  var desligadoPorErro = false;
  var desdePlano = 0;          // performance.now() da última troca
  var candidato = "ampla";     // plano candidato e desde quando
  var candidatoDesde = 0;
  var ultimoVideoEm = -1e9;    // último corte de vídeo do diretor
  var jaMostrou = {};          // categorias de vídeo já usadas
  var partidaVista = null;     // reseta jaMostrou a cada partida
  var chip = null;

  function optOut() {
    try { return localStorage.getItem("mb-diretor-transmissao") === "nao"; }
    catch (e) { return false; }
  }
  function estadoPartida() {
    try {
      return MB.partida && MB.partida._estado ? MB.partida._estado() : null;
    } catch (e) { return null; }
  }
  function elegivel(a) {
    return !!(a && a.P && a.P.motorNovo && a.P.motor &&
      a.P.motor.frames && a.P.motor.frames.length && !a.P.sala &&
      MB.campoMotor && !desligadoPorErro && !optOut());
  }
  function lanceAnimando() {
    return !!(MB.lance2d && MB.lance2d.ativo && MB.lance2d.ativo());
  }
  function estadoAtual(a) {
    var acr1 = a.P.acr ? a.P.acr[0] : 0;
    var minAbs = MB.campoMotor.minutoAbsoluto(a.relogio || 0, acr1);
    return MB.campoMotor.estadoNoMinuto(a.P.motor.frames, minAbs, acr1);
  }
  // Último evento grande do motor perto do relógio da tela.
  function eventoRecente(a) {
    var eventos = (a.P.motor.resultado && a.P.motor.resultado.eventos) || [];
    var minAbs = MB.campoMotor.minutoAbsoluto(a.relogio || 0,
      a.P.acr ? a.P.acr[0] : 0);
    var achado = null;
    for (var i = eventos.length - 1; i >= 0; i--) {
      var e = eventos[i];
      var partes = String(e.relogio || "0:00").split(":");
      var minEv = (+partes[0] || 0) + (+partes[1] || 0) / 60 +
        (e.tempo === 2 ? 45 : 0);
      if (minEv > minAbs) continue;
      if (minAbs - minEv > 0.25) break;
      if (["gol", "defesa", "trave", "chute_fora", "bloqueio",
           "penalti", "cruzamento", "drible"].indexOf(e.tipo) >= 0) {
        achado = e.tipo; break;
      }
    }
    return achado;
  }

  function mostrarChip(texto) {
    if (typeof document === "undefined") return;
    var wrap = document.querySelector(".campo2d-wrap");
    if (!wrap) { chip = null; return; }
    if (!chip || !chip.isConnected) {
      chip = document.createElement("div");
      chip.id = "dir-chip";
      chip.style.cssText = "position:absolute;right:10px;bottom:10px;" +
        "z-index:7;pointer-events:none;background:rgba(5,9,15,.82);" +
        "color:#fff;font:700 11px/1.2 system-ui,sans-serif;" +
        "letter-spacing:.6px;text-transform:uppercase;" +
        "border-left:3px solid #c8102e;border-radius:4px;" +
        "padding:5px 8px";
      wrap.appendChild(chip);
    }
    if (chip.textContent !== texto) chip.textContent = texto;
    chip.style.display = texto ? "" : "none";
  }

  /*
   * Corte de vídeo real do diretor: só dispara se existir clipe de
   * verdade para este clube/avatar (MB.videos.clipe aplica as
   * travas) e se nenhuma cena já estiver na tela. Eventos grandes
   * (gol, quase, cartão...) continuam com js/videos.js.
   */
  function tentarVideo(a, est, agora) {
    var V = MB.videos;
    if (!V || !V._tocar || !V.clipe || V.modo() === "nao") return false;
    if (a.vel === "rapido" || a.pulando || !a.rodando) return false;
    if (V._cena && V._cena()) return false;
    if (lanceAnimando()) return false;
    var arena = document.getElementById("vp-arena");
    if (arena && arena.classList.contains("mostra") &&
        arena.querySelector("video")) return false;
    var bolaParada = !est.bolaRolando;
    // Vídeo de reação é corte de cena: espaçado de verdade para
    // não deixar tonto (antes 16/26 s). Entrada/confronto no
    // começo podem vir em sequência curta.
    var abertura = (a.relogio || 0) < 3;
    var intervalo = abertura ? 8000 : (bolaParada ? 45000 : 90000);
    if (agora - ultimoVideoEm < intervalo) return false;
    var clube = function (lado) {
      var c = a.S.clubes[a.P.t[lado].id];
      return c.oid || c.id;
    };
    var meu = clube(a.lado), dele = clube(1 - a.lado);
    var perfil = V._perfil ? V._perfil() : null;
    var cat = categoriaVideo(est, {
      minuto: a.relogio || 0,
      bolaParada: bolaParada,
      diferencaPlacar: (est.placar[a.lado] || 0) -
        (est.placar[1 - a.lado] || 0),
      jaMostrou: jaMostrou
    });
    if (!cat) return false;
    // Ordem de tentativa sem sair do momento: o pedido do diretor,
    // depois reação genérica do técnico. Nunca outro clube/avatar:
    // quem resolve é MB.videos.clipe, com as travas de sempre.
    var tentativas = [cat];
    if (cat !== "tecnico") tentativas.push("tecnico");
    for (var i = 0; i < tentativas.length; i++) {
      var c = tentativas[i];
      var lado = c === "tecnico_rival" ? 1 - a.lado : a.lado;
      var clipe = lado === a.lado
        ? V.clipe(meu, c, dele, perfil)
        : V.clipe(dele, c, meu, null);
      if (!clipe || clipe.fotos || !clipe.video) continue;
      var ok = V._tocar({
        cat: c, lado: lado, prio: 1, dur: 5,
        titulo: ROTULOS[c] || "Transmissão",
        sub: a.S.clubes[a.P.t[lado].id].nome
      });
      if (ok) {
        jaMostrou[c] = true;
        ultimoVideoEm = agora;
        planoAtual = c === "lance_a_lance" ? "lance_a_lance" : "reacao";
        desdePlano = agora;
        mostrarChip("● " + (ROTULOS[c] || c));
        return true;
      }
    }
    return false;
  }

  function passo() {
    var a = estadoPartida();
    ligadoAgora = elegivel(a);
    if (!ligadoAgora) {
      if (planoAtual !== "ampla") { planoAtual = "ampla"; mostrarChip(""); }
      return;
    }
    if (partidaVista !== a.P) {
      partidaVista = a.P;
      jaMostrou = {};
      ultimoVideoEm = -1e9;
      planoAtual = "ampla";
      desdePlano = performance.now();
    }
    var est = estadoAtual(a);
    if (!est) { ligadoAgora = false; return; }
    ultimoEstado = est;
    var agora = performance.now();
    // Vídeo real tem prioridade nos momentos dele; campo nos outros.
    if (tentarVideo(a, est, agora)) return;
    if (MB.videos && MB.videos._cena && MB.videos._cena()) return;
    // Candidato a novo plano precisa se sustentar antes do corte.
    var bruto = planoCampo(est, {
      planoAnterior: planoAtual,
      segundosNoPlano: (agora - desdePlano) / 1000,
      eventoRecente: lanceAnimando() ? null : eventoRecente(a)
    });
    if (bruto !== candidato) { candidato = bruto; candidatoDesde = agora; }
    var novo = planoCampo(est, {
      planoAnterior: planoAtual,
      segundosNoPlano: (agora - desdePlano) / 1000,
      segundosCandidato: (agora - candidatoDesde) / 1000,
      eventoRecente: lanceAnimando() ? null : eventoRecente(a)
    });
    if (novo !== planoAtual) {
      planoAtual = novo;
      desdePlano = agora;
      candidato = novo;
      candidatoDesde = agora;
    }
    mostrarChip("● " + (ROTULOS[planoAtual] || planoAtual));
  }

  var ultimoEstado = null;

  if (typeof document !== "undefined") {
    var laco = function () {
      try { passo(); } catch (e) {
        desligadoPorErro = true;
        ligadoAgora = false;
        mostrarChip("");
        if (typeof console !== "undefined") {
          console.warn("[Manager Brasil] diretor-transmissao desligado", e);
        }
        return;
      }
      setTimeout(laco, 250);
    };
    setTimeout(laco, 250);

    /*
     * Câmera dos planos do diretor, por cima do gancho do
     * campo-motor: ampla delega (TV de sempre); acompanhamento,
     * close, lateral e atrás do gol posicionam com suavização.
     * Durante lance/replay coreografado, quem manda é o lance.
     */
    var posSuave = null, alvoSuave = null, ultimoOlho = 0;
    var olhoAnterior = MB.visao3d && MB.visao3d._olho;
    if (MB.visao3d) {
      MB.visao3d._olho = function (camera, bola) {
        var planoBase = MB.visao3d._estado &&
          MB.visao3d._estado().plano;
        var base = MB.campoMotor && MB.campoMotor.fovBase
          ? MB.campoMotor.fovBase(planoBase, camera.aspect) : 30;
        var fov = olhoAnterior ? olhoAnterior(camera, bola) : base;
        // Trava dura anti-tela-marrom (21/12): o retorno do gancho
        // é o FOV base, que o visao3d ainda expande no retrato.
        // Devolver camera.fov (já expandido) realimentava a
        // expansão a cada frame até ~180 graus de céu marrom.
        // Qualquer valor fora de 18..55 é descartado pelo base.
        if (!isFinite(fov) || fov < 18 || fov > 55) fov = base;
        try {
          var a = estadoPartida();
          var plano3d = MB.visao3d._estado && MB.visao3d._estado().plano;
          if (!elegivel(a) || plano3d !== "tv" || lanceAnimando() ||
              planoAtual === "ampla" || planoAtual === "reacao" ||
              planoAtual === "lance_a_lance" || !ultimoEstado) {
            posSuave = alvoSuave = null;
            return fov;
          }
          var pose = poseCamera(planoAtual, ultimoEstado);
          if (!pose) return fov;
          var agora = performance.now();
          var dt = ultimoOlho
            ? Math.min(0.05, (agora - ultimoOlho) / 1000) : 0.016;
          ultimoOlho = agora;
          if (!posSuave) {
            posSuave = { x: camera.position.x, y: camera.position.y,
                         z: camera.position.z };
            alvoSuave = { x: ultimoEstado.bola.x, y: 1,
                          z: ultimoEstado.bola.y };
          }
          var suave = 1 - Math.pow(0.08, dt); // transição lenta, sem tranco
          ["x", "y", "z"].forEach(function (eixo) {
            posSuave[eixo] = lerp(posSuave[eixo], pose.pos[eixo], suave);
            alvoSuave[eixo] = lerp(alvoSuave[eixo], pose.alvo[eixo], suave);
          });
          if (!poseSegura({ pos: posSuave, alvo: alvoSuave }, ultimoEstado)) {
            posSuave = alvoSuave = null;
            return fov; // ampla TV: nunca tela marrom/vazia
          }
          camera.position.set(posSuave.x, posSuave.y, posSuave.z);
          camera.lookAt(alvoSuave.x, alvoSuave.y, alvoSuave.z);
          return lerp(fov, pose.fov, 0.08);
        } catch (e) {
          return fov;
        }
      };
    }
  }
})();
