import { useEffect, useRef, useState } from "react";
import { CircleHelp, CloudRain, Heart, Sparkles, Star, X, Zap } from "lucide-react";
import walkSide1Url from "../../assets/mascot/walk-side-1.png";
import walkSide2Url from "../../assets/mascot/walk-side-2.png";
import walkSide3Url from "../../assets/mascot/walk-side-3.png";
import walkSide4Url from "../../assets/mascot/walk-side-4.png";
import sit1Url from "../../assets/mascot/sit-r1-c2.png";
import sit2Url from "../../assets/mascot/sit-r2-c2.png";
import sit3Url from "../../assets/mascot/sit-r3-c2.png";
import sit4Url from "../../assets/mascot/sit-r4-c2.png";
import sit5Url from "../../assets/mascot/sit-r5-c2.png";
import sit6Url from "../../assets/mascot/sit-r6-c2.png";
import sit7Url from "../../assets/mascot/sit-r7-c2.png";
import exprConfusedUrl from "../../assets/mascot/expr-confused.png";
import exprCryingUrl from "../../assets/mascot/expr-crying.png";
import exprExcitedUrl from "../../assets/mascot/expr-excited.png";
import exprHappyUrl from "../../assets/mascot/expr-happy.png";
import exprSleepyUrl from "../../assets/mascot/expr-sleepy.png";
import exprSmugUrl from "../../assets/mascot/expr-smug.png";
import exprSurprisedUrl from "../../assets/mascot/expr-surprised.png";
import {
  clampMascotPoint,
  initialMascotPoint,
  mascotExpressionLabel,
  mascotExpressionSpeech,
  mascotExpressionSprite,
  mascotFigureSize,
  mascotSpeech,
  mascotStateLabel,
  nextMascotStep,
  type MascotExpression,
  type MascotFacing,
  type MascotPoint,
  type MascotState
} from "./mascot.ts";

/** Modelo atual (V2, estilo 2.5D): sentada na barrinha do chat. */
const IDLE_FRONT_URL = sit1Url;

/** Animação sentada (pack Sentada V2) — loop suave na barrinha. */
const SIT_FRAMES = [sit1Url, sit2Url, sit3Url, sit4Url, sit5Url, sit6Url, sit7Url];
const SIT_FRAME_MS = 420;

/** Frames do ciclo de caminhada lateral (passada/passagem), olhando para a esquerda. */
const WALK_SIDE_FRAMES = [walkSide1Url, walkSide2Url, walkSide3Url, walkSide4Url];
const WALK_FRAME_MS = 150;

/** Sprites de reação do pack de expressões (slug -> imagem). */
const EXPR_SRC: Record<string, string> = {
  happy: exprHappyUrl,
  excited: exprExcitedUrl,
  surprised: exprSurprisedUrl,
  confused: exprConfusedUrl,
  smug: exprSmugUrl,
  crying: exprCryingUrl,
  sleepy: exprSleepyUrl
};

/** Reações de corpo inteiro (pack V2): mesma silhueta do modelo que anda, sem zoom. */

/**
 * Avatar da NEXORA nas mensagens e no indicador de digitação.
 * Usa o PNG original do mascote; o enquadramento é só CSS.
 */
export function MascotAvatar({
  size = 27,
  alt = "Mascote da NEXORA",
  className = ""
}: {
  size?: number;
  alt?: string;
  className?: string;
}) {
  return (
    <img
      src={exprSmugUrl}
      alt={alt}
      width={size}
      height={size}
      className={`mascot-avatar${className ? ` ${className}` : ""}`}
      draggable={false}
    />
  );
}

function ExpressionFx({ expression }: { expression: MascotExpression }) {
  switch (expression) {
    case "happy":
      return (
        <span className="mascot-fx" aria-hidden="true">
          <Heart className="fx fx-a" size={14} fill="currentColor" />
          <Sparkles className="fx fx-b" size={12} />
        </span>
      );
    case "excited":
      return (
        <span className="mascot-fx" aria-hidden="true">
          <Star className="fx fx-a" size={14} fill="currentColor" />
          <Sparkles className="fx fx-b" size={13} />
          <Star className="fx fx-c" size={10} fill="currentColor" />
        </span>
      );
    case "curious":
      return (
        <span className="mascot-fx" aria-hidden="true">
          <CircleHelp className="fx fx-b" size={16} />
          <Sparkles className="fx fx-c" size={10} />
        </span>
      );
    case "focused":
      return (
        <span className="mascot-fx" aria-hidden="true">
          <Zap className="fx fx-a" size={14} fill="currentColor" />
          <Zap className="fx fx-b" size={11} fill="currentColor" />
        </span>
      );
    case "surprised":
      return (
        <span className="mascot-fx" aria-hidden="true">
          <span className="fx fx-a mascot-fx-text">!</span>
          <Sparkles className="fx fx-b" size={12} />
        </span>
      );
    case "worried":
      return (
        <span className="mascot-fx" aria-hidden="true">
          <span className="fx fx-a mascot-fx-drop" />
          <CloudRain className="fx fx-b" size={15} />
        </span>
      );
    case "sleepy":
      return (
        <span className="mascot-fx" aria-hidden="true">
          <span className="fx fx-b mascot-fx-text mascot-fx-zzz">Zzz</span>
        </span>
      );
    default:
      return null;
  }
}

function viewportSnapshot() {
  const width = typeof window !== "undefined" && window.innerWidth ? window.innerWidth : 1024;
  const height = typeof window !== "undefined" && window.innerHeight ? window.innerHeight : 768;
  return { width, height };
}

function reducedMotionPreferred(): boolean {
  try {
    return typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  } catch {
    return false;
  }
}

/**
 * Centro Y para ela andar EM CIMA da barrinha do chat (pés na borda superior
 * do compositor). Sem compositor montado, encosta no fundo da tela.
 */
function mascotFloorY(figureSize: number): number {
  const half = figureSize * 0.9;
  try {
    const el = document.querySelector(".composer");
    if (el) {
      const top = el.getBoundingClientRect().top;
      if (top > half + 40) return top - half + 2;
    }
  } catch { /* compositor indisponível: usa o fundo da tela */ }
  const h = typeof window !== "undefined" && window.innerHeight ? window.innerHeight : 768;
  return h - half - 4;
}

interface Motion {
  from: MascotPoint;
  to: MascotPoint;
  start: number;
  durationMs: number;
  facing: MascotFacing;
}

function interpolateMotion(motion: Motion, now = Date.now()): MascotPoint {
  const t = motion.durationMs > 0
    ? Math.min(1, Math.max(0, (now - motion.start) / motion.durationMs))
    : 1;
  return {
    x: motion.from.x + (motion.to.x - motion.from.x) * t,
    y: motion.from.y + (motion.to.y - motion.from.y) * t
  };
}

/**
 * Mascote flutuante controlada pela NEXORA:
 * - anda pela tela quando está ociosa e calma (respeita prefers-reduced-motion);
 * - para e muda a expressão conforme o turno, o erro, o texto e reações;
 * - clique nela para uma reação feliz; botão no balão/topbar esconde.
 */
export function NexoraMascot({
  state,
  expression,
  visible,
  speech,
  onHide,
  onBoop
}: {
  state: MascotState;
  expression: MascotExpression;
  visible: boolean;
  speech?: string;
  onHide: () => void;
  onBoop?: () => void;
}) {
  const [reducedMotion] = useState(reducedMotionPreferred);
  const [view, setView] = useState(viewportSnapshot);
  const [position, setPosition] = useState(() => {
    const size0 = mascotFigureSize(viewportSnapshot().width);
    const start = initialMascotPoint({ ...viewportSnapshot(), figureSize: size0, floorY: mascotFloorY(size0) });
    return {
      x: start.x, y: start.y, durationMs: 0,
      facing: "left" as MascotFacing,
      flip: false
    };
  });

  const pointRef = useRef<MascotPoint>({ x: position.x, y: position.y });
  const motionRef = useRef<Motion | null>(null);
  const timerRef = useRef<number | null>(null);
  // Modo sentado: fica parada na barrinha do chat (animações vêm do pack do usuário).
  const walking = false;
  void reducedMotion;
  const [walkFrame, setWalkFrame] = useState(0);
  const [sitFrame, setSitFrame] = useState(0);
  // `stepping` = de fato se movendo (não é a pausa entre passos): fora do
  // passo, as pernas congelam na pose de passagem em vez de ciclar paradas.
  const [stepping, setStepping] = useState(false);
  const stepTimerRef = useRef<number | null>(null);

  // Ciclo de caminhada: avança os frames somente durante o passo.
  useEffect(() => {
    if (!walking || !stepping) return;
    const id = window.setInterval(
      () => setWalkFrame(current => (current + 1) % WALK_SIDE_FRAMES.length),
      WALK_FRAME_MS
    );
    return () => window.clearInterval(id);
  }, [walking, stepping]);

  // Animação sentada (pack V2): loop suave enquanto está parada na barrinha.
  useEffect(() => {
    if (!visible || walking) return;
    const id = window.setInterval(
      () => setSitFrame(current => (current + 1) % SIT_FRAMES.length),
      SIT_FRAME_MS
    );
    return () => window.clearInterval(id);
  }, [visible, walking]);

  useEffect(() => {
    const onResize = () => {
      const width = typeof window !== "undefined" && window.innerWidth ? window.innerWidth : 1024;
      const height = typeof window !== "undefined" && window.innerHeight ? window.innerHeight : 768;
      setView(previous => (previous.width === width && previous.height === height ? previous : { width, height }));
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Ao redimensionar, interrompe a caminhada no ponto atual e mantém dentro da tela.
  useEffect(() => {
    const motion = motionRef.current;
    const raw = motion ? interpolateMotion(motion) : pointRef.current;
    motionRef.current = null;
    const sizeNow = mascotFigureSize(view.width);
    const clamped = clampMascotPoint(raw, {
      width: view.width,
      height: view.height,
      figureSize: sizeNow,
      floorY: mascotFloorY(sizeNow)
    });
    pointRef.current = clamped;
    setPosition(previous => ({
      ...previous,
      x: clamped.x,
      y: clamped.y,
      durationMs: 0
    }));
  }, [view.width, view.height, visible]);

  useEffect(() => {
    let cancelled = false;
    const clearTimer = () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
    const clearStepTimer = () => {
      if (stepTimerRef.current !== null) {
        window.clearTimeout(stepTimerRef.current);
        stepTimerRef.current = null;
      }
    };

    if (!walking) {
      clearTimer();
      clearStepTimer();
      setStepping(false);
      const motion = motionRef.current;
      if (motion) {
        const point = interpolateMotion(motion);
        motionRef.current = null;
        pointRef.current = point;
        setPosition(previous => ({ ...previous, x: point.x, y: point.y, durationMs: 0 }));
      }
      return () => { cancelled = true; clearTimer(); clearStepTimer(); };
    }

    const scheduleStep = (delay: number) => {
      if (cancelled) return;
      timerRef.current = window.setTimeout(() => {
        if (cancelled) return;
        const currentView = viewportSnapshot();
        const figureSize = mascotFigureSize(currentView.width);
        const from = pointRef.current;
        const step = nextMascotStep(from, { ...currentView, figureSize, floorY: mascotFloorY(figureSize) });
        const motion: Motion = {
          from,
          to: { x: step.x, y: step.y },
          start: Date.now(),
          durationMs: step.durationMs,
          facing: step.facing
        };
        motionRef.current = motion;
        pointRef.current = motion.to;
        setPosition({
          x: step.x,
          y: step.y,
          durationMs: step.durationMs,
          facing: step.facing,
          flip: step.direction === "right"
        });
        setStepping(true);
        clearStepTimer();
        stepTimerRef.current = window.setTimeout(() => {
          stepTimerRef.current = null;
          if (!cancelled) setStepping(false);
        }, step.durationMs);
        scheduleStep(step.durationMs + 1500 + Math.floor(Math.random() * 1700));
      }, delay);
    };

    scheduleStep(1000);
    return () => {
      cancelled = true;
      clearTimer();
      clearStepTimer();
      setStepping(false);
    };
  }, [walking, view.width, view.height]);

  if (!visible) return null;

  // Speech vazio = sem balão (ociosa/calma só anda pela barrinha).
  const text = speech === undefined
    ? (mascotExpressionSpeech(expression, state) || mascotSpeech(state))
    : speech.trim();
  // V2 corpo inteiro: andando = frames laterais (espelha para a direita);
  // parada = reação frontal do pack V2 (mesma silhueta, sem zoom).
  const flipRight = walking && position.flip;
  const exprSprite = walking ? null : mascotExpressionSprite(expression);
  const figureSrc = walking
    ? WALK_SIDE_FRAMES[stepping ? walkFrame % WALK_SIDE_FRAMES.length : 1]
    : exprSprite
      ? EXPR_SRC[exprSprite]
      : SIT_FRAMES[sitFrame % SIT_FRAMES.length];

  return (
    <aside
      className={`mascot-float mascot-${state}${walking ? " walking" : ""}${stepping ? " stepping" : ""}${flipRight ? " flip-right" : ""}`}
      data-state={state}
      data-expression={expression}
      data-expression-sprite={exprSprite ?? ""}
      data-model="v2"
      data-walk-frame={walking ? String(walkFrame) : "-1"}
      data-stepping={stepping ? "true" : "false"}
      data-walking={walking ? "true" : "false"}
      style={{
        left: `${position.x}px`,
        top: `${position.y}px`,
        transitionDuration: `${position.durationMs}ms`
      }}
      aria-label={`Mascote da NEXORA (${mascotExpressionLabel(expression)}, ${mascotStateLabel(state)})`}
    >
      {text ? (
        <div className="mascot-bubble" role="status" aria-live="polite">
          <span className="mascot-bubble-text">{text}</span>
          <button
            type="button"
            className="mascot-hide"
            onClick={onHide}
            aria-label="Esconder mascote"
            title="Esconder mascote"
          >
            <X size={11} />
          </button>
        </div>
      ) : null}
      <button
        type="button"
        className="mascot-figure"
        onClick={onBoop}
        aria-label="Mascote da NEXORA — clique para interagir"
        title="Clique na mascote"
      >
        <span className="mascot-shadow" aria-hidden="true" />
        <img src={figureSrc} alt="" draggable={false} />
        <span className="mascot-blush" aria-hidden="true" />
        <ExpressionFx expression={expression} />
      </button>
    </aside>
  );
}
