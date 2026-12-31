/**
 * Checklist de completude por tipo de pedido.
 *
 * O problema visto em campo: a IA entrega a "casca" de um jogo (tabuleiro
 * desenhado + clique que move qualquer peça) e dá a tarefa por concluída.
 * Estas regras descrevem, em português direto, o que torna a entrega
 * realmente funcional. São injetadas no prompt do programador e do revisor.
 *
 * Puro e testável: sem IA, sem DOM, sem filesystem.
 */

export type ProjectGenre = "board" | "game" | "app" | "site" | "generic";

const BOARD_PATTERN = /(xadrez|chess|damas|checkers|jogo da velha|tic[- ]?tac|tabuleiro|gam[aã]o|domin[oó]|baralho|cartas|uno|palavras cruzadas|forca)/i;
const GAME_PATTERN = /(\bjogo\b|\bgame\b|jogar|player|jogador|inimigo|obst[aá]culo|pontua[cç][aã]o|fase|n[ií]vel|game over|canvas|teclado|wasd)/i;
const SITE_PATTERN = /(site|website|p[aá]gina|landing|portf[oó]lio|blog|loja|card[aá]pio|institucional|dashboard\s+web)/i;
const APP_PATTERN = /(app|aplicativo|sistema|cadastro|lista|tarefas?|\btodo\b|dashboard|crud|gerenciador|calculadora|formul[aá]rio|ferramenta|conversor|agenda|notas|clima|tempo)/i;

export function detectGenre(goal: string): ProjectGenre {
  const text = (goal ?? "").trim();
  if (!text) return "generic";
  // Jogos de tabuleiro/cartas primeiro: a palavra "jogo" sozinha cairia em game.
  if (BOARD_PATTERN.test(text)) return "board";
  if (GAME_PATTERN.test(text)) return "game";
  if (SITE_PATTERN.test(text)) return "site";
  if (APP_PATTERN.test(text)) return "app";
  return "generic";
}

const ENGINEERING_ITEMS = [
  "Todos os arquivos referenciados pelo HTML (CSS/JS) existem e são carregados.",
  "Nenhum placeholder, TODO, código cortado no meio ou função vazia: o fluxo principal funciona de verdade.",
  "A interface é responsiva e cabe na tela de um celular (tabuleiro/área do jogo com tamanho relativo, não fixo em pixels grandes).",
  "Não depende de CDN ou rede externa: HTML/CSS/JS puro funcionando offline no preview do app.",
  "Há uma forma clara de reiniciar/recomeçar e o estado inicial é renderizado corretamente."
];

const CHECKLISTS: Record<Exclude<ProjectGenre, "generic">, string[]> = {
  board: [
    "As regras completas do jogo foram implementadas para TODAS as peças (não apenas mover a peça clicada para qualquer casa).",
    "Controle de turno: só o jogador da vez pode mover suas peças, com troca automática de turno após uma jogada válida.",
    "Movimentos legais são validados (direção, captura, bloqueio por peça no caminho, peças que não podem se mover).",
    "Captura e remoção da peça capturada funcionam; não é possível capturar a própria peça nem o próprio rei.",
    "Condições de fim implementadas: xeque, xeque-mate e empate (afogamento) no xadrez; vitória/empate nas damas/jogo da velha/etc., com mensagem de resultado.",
    "Movimentos especiais do jogo quando aplicáveis (roque, captura en passant e promoção de peão no xadrez; coroação nas damas).",
    "O clique/seleção destaca as jogadas legais e impede jogadas ilegais; clique na mesma casa não apaga a peça.",
    "Histórico ou indicador de turno e botão de novo jogo."
  ],
  game: [
    "Tela/estado inicial com título e instruções ou botão de começar.",
    "Controles reais funcionando (teclado/toque) e resposta imediata do jogador.",
    "Objetivo e mecânica principal implementados (não só o cenário desenhado).",
    "Inimigos/obstáculos/desafios com comportamento próprio, quando o gênero pede.",
    "Pontuação, vidas ou progresso visíveis.",
    "Condição de game over/vitória e tela de fim com botão de reiniciar.",
    "Loop do jogo (atualização + renderização) funcionando sem travar."
  ],
  app: [
    "O fluxo principal do usuário funciona ponta a ponta (criar → ver → editar → remover, ou equivalente).",
    "Os dados persistem (localStorage no frontend puro) e reaparecem ao reabrir.",
    "Validação de entrada com mensagens claras e estados vazios tratados.",
    "Botões e ações têm efeito real; nenhum controle fica sem função.",
    "Lista/tabela/cards renderizam os dados e refletem atualizações."
  ],
  site: [
    "Navegação entre seções/links funcionando, sem âncoras ou páginas mortas.",
    "Conteúdo real e coerente com o pedido (não texto genérico de exemplo).",
    "Layout responsivo (menu e grades adaptáveis ao celular).",
    "Formulários, se existirem, validam e dão retorno; imagens/recursos locais ou inline."
  ]
};

/** Itens obrigatórios para um objetivo, incluindo engenharia geral. */
export function completenessChecklist(goal: string): string[] {
  const genre = detectGenre(goal);
  const specific = genre === "generic"
    ? [
        "O que foi pedido está implementado por completo, não apenas a interface.",
        "O fluxo principal funciona do início ao fim sem erros no console."
      ]
    : CHECKLISTS[genre];

  // Itens específicos primeiro; engenharia geral completa o conjunto.
  return [...specific, ...ENGINEERING_ITEMS];
}

/** Bloco de texto pronto para colar em prompts de programador/revisor. */
export function formatCompletenessChecklist(goal: string): string {
  const items = completenessChecklist(goal);
  const genre = detectGenre(goal);
  const title = genre === "generic"
    ? "Checklist de conclusão"
    : `Checklist de conclusão (${genre === "board" ? "jogo de tabuleiro/cartas" : genre})`;
  return [
    title + " — implemente e verifique TODOS os itens antes de concluir:",
    ...items.map((item, index) => `${index + 1}. ${item}`)
  ].join("\n");
}
