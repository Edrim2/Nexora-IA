/**
 * Corte inteligente de texto: mantém o começo (contexto) e o fim (erro/resultado),
 * que costumam ser as partes úteis, em vez de só cortar o final.
 */
export function smartClip(text: string, max: number, marker = "\n…(cortado)…\n"): string {
  const value = text ?? "";
  if (value.length <= max) return value;
  if (max <= marker.length + 2) return value.slice(0, max);

  const available = max - marker.length;
  const head = Math.ceil(available * 0.7);
  const tail = available - head;
  return value.slice(0, head) + marker + (tail > 0 ? value.slice(-tail) : "");
}
