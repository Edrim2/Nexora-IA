/**
 * Limpa a resposta do modelo sem destruir código.
 *
 * Blocos ``` são preservados (vão virar <pre> na tela); fora deles remove
 * apenas marcações leves (títulos, negrito, itálico). Crases inline ficam.
 */
export function normalizeAssistantText(text: string): string {
  const parts = text.split(/(```[a-zA-Z0-9+#.-]*\n?[\s\S]*?(?:```|$))/g);

  return parts
    .map((part, index) => {
      if (part.startsWith("```")) return part;
      // Segmento de texto normal (índice par), mas garante que só tratamos texto.
      if (index % 2 === 1) return part;
      return part
        .replace(/^\s{0,3}#{1,6}\s*/gm, "")
        .replace(/\*\*([^*\n]+)\*\*/g, "$1")
        .replace(/__([^_\n]+)__/g, "$1")
        .replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?;:]|$)/g, "$1$2")
        .replace(/(^|\s)_([^_\n]+)_(?=[\s).,!?;:]|$)/g, "$1$2");
    })
    .join("")
    .replace(/\n{4,}/g, "\n\n\n")
    .trim();
}
