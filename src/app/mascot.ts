/**
 * Estado, expressões, fala e navegação do mascote da NEXORA.
 * Módulo puro (sem React/DOM) para ser testado em Node.
 */
export const MASCOT_STORAGE_KEY = "nexora.mascot.visible.v1";
export const MASCOT_SLEEP_AFTER_MS = 75_000;

export type MascotState = "idle" | "thinking" | "responding";
export type MascotExpression =
  | "calm"
  | "happy"
  | "curious"
  | "focused"
  | "surprised"
  | "excited"
  | "worried"
  | "sleepy";

export type MascotFacing = "left" | "right";

/** Direção do passo de caminhada (eixo dominante do deslocamento). */
export type MascotDirection = "left" | "right" | "up" | "down";

/** Vista do sprite conforme a direção (frente/3-4/lado/costas do pack). */
export type MascotView = "front" | "three-quarter" | "side" | "back";

export interface MascotStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface MascotTurn {
  loading: boolean;
  streamingText?: string | null;
}

export interface MascotExpressionContext {
  loading: boolean;
  streamingText?: string | null;
  error?: boolean;
  userText?: string;
  reaction?: MascotExpression | null;
  idleForMs?: number;
}

export interface MascotPoint {
  x: number;
  y: number;
}

export interface MascotViewport {
  width: number;
  height: number;
  figureSize?: number;
  /** Centro Y (px) quando a mascote anda sobre a barrinha do chat; sem isso, ela vagueia pela área segura. */
  floorY?: number;
}

export interface MascotBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export interface MascotStep extends MascotPoint {
  durationMs: number;
  facing: MascotFacing;
  direction: MascotDirection;
}

/** Ociosa quando não há turno; pensando antes do 1º token; respondendo enquanto o texto chega. */
export function deriveMascotState(turn: MascotTurn): MascotState {
  if (!turn.loading) return "idle";
  return typeof turn.streamingText === "string" && turn.streamingText.trim().length > 0
    ? "responding"
    : "thinking";
}

export function mascotStateLabel(state: MascotState): string {
  if (state === "thinking") return "pensando";
  if (state === "responding") return "respondendo";
  return "ociosa";
}

/** Balão de fala curto, sempre coerente com o estado atual. */
export function mascotSpeech(
  state: MascotState,
  context: { hasMessages?: boolean; error?: boolean } = {}
): string {
  if (state === "thinking") return "Deixa eu pensar…";
  if (state === "responding") return "Escrevendo a resposta…";
  if (context.error) return "Algo não deu certo. Quer tentar de novo?";
  return context.hasMessages
    ? "Estou por aqui. Precisa de mais alguma coisa?"
    : "Oi! Eu sou a NEXORA. Como posso ajudar?";
}

function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

const WORRIED_RE = /\b(nao consegui|nao deu certo|deu errado|falhei|falhou|impossivel|sem resultado|sem resposta|triste|medo|preocupad[oa]|socorro|urgente|perigo|could not|couldn't|failed)\b/;
const EXCITED_RE = /\b(imagem|imagens|desenho|arte|design|logo|criar|crie|gerar|gerei|vamos nessa|bora|uhu+|eba+|incrivel|consegui|deu certo|sucesso|parabens|comemorar|festa|awesome|amazing|let's go)\b/;
const FOCUSED_RE = /\b(codigo|code|bug|debug|teste|testar|funcao|function|corrig[ae]?|erro|error|stack|traceback|terminal|compil\w*|script|python|javascript|typescript|react|api|program\w*|refator\w*|logica|algoritmo|fix|build)\b/;
const SURPRISED_RE = /\b(uau|wow|nossa|serio|jura|caramba|eita|opa|inesperado|surpres[ao])\b/;
const HAPPY_RE = /\b(oi+|ola|hello|hi|hey|bom dia|boa tarde|boa noite|obrigad[oa]|valeu|grat[oa]|thank(s|\s+you)?|legal|gostei|amei|adorei|haha+|kkk+|rsrs+|lol|top|otimo|perfeito|show|que bom|tudo bem|como vai|abraco|beijo|saudade|cool|nice|great)\b/;
const CURIOUS_RE = /\?|\b(como|por que|porque|o que|quem|quando|onde|qual|sera|duvida|explica|explique|pesquis\w*|busca\w*|procura\w*|me conta|curios\w*|how|what|why|where|when|who)\b/;

/** Traduz o texto (do usuário ou da NEXORA) em uma expressão; null quando é neutro. */
export function inferMascotExpression(text: string | undefined | null): MascotExpression | null {
  const clean = normalizeText(text ?? "").trim();
  if (!clean) return null;
  if (WORRIED_RE.test(clean)) return "worried";
  if (EXCITED_RE.test(clean)) return "excited";
  if (FOCUSED_RE.test(clean)) return "focused";
  if (SURPRISED_RE.test(clean)) return "surprised";
  if (HAPPY_RE.test(clean)) return "happy";
  if (CURIOUS_RE.test(clean)) return "curious";
  return null;
}

/** Expressão atual da mascote: erro > turno em andamento > reação explícita > sono > calma. */
export function deriveMascotExpression(ctx: MascotExpressionContext): MascotExpression {
  if (ctx.error) return "worried";
  if (ctx.loading) {
    return (
      inferMascotExpression(ctx.userText ?? "") ??
      (typeof ctx.streamingText === "string" && ctx.streamingText.trim().length > 0
        ? "focused"
        : "curious")
    );
  }
  if (ctx.reaction) return ctx.reaction;
  if ((ctx.idleForMs ?? 0) >= MASCOT_SLEEP_AFTER_MS) return "sleepy";
  return "calm";
}

export function mascotExpressionLabel(expression: MascotExpression): string {
  switch (expression) {
    case "happy": return "feliz";
    case "curious": return "curiosa";
    case "focused": return "focada";
    case "surprised": return "surpresa";
    case "excited": return "empolgada";
    case "worried": return "preocupada";
    case "sleepy": return "dormindo";
    default: return "calma";
  }
}

/** Fala curta por expressão; null na calma (usa a fala padrão de estado). */
export function mascotExpressionSpeech(
  expression: MascotExpression,
  state: MascotState = "idle"
): string | null {
  switch (expression) {
    case "happy":
      return state === "thinking"
        ? "Adorei! Já estou cuidando disso."
        : "Eba! Fico feliz em ajudar!";
    case "curious":
      return state === "thinking"
        ? "Hmm… deixa eu pensar."
        : "Hmm… interessante!";
    case "focused":
      return state === "responding"
        ? "Foco total escrevendo a resposta."
        : "Foco total agora.";
    case "excited":
      return state === "responding"
        ? "Uhuu! Olha a resposta chegando!"
        : "Uhuu! Vamos nessa!";
    case "surprised":
      return "Opa! Não esperava isso!";
    case "worried":
      return "Ih… vamos resolver isso juntos.";
    case "sleepy":
      return "Zzz… só um cochilo…";
    default:
      return null;
  }
}

function defaultStore(): MascotStore | null {
  try {
    if (typeof localStorage !== "undefined") return localStorage;
  } catch { /* armazenamento bloqueado */ }
  return null;
}

/** Visível por padrão; só esconde se o usuário pediu explicitamente. */
export function loadMascotVisible(store?: MascotStore | null): boolean {
  try {
    const target = store === undefined ? defaultStore() : store;
    const raw = target?.getItem(MASCOT_STORAGE_KEY);
    return raw !== "0" && raw !== "false";
  } catch {
    return true;
  }
}

export function saveMascotVisible(visible: boolean, store?: MascotStore | null): void {
  try {
    const target = store === undefined ? defaultStore() : store;
    target?.setItem(MASCOT_STORAGE_KEY, visible ? "1" : "0");
  } catch { /* armazenamento cheio/bloqueado: preferência só nesta sessão */ }
}

/** Tamanho visual da mascote em px (pequena, andando em cima da barrinha do chat). */
export function mascotFigureSize(viewportWidth: number): number {
  if (viewportWidth <= 680) return 56;
  if (viewportWidth <= 1180) return 64;
  return 72;
}

/** Área onde a mascote pode andar sem cobrir a barra superior, o compositor ou sair da tela. */
export function mascotBounds(viewport: MascotViewport): MascotBounds {
  const width = Math.max(220, viewport.width);
  const height = Math.max(260, viewport.height);
  const compact = width <= 680;
  const size = viewport.figureSize ?? mascotFigureSize(width);
  const half = size / 2;
  const side = compact ? 82 : 104;
  const top = Math.max(compact ? 160 : 176, half + 64);
  const bottomReserve = compact ? 138 : 150;
  const minX = Math.min(side, width / 2);
  const maxX = Math.max(minX, width - side);
  if (typeof viewport.floorY === "number" && Number.isFinite(viewport.floorY)) {
    // Andando sobre a barrinha: Y fixo (pés na linha do compositor), só varia o X.
    const y = Math.min(height - 24, Math.max(24, viewport.floorY));
    return { minX, maxX, minY: y, maxY: y };
  }
  const maxYLimit = height - bottomReserve - half;
  const minY = Math.min(top, Math.max(24, maxYLimit));
  const maxY = Math.max(minY, maxYLimit);
  return { minX, maxX, minY, maxY };
}

export function clampMascotPoint(point: MascotPoint, viewport: MascotViewport): MascotPoint {
  const bounds = mascotBounds(viewport);
  return {
    x: Math.min(bounds.maxX, Math.max(bounds.minX, point.x)),
    y: Math.min(bounds.maxY, Math.max(bounds.minY, point.y))
  };
}

/** Ponto inicial: canto inferior direito da área segura. */
export function initialMascotPoint(viewport: MascotViewport): MascotPoint {
  const bounds = mascotBounds(viewport);
  return { x: bounds.maxX, y: bounds.maxY };
}

/** Próximo destino de caminhada dentro dos limites da tela. */
export function nextMascotStep(
  current: MascotPoint,
  viewport: MascotViewport,
  rng: () => number = Math.random
): MascotStep {
  const bounds = mascotBounds(viewport);
  const rangeX = bounds.maxX - bounds.minX;
  const rangeY = bounds.maxY - bounds.minY;
  const wantedDistance = Math.min(140, Math.max(36, Math.min(rangeX, rangeY) * 0.35));

  let target: MascotPoint = { x: bounds.minX, y: bounds.minY };
  for (let attempt = 0; attempt < 6; attempt++) {
    target = {
      x: bounds.minX + rng() * rangeX,
      y: bounds.minY + rng() * rangeY
    };
    if (Math.hypot(target.x - current.x, target.y - current.y) >= wantedDistance) break;
  }

  const dx = target.x - current.x;
  const dy = target.y - current.y;
  const distance = Math.hypot(dx, dy);
  const durationMs = Math.round(Math.min(6500, Math.max(1200, (distance / 85) * 1000)));
  const facing: MascotFacing = dx < 0 ? "left" : "right";
  const direction: MascotDirection = Math.abs(dx) >= Math.abs(dy)
    ? (dx < 0 ? "left" : "right")
    : (dy < 0 ? "up" : "down");
  return { x: target.x, y: target.y, durationMs, facing, direction };
}

/** Vista do pack para cada direção de caminhada. */
export function mascotViewForDirection(direction: MascotDirection): MascotView {
  if (direction === "left" || direction === "right") return "side";
  return direction === "up" ? "back" : "front";
}

/** Slug do sprite de reação (pack de expressões) para cada expressão; null = vista frontal. */
export function mascotExpressionSprite(expression: MascotExpression): string | null {
  switch (expression) {
    case "happy": return "happy";
    case "excited": return "excited";
    case "surprised": return "surprised";
    case "curious": return "confused";
    case "focused": return "smug";
    case "worried": return "crying";
    case "sleepy": return "sleepy";
    default: return null;
  }
}
