/*
 * Manager Brasil — Campo seguindo o motor, segundo a segundo
 * (js/campo-motor.js)
 *
 * Com o motor novo na partida ao vivo (P.motorNovo), quem manda nas
 * posições é o registro da simulação (P.motor.frames, 1 frame por
 * segundo de relógio): os 22 jogadores e a bola ocupam as posições
 * dos frames, interpoladas entre um segundo e outro, sem pular tempo
 * de bola rolando. O relógio da tela (a.relogio, em minutos de
 * partida) é a mesma escala dos eventos mostrados, então placar,
 * feed, vídeos de reação e campo contam a mesma história.
 *
 * Como entra sem tocar nos arquivos minificados:
 * - Um laço leve (requestAnimationFrame) alimenta o estado que a
 *   prancheta 2D e o campo 3D já leem: a.pos2d, a.vis, a.visB,
 *   a.bola, a.dono e a.atq.
 * - Envolve as fábricas MB.corre3d/MB.bola3d: depois do passo
 *   normal, as posições 3D (mv/base) e a bola são postas no frame.
 * - Diretor de câmera pelo gancho MB.visao3d._olho: ampla vertical
 *   atrás do lance (câmera TV de sempre) e, na condução/drible em
 *   progressão, corte suave para perto, baixo e de lado, como no
 *   vídeo de referência. Finalização, defesa e replay continuam
 *   nos cortes que já existem (costas/gol/replay, goleiro em quadro).
 * - Durante a coreografia de um lance (gol, defesa, falta...), quem
 *   manda é a animação do lance; ao terminar, o campo volta ao
 *   frame do motor com uma transição curta, sem teleporte seco.
 *
 * Fallback: sem motor novo, sem frames, sala online ou qualquer
 * erro aqui => comportamento de sempre, sem tocar no save.
 * Desligar manualmente: localStorage "mb-campo-motor" = "nao".
 *
 * Limitação honesta: a partida ao vivo roda acelerada (normal =
 * 1 minuto de jogo a cada 1,7 s reais), então seguir o registro
 * segundo a segundo é ver o jogo em avanço rápido fiel ao motor.
 * Na velocidade Lento a leitura fica mais perto de transmissão.
 */
(function () {
  "use strict";
  var MB = globalThis.MB = globalThis.MB || {};
  if (MB.campoMotor) return;

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function lerp(a, b, f) { return a + (b - a) * f; }

  /* ---------- relógio da tela -> frame do registro ---------- */

  // a.relogio conta minutos de partida (ticks): 1..45+acr1 no 1º
  // tempo e continua contando no 2º. O minuto absoluto do jogo é
  // relogio no 1º tempo e relogio-acr1 no 2º (45' volta a ser 45).
  function minutoAbsoluto(relogio, acr1) {
    var limite = 45 + (acr1 || 0);
    return relogio <= limite ? relogio : relogio - (acr1 || 0);
  }

  // Índice fracionário dentro de frames[] para um minuto absoluto.
  // frames: [tempo1: 0..(45+acr1)*60][INT x30][tempo2: 45:00..]
  function indiceFrame(minAbs, acr1) {
    var fimT1 = (45 + (acr1 || 0)) * 60;
    var seg = minAbs * 60;
    if (seg <= fimT1) return seg;
    return fimT1 + 1 + 30 + (seg - 45 * 60);
  }

  function interpolarJogadores(fa, fb, f) {
    var saida = [{}, {}];
    [0, 1].forEach(function (lado) {
      var mapaB = {};
      (fb.jogadores[lado] || []).forEach(function (j) {
        mapaB[String(j.idExterno)] = j;
      });
      (fa.jogadores[lado] || []).forEach(function (j) {
        var outro = mapaB[String(j.idExterno)];
        saida[lado][String(j.idExterno)] = outro
          ? { x: lerp(j.x, outro.x, f), y: lerp(j.y, outro.y, f),
              comBola: f < 0.5 ? !!j.comBola : !!outro.comBola,
              posicao: j.posicao, nome: j.nome }
          : { x: j.x, y: j.y, comBola: !!j.comBola,
              posicao: j.posicao, nome: j.nome };
      });
      // Quem entrou entre um frame e outro aparece já no lugar.
      Object.keys(mapaB).forEach(function (id) {
        if (!saida[lado][id]) {
          var j = mapaB[id];
          saida[lado][id] = { x: j.x, y: j.y, comBola: !!j.comBola,
            posicao: j.posicao, nome: j.nome };
        }
      });
    });
    return saida;
  }

  // Estado do campo no minuto absoluto pedido, interpolado.
  function estadoNoMinuto(frames, minAbs, acr1) {
    if (!frames || !frames.length) return null;
    var idx = clamp(indiceFrame(minAbs, acr1), 0, frames.length - 1);
    var i0 = Math.floor(idx);
    var i1 = Math.min(frames.length - 1, i0 + 1);
    var fa = frames[i0], fb = frames[i1];
    var f = idx - i0;
    // Não interpola atravessando o intervalo nem a virada de tempo.
    if (fa.tempo !== fb.tempo || fa.relogio === "INT" || fb.relogio === "INT") {
      fb = fa; f = 0;
    }
    // Reposição de bola (saída, tiro de meta, saída de centro) é corte
    // de transmissão, não voo atravessando o campo: usa o frame mais
    // perto inteiro em vez de interpolar o teleporte do registro.
    if (Math.hypot(fb.bola.x - fa.bola.x, fb.bola.y - fa.bola.y) > 25) {
      if (f < 0.5) { fb = fa; } else { fa = fb; }
      f = 0;
    }
    var jogadores = interpolarJogadores(fa, fb, f);
    var portador = null;
    [0, 1].forEach(function (lado) {
      Object.keys(jogadores[lado]).forEach(function (id) {
        if (jogadores[lado][id].comBola) {
          portador = { lado: lado, idExterno: id,
            x: jogadores[lado][id].x, y: jogadores[lado][id].y };
        }
      });
    });
    return {
      tempo: fa.tempo,
      minuto: minAbs,
      placar: (f < 0.5 ? fa.placar : fb.placar).slice(),
      posse: f < 0.5 ? fa.posse : fb.posse,
      bolaRolando: fa.bolaRolando,
      replay: fa.replay,
      bola: { x: lerp(fa.bola.x, fb.bola.x, f),
              y: lerp(fa.bola.y, fb.bola.y, f) },
      jogadores: jogadores,
      portador: portador,
      // Velocidade da bola em m/s de jogo, para o diretor de câmera.
      velocidadeBola: Math.hypot(fb.bola.x - fa.bola.x, fb.bola.y - fa.bola.y)
    };
  }

  /* ---------- diretor de câmera ---------- */

  // Direção de ataque do time com a posse neste tempo (+1 = para +x).
  function dirAtaque(lado, tempo) {
    var base = lado === 0 ? 1 : -1;
    return tempo === 1 ? base : -base;
  }
  function progresso(estado) {
    if (!estado.portador) return 0;
    return dirAtaque(estado.portador.lado, estado.tempo) > 0
      ? estado.bola.x : 100 - estado.bola.x;
  }

  // "ampla" = câmera TV de sempre (imagem permanente da
  // transmissão); "perto" = acompanhamento baixo e de lado só em
  // progressão clara e funda. Histerese forte (21/12 noite:
  // cortes demais deixavam o Ricardo tonto): entra bem fundo e
  // rápido, sai recuando de verdade.
  function modoCamera(estado, modoAnterior) {
    if (!estado || !estado.bolaRolando || !estado.portador) return "ampla";
    var prog = progresso(estado);
    if (modoAnterior === "perto") {
      return prog >= 58 && estado.velocidadeBola >= 2 ? "perto" : "ampla";
    }
    return prog >= 74 && estado.velocidadeBola >= 5 ? "perto" : "ampla";
  }

  /*
   * FOV base (antes da expansão de retrato do visao3d) de cada
   * plano, espelhando os valores do visao3d. REGRA DURA (tela
   * marrom, 21/12): o gancho _olho NUNCA devolve camera.fov —
   * esse valor já vem expandido do frame anterior e o visao3d
   * expande de novo (x1,72 no retrato TV), então o FOV disparava
   * para ~180 graus em menos de 1 s e o céu marrom do estádio
   * enchia a tela em qualquer câmera. O gancho devolve sempre um
   * FOV base estável, limitado a 18..55.
   */
  function fovBase(plano, aspecto) {
    var f;
    switch (plano) {
      case "tv": {
        var dist = { perto: 23, media: 27.5, longe: 32 };
        var chave = "media";
        try { chave = localStorage.getItem("mb-dist3d2") || "media"; }
        catch (e) { /* sem storage: média */ }
        f = (dist[chave] || 27.5) * (aspecto < 1 ? 1.05 : 1.02);
        break;
      }
      case "banco": f = 31; break;    // câmera do técnico
      case "gol": f = 47; break;
      case "costas": f = 36; break;
      case "festa": f = 35; break;
      case "torcida": f = 30; break;
      case "replay": f = 40; break;
      default: f = 34; break;         // dentro do campo e demais
    }
    return clamp(f, 18, 55);
  }

  MB.campoMotor = {
    fovBase: fovBase,
    minutoAbsoluto: minutoAbsoluto,
    indiceFrame: indiceFrame,
    estadoNoMinuto: estadoNoMinuto,
    modoCamera: modoCamera,
    progresso: progresso,
    dirAtaque: dirAtaque,
    ativo: function () { return !!ligadoAgora; },
    modo: function () { return modoAtual; }
  };

  /* ---------- ligação com a partida ao vivo ---------- */

  var ligadoAgora = false;
  var modoAtual = "ampla";
  var desligadoPorErro = false;
  var cacheChaves = null; // {P, assinatura, mapa: {"lado|id": "lado-i"}}

  function optOut() {
    try { return localStorage.getItem("mb-campo-motor") === "nao"; }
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
      !desligadoPorErro && !optOut());
  }

  function lanceAnimando() {
    return !!(MB.lance2d && MB.lance2d.ativo && MB.lance2d.ativo());
  }

  // Mapa idExterno -> chave "lado-índice" do campo (muda em sub).
  function chaves(a) {
    var assinatura = a.P.t.map(function (t) {
      return t.campo.map(function (c) { return c.id + (c.saiu ? "s" : ""); }).join(",");
    }).join("|");
    if (cacheChaves && cacheChaves.P === a.P &&
        cacheChaves.assinatura === assinatura) return cacheChaves.mapa;
    var mapa = {};
    a.P.t.forEach(function (time, lado) {
      time.campo.forEach(function (c, i) {
        mapa[lado + "|" + String(c.id)] = lado + "-" + i;
      });
    });
    cacheChaves = { P: a.P, assinatura: assinatura, mapa: mapa };
    return mapa;
  }

  var ultimoEstado = null;   // último estado interpolado aplicado
  var transicao = null;      // {de: {chave:[x,y]}, t0} ao sair de um lance
  var houveLance = false;    // só transita se um lance interrompeu o frame

  function estadoAtual(a) {
    var acr1 = a.P.acr ? a.P.acr[0] : 0;
    var minAbs = minutoAbsoluto(a.relogio || 0, acr1);
    return estadoNoMinuto(a.P.motor.frames, minAbs, acr1);
  }

  // Alimenta o estado que prancheta 2D e campo 3D já leem.
  function aplicarNoEstado(a, est) {
    var mapa = chaves(a);
    a.pos2d = a.pos2d || {};
    a.vis = a.vis || {};
    [0, 1].forEach(function (lado) {
      Object.keys(est.jogadores[lado]).forEach(function (id) {
        var chave = mapa[lado + "|" + id];
        if (!chave) return;
        var j = est.jogadores[lado][id];
        a.pos2d[chave] = [j.x, j.y];
        var v = a.vis[chave] = a.vis[chave] || { x: j.x, y: j.y, vx: 0, vy: 0 };
        v.x = j.x; v.y = j.y; v.vx = 0; v.vy = 0;
      });
    });
    a.bola = a.bola || { x: 50, y: 32 };
    a.bola.x = est.bola.x; a.bola.y = est.bola.y;
    a.visB = a.visB || { x: 50, y: 32, vx: 0, vy: 0 };
    a.visB.x = est.bola.x; a.visB.y = est.bola.y;
    a.visB.vx = 0; a.visB.vy = 0;
    a.atq = est.posse;
    if (est.portador) {
      var chaveDono = mapa[est.portador.lado + "|" + est.portador.idExterno];
      if (chaveDono) {
        a.dono = { l: est.portador.lado, i: +chaveDono.slice(2) };
      }
    }
    ultimoEstado = est;
  }

  function passo() {
    var a = estadoPartida();
    ligadoAgora = elegivel(a) && !lanceAnimando();
    if (!ligadoAgora) { modoAtual = "ampla"; return; }
    var est = estadoAtual(a);
    if (!est) { ligadoAgora = false; return; }
    aplicarNoEstado(a, est);
    modoAtual = modoCamera(est, modoAtual);
  }

  if (typeof document !== "undefined") {
    var laco = function () {
      try { passo(); } catch (e) {
        // Nunca quebra a partida: desliga e volta ao comportamento antigo.
        desligadoPorErro = true;
        ligadoAgora = false;
        if (typeof console !== "undefined") {
          console.warn("[Manager Brasil] campo-motor desligado por erro", e);
        }
        return;
      }
      requestAnimationFrame(laco);
    };
    requestAnimationFrame(laco);

    /* Posições 3D: depois do passo normal do corre3d, põe cada
       jogador no frame (mv/base), com transição curta ao sair da
       coreografia de um lance. */
    if (MB.corre3d) {
      var correOriginal = MB.corre3d;
      MB.corre3d = function (H) {
        var wt = correOriginal(H);
        var moverOriginal = wt.mover;
        wt.mover = function (k, s, r, dt, t, bola, prep) {
          var resultado = moverOriginal.apply(this, arguments);
          try {
            var a = estadoPartida();
            if (!elegivel(a) || s !== a) return resultado;
            if (r || prep) { transicao = null; houveLance = true; return resultado; }
            var est = estadoAtual(a);
            if (!est) return resultado;
            var mapa = chaves(a);
            var agora = performance.now();
            if (!transicao && houveLance) {
              var de = {};
              Object.keys(k).forEach(function (chave) {
                if (k[chave].mv) de[chave] = [k[chave].mv.x, k[chave].mv.y];
              });
              transicao = { de: de, t0: agora };
            }
            var f = transicao ? clamp((agora - transicao.t0) / 350, 0, 1) : 1;
            [0, 1].forEach(function (lado) {
              Object.keys(est.jogadores[lado]).forEach(function (id) {
                var chave = mapa[lado + "|" + id];
                var d = chave && k[chave];
                if (!d) return;
                var j = est.jogadores[lado][id];
                var de = transicao && transicao.de[chave];
                var x = de && f < 1 ? lerp(de[0], j.x, f) : j.x;
                var y = de && f < 1 ? lerp(de[1], j.y, f) : j.y;
                d.mv = d.mv || { x: x, y: y, vx: 0, vy: 0 };
                d.mv.x = x; d.mv.y = y;
                d.base = { x: x, z: H(x, y) };
              });
            });
            if (f >= 1 && transicao) { transicao = null; houveLance = false; }
          } catch (e) {
            desligadoPorErro = true;
            if (typeof console !== "undefined") {
              console.warn("[Manager Brasil] campo-motor 3D desligado", e);
            }
          }
          return resultado;
        };
        return wt;
      };
    }

    /* Bola 3D: depois do passo normal, põe a bola no frame e o
       dono certo no estado (anel/tarja de posse). */
    if (MB.bola3d) {
      var bolaOriginal = MB.bola3d;
      MB.bola3d = function () {
        var bola = bolaOriginal.apply(this, arguments);
        var depoisOriginal = bola.depois;
        bola.depois = function (k, s, r, dt) {
          var resultado = depoisOriginal.apply(this, arguments);
          try {
            var a = estadoPartida();
            if (!elegivel(a) || s !== a || r) return resultado;
            var est = estadoAtual(a);
            if (!est) return resultado;
            bola.x = est.bola.x;
            bola.y = est.bola.y;
            bola.h = 0;
            var estado = bola.estado && bola.estado();
            if (estado && est.portador) {
              var mapa = chaves(a);
              var chave = mapa[est.portador.lado + "|" + est.portador.idExterno];
              if (chave) {
                estado.modo = "dono";
                estado.k = chave;
                estado.l = est.portador.lado;
              }
            }
          } catch (e) {
            desligadoPorErro = true;
            if (typeof console !== "undefined") {
              console.warn("[Manager Brasil] campo-motor bola desligado", e);
            }
          }
          return resultado;
        };
        return bola;
      };
    }

    /* Diretor de câmera: só intervém na câmera TV ampla, fora de
       lance/replay, aproximando baixo e de lado na condução. */
    var mistura = 0;              // 0 = ampla, 1 = perto
    var alvoSuave = null;         // {x,y,z} ponto olhado suavizado
    var posSuave = null;
    var ultimoOlho = 0;
    var olhoAnterior = MB.visao3d && MB.visao3d._olho;
    if (MB.visao3d) {
      MB.visao3d._olho = function (camera, bola) {
        if (olhoAnterior) return olhoAnterior(camera, bola);
        var plano = MB.visao3d._estado && MB.visao3d._estado().plano;
        // Nunca camera.fov (já expandido): ver fovBase acima.
        var fov = fovBase(plano, camera.aspect);
        try {
          var a = estadoPartida();
          var agora = performance.now();
          var dt = ultimoOlho ? Math.min(0.05, (agora - ultimoOlho) / 1000) : 0.016;
          ultimoOlho = agora;
          var querPerto = elegivel(a) && plano === "tv" &&
            !lanceAnimando() && modoAtual === "perto" && ultimoEstado;
          mistura = clamp(mistura + (querPerto ? dt / 1.6 : -dt / 1.6), 0, 1);
          if (mistura <= 0 || !ultimoEstado) {
            posSuave = alvoSuave = null;
            return fov;
          }
          var est = ultimoEstado;
          var dir = dirAtaque(est.posse, est.tempo);
          var ladoCamera = est.bola.y > 32 ? 1 : -1;
          var destino = {
            x: clamp(est.bola.x - dir * 13, -12, 112),
            y: 7.5,
            z: clamp(est.bola.y + ladoCamera * 13, -10, 74)
          };
          var alvo = {
            x: clamp(est.bola.x + dir * 4, 0, 100),
            y: 0.7,
            z: clamp(est.bola.y, 0, 64)
          };
          if (!posSuave) {
            posSuave = { x: camera.position.x, y: camera.position.y,
                         z: camera.position.z };
            alvoSuave = { x: est.bola.x, y: 1, z: est.bola.y };
          }
          var suave = 1 - Math.pow(0.08, dt); // perseguição lenta, sem tranco
          ["x", "y", "z"].forEach(function (eixo) {
            posSuave[eixo] = lerp(posSuave[eixo], destino[eixo], suave);
            alvoSuave[eixo] = lerp(alvoSuave[eixo], alvo[eixo], suave);
          });
          var m = mistura * mistura * (3 - 2 * mistura);
          camera.position.set(
            lerp(camera.position.x, posSuave.x, m),
            lerp(camera.position.y, posSuave.y, m),
            lerp(camera.position.z, posSuave.z, m)
          );
          camera.lookAt(
            lerp(est.bola.x, alvoSuave.x, m),
            lerp(0.6, alvoSuave.y, m),
            lerp(est.bola.y, alvoSuave.z, m)
          );
          return lerp(fov, 33, m);
        } catch (e) {
          return fov;
        }
      };
    }
  }
})();
