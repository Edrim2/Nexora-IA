import { X } from "lucide-react";
import mascotUrl from "../../assets/a_high_resolution_transparent_background_png_sti.png";
import { mascotSpeech, mascotStateLabel, type MascotState } from "./mascot.ts";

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

/**
 * Mascote flutuante com estados (ociosa, pensando, respondendo) e balão curto.
 * Pode ser escondido pelo botão do balão ou pelo botão da barra superior.
 */
export function NexoraMascot({
  state,
  visible,
  speech,
  onHide
}: {
  state: MascotState;
  visible: boolean;
  speech?: string;
  onHide: () => void;
}) {
  if (!visible) return null;
  const text = speech?.trim() || mascotSpeech(state);
  return (
    <aside
      className={`mascot-float mascot-${state}`}
      data-state={state}
      aria-label={`Mascote da NEXORA (${mascotStateLabel(state)})`}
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
      <div className="mascot-figure">
        <img src={mascotUrl} alt="Mascote da NEXORA" draggable={false} />
      </div>
    </aside>
  );
}
