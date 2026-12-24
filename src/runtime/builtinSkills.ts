/**
 * Skills internas da NEXORA (nossa autoria, não copiadas de outros projetos).
 * Entram no prompt quando as palavras-chave casam e podem ser desativadas.
 */
import type { Skill } from "./skills.ts";

const GAME_SKILL_CONTENT = [
  "Entrega completa de jogo em HTML/CSS/JS puro, sem CDN nem dependências externas.",
  "Arquivos: index.html referencia styles.css e game.js; TODOS os arquivos referenciados precisam existir.",
  "index.html: <canvas id=\"game\">, HUD com id/class contendo 'score'/'pontos' e 'vida'/'hp', botão Iniciar e tela de fim com botão Reiniciar.",
  "game.js: estado explícito (menu | playing | gameover), loop com requestAnimationFrame e delta time limitado,",
  "controles WASD + setas para mover, mira por mouse, tiro por clique/Espaço com cooldown e munição,",
  "inimigos com spawn, vida e colisão, pontuação que aumenta ao acertar, fim de jogo ao perder todas as vidas, reinício que zera o estado.",
  "Declare todas as funções antes de usá-las; registre listeners de teclado/mouse no window; use preventDefault em Espaço.",
  "Nunca use imagens de outro domínio no canvas (isso impede a leitura de pixels no teste do app).",
  "CSS: canvas ocupa a área visível, HUD legível sobreposto, sem scroll indesejado.",
  "Verificação: sem erro de console, canvas com mais de uma cor, tela responde a WASD e clique, HUD atualiza."
].join("\n");

export const BUILTIN_SKILLS: readonly Skill[] = [{
  name: "jogos-fps",
  description: "Arquitetura e checklist de jogos/AFP jogáveis em Canvas (inclui FPS)",
  keywords: ["jogo", "jogos", "fps", "tiro", "shooter", "cs2", "game", "canvas", "inimigos"],
  content: GAME_SKILL_CONTENT,
  source: "interna://jogos-fps",
  enabled: true,
  installedAt: 0
}];

export function isBuiltinSkill(name: string): boolean {
  return BUILTIN_SKILLS.some(skill => skill.name === name.toLowerCase());
}
