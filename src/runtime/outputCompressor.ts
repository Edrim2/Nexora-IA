/**
 * Compressor de saídas de ferramentas (inspirado na ideia do Headroom,
 * implementado localmente sem proxy nem rede).
 *
 * Diferente de cortar o fim: preserves linhas de erro/FATAL byte a byte,
 * deduplica repetição e mantém cabeça + cauda dentro do orçamento.
 */
const SIGNAL = /(error|fail|fatal|exception|panic|traceback|not defined|cannot find|unresolved|denied|rejected|exit \d+|erro|falhou|não encontrado|nao encontrado|✖|❌)/i;
const MAX_LINE = 2000;

function isBlank(line: string): boolean {
  return line.trim().length === 0;
}

/** Comprime uma saída de comando preservando sinais de falha e o contexto ao redor. */
export function compressToolOutput(text: string, maxChars = 12000): string {
  const raw = String(text ?? "");
  if (raw.length <= maxChars) return raw;

  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  const kept: string[] = [];
  let previous = "";
  let repeat = 0;
  let blankRun = 0;

  const flushRepeat = () => {
    if (repeat > 1) kept[kept.length - 1] = `${previous} (x${repeat})`;
    repeat = 0;
  };

  for (const original of lines) {
    const line = original.length > MAX_LINE ? `${original.slice(0, MAX_LINE)}…` : original;
    if (isBlank(line)) {
      flushRepeat();
      blankRun++;
      if (blankRun <= 1) kept.push("");
      continue;
    }
    blankRun = 0;
    if (line === previous && repeat < 999) {
      repeat++;
      continue;
    }
    flushRepeat();
    kept.push(line);
    previous = line;
    repeat = 1;
  }
  flushRepeat();

  const compressed = kept.join("\n");
  if (compressed.length <= maxChars) return compressed;

  // Orçamento ainda estourado: prioriza sinais de erro + cabeça + cauda.
  const signals = kept.filter(line => SIGNAL.test(line));
  const head = kept.slice(0, Math.floor(maxChars * 0.35));
  const tail = kept.slice(-Math.floor(maxChars * 0.35));
  const selected: string[] = [];
  const seen = new Set<string>();
  const add = (line: string) => {
    if (seen.has(line)) return;
    let room = maxChars - selected.reduce((sum, item) => sum + item.length + 1, 0) - 60;
    if (room <= 0) return;
    selected.push(line.length > room ? line.slice(0, room) : line);
    seen.add(line);
  };

  for (const line of signals.slice(-20)) add(line);
  for (const line of head) add(line);
  for (const line of tail) add(line);

  const omitted = Math.max(0, compressed.length - selected.reduce((sum, item) => sum + item.length + 1, 0));
  const note = `… [${omitted} caracteres de saída comprimidos; linhas de erro preservadas] …`;
  return `${selected.join("\n")}\n${note}`.slice(0, maxChars);
}
