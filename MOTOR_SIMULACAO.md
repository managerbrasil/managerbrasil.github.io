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
