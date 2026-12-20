/**
 * Leitura do arquivo .tar.gz de um repositório GitHub (codeload).
 *
 * Baixar o snapshot inteiro em UMA requisição evita o limite de 60 req/h da
 * API para repositórios públicos. Puro (roda igual no navegador e no Node),
 * usando `DecompressionStream` para o gzip.
 */
export interface TarEntry {
  path: string;
  content: Uint8Array;
}

const BLOCK = 512;

function readString(bytes: Uint8Array, start: number, length: number): string {
  let end = start;
  const limit = start + length;
  while (end < limit && bytes[end] !== 0) end++;
  return new TextDecoder().decode(bytes.subarray(start, end)).trim();
}

function readOctal(bytes: Uint8Array, start: number, length: number): number {
  const text = readString(bytes, start, length).replace(/\0/g, "").trim();
  if (!text) return 0;
  const value = parseInt(text, 8);
  return Number.isFinite(value) ? value : 0;
}

/** Descompacta gzip usando a API padrão (navegador e Node 18+). */
export async function gunzipBytes(data: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("gzip indisponível neste ambiente.");
  }
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Lê entradas de um tar (ustar, prefixo, pax path e GNU long name). */
export function parseTar(data: Uint8Array): TarEntry[] {
  const entries: TarEntry[] = [];
  let offset = 0;
  let pendingPath = "";

  while (offset + BLOCK <= data.length) {
    const header = data.subarray(offset, offset + BLOCK);
    if (header.every(byte => byte === 0)) break;

    const name = readString(header, 0, 100);
    const size = readOctal(header, 124, 12);
    const type = String.fromCharCode(header[156] || 0);
    const prefix = readString(header, 345, 155);
    const contentStart = offset + BLOCK;
    const contentEnd = Math.min(data.length, contentStart + size);
    const content = data.subarray(contentStart, contentEnd);

    if (type === "x" || type === "g") {
      // pax: "LEN chave=valor\n"
      const text = new TextDecoder().decode(content);
      for (const line of text.split("\n")) {
        const match = line.match(/^\d+ ([^=]+)=(.*)$/);
        if (match && match[1] === "path") pendingPath = match[2];
      }
    } else if (type === "L") {
      pendingPath = new TextDecoder().decode(content).replace(/\0+$/, "");
    } else if (type === "0" || type === "\0" || type === "") {
      const fullPrefix = prefix ? `${prefix}/` : "";
      const path = pendingPath || `${fullPrefix}${name}`;
      pendingPath = "";
      if (path) entries.push({ path, content });
    } else {
      pendingPath = "";
    }

    offset = contentStart + Math.ceil(size / BLOCK) * BLOCK;
  }

  return entries;
}

export interface ArchiveOptions {
  /** Tamanho máximo por arquivo (bytes). Maiores são ignorados. */
  maxFileBytes?: number;
  /** Remove a primeira pasta (repo-branch/) do caminho. */
  stripFirstSegment?: boolean;
}

/** Converte o .tar.gz do GitHub em arquivos texto (ignora binários). */
export async function readGithubArchive(
  data: Uint8Array,
  options: ArchiveOptions = {}
): Promise<Record<string, string>> {
  const maxFileBytes = options.maxFileBytes ?? 500_000;
  const tar = await gunzipBytes(data);
  const entries = parseTar(tar);
  const files: Record<string, string> = {};

  for (const entry of entries) {
    const parts = entry.path.split("/");
    const path = options.stripFirstSegment === false ? entry.path : parts.slice(1).join("/");
    if (!path) continue;
    if (entry.content.length > maxFileBytes) continue;
    if (entry.content.includes(0)) continue; // binário
    files[path] = new TextDecoder().decode(entry.content);
  }

  return files;
}
