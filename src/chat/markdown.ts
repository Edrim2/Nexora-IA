/**
 * Remove marcações de markdown que o modelo insiste em usar, para a tela mostrar texto limpo.
 * Não tenta reformatar: só tira os símbolos. Código entre crases vira texto simples.
 */
export function stripMarkdown(text: string): string {
  return text
    .replace(/```[a-zA-Z0-9]*\n?/g, "")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s*/gm, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?;:]|$)/g, "$1$2")
    .replace(/(^|\s)_([^_\n]+)_(?=[\s).,!?;:]|$)/g, "$1$2")
    .replace(/^\s*[*+]\s+/gm, "- ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
