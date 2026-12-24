/**
 * Skills internas da NEXORA (nossa autoria, não copiadas de outros projetos).
 * Entram no prompt quando as palavras-chave casam e podem ser desativadas.
 */
import type { Skill } from "./skills.ts";

const GAME_SKILL_CONTENT = [
  "REGRA 1 (gênero primeiro): identifique o gênero do pedido e implemente APENAS as mecânicas daquele gênero.",
  "Nunca copie mecânicas de outro gênero: um jogo estilo Minecraft NÃO ganha arma, mira de tiro nem munição só porque o app tem uma skill de jogos.",
  "REGRA 2 (entrega completa): HTML/CSS/JS puro sem CDN; todos os arquivos referenciados existem (index.html, styles.css, game.js ou equivalentes).",
  "REGRA 3 (jogável de verdade): tela de início com botão Iniciar; estados menu | playing | gameover | won;",
  "loop com requestAnimationFrame e delta time limitado; canvas responsivo; controles explicados na tela;",
  "objetivo claro; HUD legível (id/class com 'score'/'pontos'/'vida'/'hp'); condição de fim e botão Reiniciar que zera o estado.",
  "REGRA 4 (robustez): declare funções antes de usar; listeners no window; preventDefault em Espaço/setas;",
  "sem imagens de outro domínio no canvas (impede inspeção de pixels); sem alert bloqueante; sem depender de rede.",
  "",
  "Mecânicas por gênero (escolha as do pedido, não as de outro):",
  "- Sandbox/blocos (Minecraft, Terraria): grade de blocos, mineração e colocação com clique, seleção de material/inventário, gravidade e colisão, mundo gerado por seed, crafting simples quando couber. Sem arma por padrão.",
  "- FPS/tiro (CS2, shooter): WASD, mira por mouse, tiro com cooldown e munição, inimigos, vida e dano, HUD de munição.",
  "- Plataforma (Mario): gravidade, salto, plataformas/colisão, moedas, inimigos, checkpoints e fim de fase.",
  "- Puzzle (Tetris, 2048, Sudoku, jogo da velha): regras discretas, validação de jogada, condição de vitória/derrota, níveis e pontuação.",
  "- Corrida: aceleração/freio/direção, pista e colisão, voltas ou tempo, placar e recorde.",
  "- RPG/aventura: personagem, atributos/inventário, NPCs e diálogo, progressão; combate só se o pedido pedir.",
  "- Estratégia/tabuleiro (xadrez, damas): turnos, movimentos legais, fim de partida e oponente simples ou 2 jogadores.",
  "- Simulação/gerenciamento: recursos, tempo, eventos e metas, sem combate a menos que seja pedido.",
  "",
  "Se o pedido misturar gêneros (ex.: 'Minecraft com zumbis'), combine só o que foi pedido.",
  "Entregue a melhor versão jogável e completa do gênero escolhido; no resumo, diga com honestidade o que ficou simplificado."
].join("\n");

export const BUILTIN_SKILLS: readonly Skill[] = [{
  name: "jogos",
  description: "Arquitetura e mecânicas por gênero para qualquer jogo em Canvas (sandbox, FPS, plataforma, puzzle, RPG...)",
  keywords: [
    "jogo", "jogos", "game", "minecraft", "terraria", "fps", "tiro", "shooter", "cs2",
    "plataforma", "puzzle", "tetris", "2048", "xadrez", "rpg", "corrida", "simulador",
    "roblox", "canvas", "inimigos", "blocos", "sandbox"
  ],
  content: GAME_SKILL_CONTENT,
  source: "interna://jogos",
  enabled: true,
  installedAt: 0
}];

export function isBuiltinSkill(name: string): boolean {
  return BUILTIN_SKILLS.some(skill => skill.name === name.toLowerCase());
}
