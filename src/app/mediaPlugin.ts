// Salvar e compartilhar imagens criadas/editadas.
//
// Android: plugin nativo `Media` (grava na galeria Pictures/NEXORA via
// MediaStore e compartilha com FileProvider). Web: download por âncora e
// Web Share API (quando disponível).

import { Capacitor, registerPlugin } from "@capacitor/core";

import { dataUrlMime, imageFileName } from "../ai/imageHistory.ts";

interface MediaPlugin {
  saveImage(options: { dataUrl: string; filename: string }): Promise<{ saved: boolean; location?: string }>;
  shareImage(options: { dataUrl: string; filename: string }): Promise<{ shared: boolean }>;
}

const Media = registerPlugin<MediaPlugin>("Media");

export type SaveResult = { location: string; native: boolean };
export type ShareResult = "shared" | "downloaded" | "cancelled";

function isNative(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

function triggerDownload(dataUrl: string, filename: string): void {
  const anchor = document.createElement("a");
  anchor.href = dataUrl;
  anchor.download = filename;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

/** Salva na galeria (Android) ou baixa o arquivo (web). */
export async function saveImageToDevice(dataUrl: string, prompt: string): Promise<SaveResult> {
  const filename = imageFileName(prompt, dataUrlMime(dataUrl));
  if (isNative()) {
    const result = await Media.saveImage({ dataUrl, filename });
    return { location: result.location || "Pictures/NEXORA", native: true };
  }
  if (typeof document === "undefined") throw new Error("Salvar imagem só no app ou navegador.");
  triggerDownload(dataUrl, filename);
  return { location: "Downloads", native: false };
}

/** Compartilha a imagem pelo menu do sistema; na web cai para download se não houver Web Share. */
export async function shareImageFromDevice(dataUrl: string, prompt: string): Promise<ShareResult> {
  const filename = imageFileName(prompt, dataUrlMime(dataUrl));
  if (isNative()) {
    await Media.shareImage({ dataUrl, filename });
    return "shared";
  }
  try {
    if (typeof navigator !== "undefined" && typeof File !== "undefined") {
      const response = await fetch(dataUrl);
      const blob = await response.blob();
      const file = new File([blob], filename, { type: blob.type || dataUrlMime(dataUrl) });
      const shareData = { files: [file], title: "Imagem da NEXORA", text: prompt };
      if (typeof navigator.canShare === "function" && navigator.canShare({ files: [file] })) {
        await navigator.share(shareData);
        return "shared";
      }
    }
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      await navigator.share({ title: "Imagem da NEXORA", text: prompt });
      return "shared";
    }
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return "cancelled";
    // sem suporte ou falha: baixa o arquivo
  }
  if (typeof document !== "undefined") {
    triggerDownload(dataUrl, filename);
    return "downloaded";
  }
  throw new Error("Compartilhamento não suportado neste ambiente.");
}
