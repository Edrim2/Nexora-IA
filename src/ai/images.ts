// Imagens na NEXORA: leitura (visão) e criação (geração).
//
// Leitura: o usuário anexa imagens no composer; elas vão SOMENTE no turno
// atual como partes `image_url` (data URL) para provedores OpenAI-compatíveis
// com visão (NexoraEngine/CopilotEngine). O histórico salvo continua texto.
// Criação: URL pública do Pollinations (sem chave) — o <img> carrega a
// imagem gerada; nenhum servidor nosso é necessário.

import type { ChatImageAttachment } from "./types.ts";

export const MAX_IMAGE_BYTES = 4_000_000;
export const MAX_IMAGE_ATTACHMENTS = 4;

export const SUPPORTED_IMAGE_MIME_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif"
] as const;

export function isSupportedImageMime(mimeType: string): boolean {
  return (SUPPORTED_IMAGE_MIME_TYPES as readonly string[]).includes(mimeType);
}

export interface ImageFileInput {
  name: string;
  type: string;
  size: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/** Converte um arquivo de imagem escolhido pelo usuário em data URL validada. */
export async function fileToImageAttachment(
  file: ImageFileInput
): Promise<ChatImageAttachment> {
  if (!isSupportedImageMime(file.type)) {
    throw new Error(
      `${file.name}: formato não suportado (${file.type || "desconhecido"}). Use PNG, JPEG, WEBP ou GIF.`
    );
  }
  if (file.size > MAX_IMAGE_BYTES) {
    throw new Error(
      `${file.name} é grande demais (máximo ${(MAX_IMAGE_BYTES / 1_000_000).toFixed(0)} MB).`
    );
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  return {
    name: file.name || "imagem",
    mimeType: file.type,
    dataUrl: `data:${file.type};base64,${bytesToBase64(bytes)}`,
    sizeBytes: file.size
  };
}

export interface TextContentPart {
  type: "text";
  text: string;
}

export interface ImageUrlContentPart {
  type: "image_url";
  image_url: { url: string };
}

export type UserContentPart = TextContentPart | ImageUrlContentPart;

/**
 * Conteúdo da mensagem do usuário para provedores OpenAI-compatíveis:
 * string pura sem imagens; partes texto+image_url quando há anexos.
 */
export function buildUserContent(
  prompt: string,
  images?: readonly ChatImageAttachment[]
): string | UserContentPart[] {
  const valid = (images ?? []).filter(image => image.dataUrl);
  if (valid.length === 0) return prompt;
  return [
    { type: "text", text: prompt },
    ...valid.map(image => ({
      type: "image_url" as const,
      image_url: { url: image.dataUrl }
    }))
  ];
}

const VISION_MODEL_PATTERN =
  /(gpt-4o|gpt-4\.1|gpt-5|claude|gemini|llava|vision|qwen[^\s]*vl|pixtral|internvl|moondream|glm-4v|llama[^\s]*vision)/i;

/** Heurística de apoio à UI (não é garantia: quem confirma é o provedor). */
export function modelMaySupportVision(model: string | null | undefined): boolean {
  return !!model && VISION_MODEL_PATTERN.test(model);
}

export interface ImageAspect {
  id: string;
  label: string;
  width: number;
  height: number;
}

export const IMAGE_ASPECTS: ImageAspect[] = [
  { id: "square", label: "Quadrada 1024×1024", width: 1024, height: 1024 },
  { id: "landscape", label: "Paisagem 1280×720", width: 1280, height: 720 },
  { id: "portrait", label: "Retrato 768×1024", width: 768, height: 1024 }
];

function clampDimension(value: number | undefined, fallback: number): number {
  const rounded = Math.round(value ?? fallback);
  if (!Number.isFinite(rounded)) return fallback;
  return Math.min(2048, Math.max(256, rounded));
}

export const IMAGE_EDIT_MODEL = "kontext";

/**
 * URL de geração/edição de imagem (Pollinations, sem chave). A imagem é gerada
 * quando o navegador carrega a URL; a seed permite variar o resultado.
 * Com `referenceImage` (URL pública), usa o modelo de edição (kontext).
 */
export function buildImageGenerationUrl(
  prompt: string,
  options: { width?: number; height?: number; seed?: number; model?: string; referenceImage?: string } = {}
): string {
  const text = prompt.trim();
  if (!text) throw new Error("Descreva a imagem que você quer criar.");

  const reference = options.referenceImage?.trim();
  if (reference && !/^https?:\/\//i.test(reference)) {
    throw new Error("A imagem de referência precisa de uma URL pública (http/https).");
  }

  const width = clampDimension(options.width, 1024);
  const height = clampDimension(options.height, 1024);
  const seed = options.seed ?? Math.floor(Math.random() * 1_000_000_000);
  const model = options.model?.trim() || (reference ? IMAGE_EDIT_MODEL : "flux");

  const params = new URLSearchParams({
    width: String(width),
    height: String(height),
    seed: String(seed),
    nologo: "true",
    model
  });
  if (reference) params.set("image", reference);

  return `https://image.pollinations.ai/prompt/${encodeURIComponent(text)}?${params.toString()}`;
}

/** URL pronta para editar uma imagem existente mantendo o que já foi gerado. */
export function buildImageEditUrl(
  prompt: string,
  referenceImage: string,
  options: { width?: number; height?: number; seed?: number } = {}
): string {
  return buildImageGenerationUrl(prompt, {
    ...options,
    model: IMAGE_EDIT_MODEL,
    referenceImage
  });
}
