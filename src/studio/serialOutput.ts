/**
 * Leitura da saída do console serial do Linux embutido.
 *
 * O terminal quebra linhas longas (80 colunas), então o marcador de fim de
 * comando pode aparecer partido entre duas linhas. Estas funções são puras
 * para poderem ser testadas sem navegador.
 */

/** Regex do marcador tolerando quebras de linha inseridas pelo terminal. */
export function markerPattern(marker: string): RegExp {
  const escapedChars = marker
    .split("")
    .map(ch => ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(`${escapedChars.join("\\r?\\n?")}_(\\d+)`);
}

/**
 * Remove o eco do comando enviado (que pode estar quebrado em várias linhas).
 * Se o texto não começar com o comando, devolve como está.
 */
export function stripCommandEcho(text: string, sent: string): string {
  let i = 0;
  let j = 0;

  while (i < text.length && j < sent.length) {
    const current = text[i];
    if (current === sent[j]) { i++; j++; continue; }
    if (current === "\r" || current === "\n") { i++; continue; }
    return text;
  }

  if (j < sent.length) return text;

  // Pula o resto da linha do eco.
  while (i < text.length && text[i] !== "\n") i++;
  return text.slice(i + 1);
}


/**
 * Remove códigos de cor/controle ANSI (o `ls` colorido do Linux manda isso).
 * O terminal interativo mantém as cores; só a saída para a IA é limpa.
 */
export function stripAnsi(text: string): string {
  return (text ?? "")
    .replace(/\u001B\][^\u0007]*(?:\u0007|\u001B\\)/g, "")   // OSC
    .replace(/\u001B\[[0-?]*[ -/]*[@-~]/g, "")                  // CSI (cores, cursor)
    .replace(/\u001B[@-_]/g, "");                                // demais escapes
}
