import { useEffect, useRef, useState } from "react";
import { CircleHelp, CloudRain, Heart, Sparkles, Star, X, Zap } from "lucide-react";
import mascotUrl from "../../assets/a_high_resolution_transparent_background_png_sti.png";
import backUrl from "../../assets/mascot/back.png";
import frontUrl from "../../assets/mascot/front.png";
import sideUrl from "../../assets/mascot/side.png";
import threeQuarterUrl from "../../assets/mascot/three-quarter.png";
import {
  clampMascotPoint,
  initialMascotPoint,
  mascotExpressionLabel,
  mascotExpressionSpeech,
  mascotFigureSize,
  mascotSpeech,
  mascotStateLabel,
  mascotViewForDirection,
  nextMascotStep,
  type MascotExpression,
  type MascotFacing,
  type MascotPoint,
  type MascotState,
  type MascotView
} from "./mascot.ts";

const VIEW_SRC: Record<MascotView, string> = {
  front: frontUrl,
  "three-quarter": threeQuarterUrl,
  side: sideUrl,
  back: backUrl
};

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
      src={mascotUrl}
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
          <Heart className="fx fx-a" size={13} fill="currentColor" />
          <Sparkles className="fx fx-b" size={11} />
        </span>
      );
    case "excited":
      return (
        <span className="mascot-fx" aria-hidden="true">
          <Star className="fx fx-a" size={13} fill="currentColor" />
          <Sparkles className="fx fx-b" size={12} />
          <Star className="fx fx-c" size={9} fill="currentColor" />
        </span>
      );
    case "curious":
      return (
        <span className="mascot-fx" aria-hidden="true">
          <CircleHelp className="fx fx-b" size={15} />
          <Sparkles className="fx fx-c" size={9} />
        </span>
      );
    case "focused":
      return (
        <span className="mascot-fx" aria-hidden="true">
          <Zap className="fx fx-a" size={13} fill="currentColor" />
          <Zap className="fx fx-b" size={10} fill="currentColor" />
        </span>
      );
    case "surprised":
      return (
        <span className="mascot-fx" aria-hidden="true">
          <span className="fx fx-a mascot-fx-text">!</span>
          <Sparkles className="fx fx-b" size={11} />
        </span>
      );
    case "worried":
      return (
        <span className="mascot-fx" aria-hidden="true">
          <span className="fx fx-a mascot-fx-drop" />
          <CloudRain className="fx fx-b" size={14} />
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
    const start = initialMascotPoint({ ...viewportSnapshot(), figureSize: mascotFigureSize(viewportSnapshot().width) });
    return {
      x: start.x, y: start.y, durationMs: 0,
      facing: "left" as MascotFacing,
      view: "front" as MascotView,
      flip: false
    };
  });

  const pointRef = useRef<MascotPoint>({ x: position.x, y: position.y });
  const motionRef = useRef<Motion | null>(null);
  const timerRef = useRef<number | null>(null);
  const walking = state === "idle" && expression === "calm" && !reducedMotion && visible;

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
    const clamped = clampMascotPoint(raw, {
      width: view.width,
      height: view.height,
      figureSize: mascotFigureSize(view.width)
    });
    pointRef.current = clamped;
    setPosition(previous => ({
      ...previous,
      x: clamped.x,
      y: clamped.y,
      durationMs: 0
    }));
  }, [view.width, view.height]);

  useEffect(() => {
    let cancelled = false;
    const clearTimer = () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };

    if (!walking) {
      clearTimer();
      const motion = motionRef.current;
      if (motion) {
        const point = interpolateMotion(motion);
        motionRef.current = null;
        pointRef.current = point;
        setPosition(previous => ({ ...previous, x: point.x, y: point.y, durationMs: 0 }));
      }
      return () => { cancelled = true; clearTimer(); };
    }

    const scheduleStep = (delay: number) => {
      if (cancelled) return;
      timerRef.current = window.setTimeout(() => {
        if (cancelled) return;
        const currentView = viewportSnapshot();
        const figureSize = mascotFigureSize(currentView.width);
        const from = pointRef.current;
        const step = nextMascotStep(from, { ...currentView, figureSize });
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
          view: mascotViewForDirection(step.direction),
          flip: step.direction === "right"
        });
        scheduleStep(step.durationMs + 1500 + Math.floor(Math.random() * 1700));
      }, delay);
    };

    scheduleStep(1000);
    return () => {
      cancelled = true;
      clearTimer();
    };
  }, [walking, view.width, view.height]);

  if (!visible) return null;

  const text = speech?.trim() || mascotExpressionSpeech(expression, state) || mascotSpeech(state);
  // Andando: sprite da direção do passo. Parada/pensando: vista frontal do pack.
  const shownView: MascotView = walking ? position.view : "front";
  const flipRight = walking && shownView === "side" && position.flip;

  return (
    <aside
      className={`mascot-float mascot-${state}${walking ? " walking" : ""}${flipRight ? " flip-right" : ""}`}
      data-state={state}
      data-expression={expression}
      data-view={shownView}
      data-walking={walking ? "true" : "false"}
      style={{
        left: `${position.x}px`,
        top: `${position.y}px`,
        transitionDuration: `${position.durationMs}ms`
      }}
      aria-label={`Mascote da NEXORA (${mascotExpressionLabel(expression)}, ${mascotStateLabel(state)})`}
    >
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
      <button
        type="button"
        className="mascot-figure"
        onClick={onBoop}
        aria-label="Mascote da NEXORA — clique para interagir"
        title="Clique na mascote"
      >
        <span className="mascot-shadow" aria-hidden="true" />
        <img src={VIEW_SRC[shownView]} alt="" draggable={false} />
        <span className="mascot-blush" aria-hidden="true" />
        <ExpressionFx expression={expression} />
      </button>
    </aside>
  );
}
