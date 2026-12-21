# Motor de Simulação de Partida

`js/motor-simulacao.js` gera uma partida completa (90 min + acréscimos) a
partir de escalações, posições, táticas e atributos 0–100. O motor decide o
que acontece; a apresentação só mostra o registro (frames + eventos).

## Uso

```js
const r = MB.Simulacao.simularPartida({
  semente: "classico-1",            // mesma semente = mesma partida
  mandante: {
    nome: "São Paulo Futebol Clube",
    tatica: { formacao: "4-3-3", mentalidade: 0, pressao: 55, ritmo: 55,
              largura: 55, linhaDefensiva: 50, jogoDireto: 45 },
    titulares: [ { nome, posicao, numero,
                   atributos: { velocidade, passe, controle, finalizacao,
                                marcacao, resistencia, decisao,
                                reflexos, posicionamento /* goleiro */ } } ],
    banco: [ /* idem */ ]
  },
  visitante: { /* idem */ }
});
```

Retorno: `placar`, `acrescimos`, `eventos` (gols validados/VAR, cartões,
substituições, defesas, faltas…), `passes` (todos), `frames` (1 por segundo
de relógio: posições dos jogadores e da bola, posse, placar, bola
rolando/parada, marca de replay), `estatisticas`, `notas` por jogador,
`padroesAssumidos` (valores faltantes que usaram padrão da posição) e
`checksum` para conferir reprodução.

## Regras do modelo

- Cada ação combina atributos relevantes + pressão, distância, ângulo,
  espaço, fadiga e oposição. Velocidade ganha corridas; finalização decide
  o chute. Fadiga corrói o atributo efetivo, menos em quem tem resistência.
- Sem placar predeterminado: o time mais forte tende a vencer, sem garantia.
- Acréscimos saem dos eventos (gols, substituições, cartões, VAR/pênaltis).
- Coordenadas: x 0–100 (comprimento), y 0–64 (largura); lados invertem no
  2º tempo.

## Testar

- Página jogável: `simulacao.html` (câmera vertical atrás do lance, placar
  sincronizado, replay nas interrupções, estatísticas e notas ao final).
- Testes automatizados: `node --test testes/motor-simulacao.test.js`.

## Partida ao vivo (ligado em 21/12, 17:19)

`js/motor-ao-vivo.js` liga o motor na partida ao vivo do jogo:

- Carrega logo depois de `js/motor.js` e envolve
  `MB.novaPartida`/`MB.simularMinuto` antes dos outros wrappers
  (gestão, obediência, preparo, sala), que continuam pós-processando
  cada minuto normalmente.
- Escalação, banco, atributos (1–20 do save convertidos para 0–100,
  com condição/moral pesando), tática/postura e ordens individuais
  reais do save entram no motor. Semente registrada em
  `jogo.motorSemente`: abandonar e voltar reproduz a mesma partida.
- Campo 3D, vídeos de técnico/reação, narração e placar consomem os
  eventos traduzidos do registro, no formato de sempre; estatísticas
  e notas finais vêm do motor (`P.motor.estatisticas/notas/frames`).
- Comandos do técnico (substituição, postura, formação, instrução)
  viram `config.comandos` com minuto marcado. Aplicar comando não
  consome RNG, então re-simular com a mesma semente mantém idêntico
  tudo o que já foi mostrado e só muda o futuro; se o prefixo
  divergir, a re-simulação é descartada.
- Time do técnico humano usa `subAutomatica: false` (ele substitui);
  IA substitui sozinha, inclusive reposição imediata de lesionado.
- Fallback para o fluxo antigo: sala online, simulação de fundo
  (`texto: false`), motor ausente, escalação incompleta, qualquer
  erro na montagem, ou `localStorage "mb-motor-ao-vivo" = "nao"`.

## Limitações honestas

- A página de teste (`simulacao.html`) usa elencos de demonstração;
  a partida ao vivo usa os elencos reais do save.
- Lance decisivo interativo não dispara no motor novo (nascia dentro
  do motor antigo); comandos de técnico continuam valendo.
- O campo 3D segue o motor segundo a segundo (`js/campo-motor.js`):
  os 22 jogadores e a bola ocupam as posições interpoladas de
  `P.motor.frames` no relógio da tela, na prancheta 2D e no 3D, com
  diretor de câmera (ampla vertical; perto, baixo e de lado na
  condução/drible em progressão; cortes de finalização/replay de
  sempre, goleiro em quadro). Durante a coreografia de um lance,
  quem manda é a animação do lance; depois o campo volta ao frame
  com transição curta. Reposição de bola é corte, não voo.
  Como a partida ao vivo roda acelerada (normal = 1 min de jogo a
  cada 1,7 s reais), seguir o registro é ver o jogo em avanço
  rápido fiel ao motor; Lento lê melhor. Desligar:
  `localStorage "mb-campo-motor" = "nao"`.
- Renderização da página de teste é 2D em canvas.

## Apresentação estilo transmissão (referência: vídeo São Paulo Futebol Clube)

`simulacao.html` renderiza o registro do motor como transmissão de TV, sem
copiar lance do vídeo de referência e sem predeterminar placar:

- **Diretor de câmera** lê só frames + eventos do motor e corta entre:
  câmera ampla vertical atrás do lance; close/acompanhamento na condução,
  no drible e no cruzamento; câmera atrás do gol na finalização, na defesa
  e no replay — goleiro sempre em quadro (voando no replay).
- Projeção em perspectiva (fundo menor, frente maior), arquibancada com
  torcida, placas, gramado em faixas, gol com rede, vinheta.
- Kits: São Paulo Futebol Clube branco com faixa vermelha/preta, visitante
  azul, goleiro verde. Tarja do portador, anel de posse, scorebug "AO VIVO"
  com placar e relógio sincronizados ao frame, lower-third do evento.
- Interpolação entre frames (registro é 1/s; a tela anda suave), replay em
  câmera lenta nas interrupções e nenhum pulo de bola rolando.

## Caminho das pedras (roadmap honesto)

1. **Já dá no navegador (feito):** motor determinístico completo,
   apresentação 2D em perspectiva guiada pelo registro e motor ligado
   na partida ao vivo com escalações/atributos reais e comandos do
   técnico re-simulando só o futuro e campo 3D/prancheta seguindo
   `P.motor.frames` segundo a segundo (`js/campo-motor.js`).
2. **Vídeos por clube (a partir de 27/12, quando o limite renovar):**
   biblioteca de clipes por clube/categoria já desenhada no prompt de
   vídeos. O diretor de câmera passa a disparar o clipe certo do evento
   que o motor gerou (gol, defesa, drible, técnico) na área principal,
   com a trava de clube certo — vídeo mostra, motor decide.
3. **Fonte não minificada:** o site publicado é minificado; o campo 3D
   já consome os frames por um módulo legível por cima
   (`js/campo-motor.js`, sem editar os minificados), mas modelos 3D,
   animações por ação (caneta, bicicleta, cobertura) e física fina
   continuam exigindo a fonte original do projeto.
4. **Modelos/animações:** realismo de jogador de verdade exige modelos e
   animações novos (ou os vídeos gerados por clube). O caminho prático é
   híbrido: motor decide -> campo mostra o lance -> vídeo do clube entra
   nos momentos grandes, tudo com o mesmo placar/relógio do registro.

## Diretor de transmissão da partida inteira (21/12, noite)

O vídeo de referência do Ricardo é a linguagem da partida inteira,
não um corte isolado. `js/diretor-transmissao.js` lê o registro do
motor (frames + eventos) e dirige a apresentação do apito inicial
ao final numa sequência contínua de planos:

`entrada (vídeo) → confronto (vídeo) → ampla atrás do lance →
acompanhamento na progressão → close na condução/drible → lateral
baixa na corrida pela ponta e no cruzamento → atrás do gol na
finalização → replay → reação do técnico (vídeo) → ampla…` até o
vídeo de fim de jogo. Um selo no canto do campo mostra o plano
atual ("● Close na condução", "● Lateral baixa"…).

- **Planos nascem do estado simulado**: posse, progresso rumo ao
  gol, lateralidade, velocidade da bola, bola parada, marca de
  replay e evento recente do motor (drible → close, cruzamento →
  lateral baixa, gol/defesa/trave → atrás do gol). Tempo mínimo de
  plano evita piscar de câmera; replay e finalização cortam na hora.
- **Vídeo real como imagem principal** nos momentos dele (entrada,
  confronto, lance a lance, orientação/reação na bola parada,
  encarada no fim do 1º tempo, técnico rival). A escolha do clipe
  passa por `MB.videos.clipe/_tocar`, então as travas de avatar
  (rosto do Ricardo só se o avatar dele for escolhido) e de clube
  certo (clipe só do clube/oponente da partida) valem como antes —
  o diretor nunca escolhe arquivo direto. Sem clipe real do
  momento, fica o campo; nunca entra imagem de outro clube.
- **Campo 3D entre os vídeos** seguindo os frames
  (`js/campo-motor.js`), com a câmera do diretor por cima da TV:
  ampla delega para a câmera de sempre; acompanhamento, close,
  lateral baixa e atrás do gol têm pose própria com suavização.
  Durante a coreografia de lance/replay quem manda é o lance
  (goleiro em quadro); o diretor retoma depois.
- Placar/relógio são os da tela — mesmo relógio dos frames e dos
  eventos. Nada copia o lance do vídeo de referência nem
  predetermina placar: o motor decide, o diretor mostra.
- Fallback total sem motor novo/frames, em sala online ou com
  `localStorage "mb-diretor-transmissao" = "nao"`. Testes:
  `node --test testes/diretor-transmissao.test.js` (sequência de
  planos, tempo mínimo, poses, categoria por momento e partida
  inteira amostrada do registro).

Limite honesto de hoje: só existem clipes reais de técnico/reação
(e um `lance_a_lance` do São Paulo Futebol Clube restrito ao
clássico contra o Sport Club Corinthians Paulista). Os planos de
jogo são mostrados pelo campo 3D seguindo o motor até a biblioteca
abaixo existir.

## Vídeo inteiro por clube — plano para 27/12

Para a partida inteira ser vídeo real nesse estilo, cada clube
precisa de uma biblioteca de planos gerada da **mesma folha de
referência** (mesmos jogadores, uniformes, estádio, torcida, bola
e gráficos em todos os clipes), **neutra de adversário** salvo
clipes de clássico marcados `soContra`, registrada no manifest
com `categoria`, `perfil`, `quem`, `clube` e `soContra` quando
couber. Categorias por plano do diretor:

| Plano do diretor | Categoria nova | Estado hoje |
|---|---|---|
| Entrada | `entrada_times` (times entrando, túnel, hino) | só `entrada` do técnico |
| Ampla atrás do lance | `lance_ampla` (jogo corrido neutro, loop) | só SPFC x Corinthians |
| Acompanhamento | `lance_acompanhamento` (progressão pelo meio) | falta |
| Close condução/drible | `lance_conducao`, `lance_drible` | falta (`lance_drible` na fila) |
| Lateral baixa | `lance_corrida_lateral`, `lance_cruzamento` | falta |
| Atrás do gol | `lance_finalizacao`, `lance_defesa` (goleiro voando) | falta (`lance_defesa`, `lance_gol_rede` na fila) |
| Replay | reaproveita finalização/defesa em câmera lenta | campo 3D |
| Reação do técnico | `tecnico`, `gol_favor/contra`, `quase`, `reclamacao`, `var`, `substituicao`, `encarada`, `confronto`, fins | SPFC completo; demais clubes só `tecnico` genérico (6 clubes) ou avatar |
| Torcida | `torcida_gol`, `torcida_tensa`, `torcida_festa` | na fila da outra sessão |
| Bola parada | `lance_falta`, `lance_penalti`, `lance_escanteio`, `lance_cabeca`, `lance_trave`, `lance_caneta`, `lance_carrinho`, `lance_angulo` | na fila da outra sessão |

Ordem sugerida quando o limite de vídeos renovar (27/12, 17h),
confirmando cada leva com o Ricardo: (1) fila já preparada —
técnicos genéricos dos próximos 6 clubes e resto do Técnico 1;
(2) planos de jogo neutros do São Paulo Futebol Clube
(`lance_ampla`, `lance_conducao`, `lance_drible`,
`lance_corrida_lateral`, `lance_cruzamento`, `lance_finalizacao`,
`lance_defesa`) a partir da folha do `lance_a_lance` aprovado, sem
identidade de adversário; (3) mesmos planos clube a clube, na
ordem dos genéricos; (4) torcida e bola parada. Cada clipe entra
no manifest com as travas acima e o diretor passa a usá-lo como
imagem principal do plano correspondente sem mudar código — só
registrar a categoria no mapa de planos quando ela existir.
