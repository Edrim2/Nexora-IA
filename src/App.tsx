import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp, Braces, BrainCircuit, Bot, Code2, Compass, Copy, Cpu, Download, Eye, EyeOff, FileCode2, FlaskConical, Globe, ImagePlus, Menu,
  MessageSquare, Paperclip, Plus, RefreshCw, Search, Settings2, Sparkles, TerminalSquare, Upload, Wrench, X, Square
} from "lucide-react";

import { getAiCore, getModelForProvider, loadAiSettings, type AiProviderId } from "./ai/aiSettings.ts";
import { useAiSettings } from "./ai/useAiSettings.ts";
import { runChatTurn } from "./chat/chatService.ts";
import { suggestMemoriesFromTurn } from "./chat/autoMemory.ts";
import {
  type Conversation, type StoredMessage, conversationToMarkdown, deleteConversation,
  exportConversations, importConversations, loadConversations, newConversationId,
  saveConversations, searchConversations, titleFrom, upsertConversation
} from "./chat/conversations.ts";
import type { ChatImageAttachment, ChatMessage, GenerateEvent, PermissionDecision, PermissionRequestView } from "./ai/types";
import {
  buildImageGenerationUrl, fileToImageAttachment, modelMaySupportVision,
  IMAGE_ASPECTS, IMAGE_EDIT_MODEL, MAX_IMAGE_ATTACHMENTS
} from "./ai/images.ts";
import {
  addImageHistory, clearImageHistory, dataUrlMime, dataUrlToBytes, imageFileName,
  imageUrlToDataUrl, loadImageHistory, removeImageHistory, type ImageHistoryEntry
} from "./ai/imageHistory.ts";
import { saveImageToDevice, shareImageFromDevice } from "./app/mediaPlugin.ts";
import { estimateMaxTokens } from "./ai/localAiContract.ts";
import { trimHistoryWithSummary } from "./chat/history.ts";
import { appFetch } from "./app/capacitorFetch.ts";
import { subscribeStorageErrors } from "./app/storageEvents.ts";
import { APP_VERSION, checkLatestRelease, isNewerVersion } from "./runtime/updateCheck.ts";
import { canInstallNatively, installUpdate } from "./app/updateInstaller.ts";

import CodeScreen from "./code/CodeScreen";
import Tools from "./tools/Tools.tsx";
import { queueCodeGoal } from "./code/codeGoalBus.ts";
import { looksLikeBuildRequest } from "./chat/chatIntent.ts";
import { ErrorBoundary } from "./app/ErrorBoundary.tsx";
import { NexoraMark } from "./app/NexoraMark.tsx";
import { MascotAvatar, NexoraMascot } from "./app/Mascot.tsx";
import {
  deriveMascotExpression, deriveMascotState, inferMascotExpression, loadMascotVisible,
  MASCOT_SLEEP_AFTER_MS, mascotExpressionSpeech, mascotSpeech, saveMascotVisible,
  type MascotExpression
} from "./app/mascot.ts";
import CollapsibleMessage from "./app/CollapsibleMessage.tsx";
import CopyButton from "./app/CopyButton.tsx";
import FilePreview from "./app/FilePreview.tsx";
import { LiveCodePanel, LiveTimer } from "./app/LiveProgress.tsx";
import { fileName, fileLabel, formatBytes } from "./runtime/fileKind.ts";
import type { MissionEvent } from "./runtime/MissionRunner.ts";

import { nexoraRuntime } from "./runtime/Runtime";
import type { CompatibilityResult } from "./compatibility/CompatibilityTypes";
import type { DeviceInfo, AppStorageInfo } from "./services/DeviceService";

type Section = "chat" | "code" | "settings";

const sections: { id: Section; label: string; icon: typeof Bot }[] = [
  { id: "chat", label: "Conversar", icon: MessageSquare },
  { id: "code", label: "Code", icon: Braces }
];

const SECTION_TITLES: Record<Section, string> = {
  chat: "Conversar",
  code: "Code",
  settings: "Configurações"
};

export default function App() {
  const [section, setSection] = useState<Section>("chat");
  const [dismissedBuildGoal, setDismissedBuildGoal] = useState("");

  // Test hook: permite mudar a seção programaticamente (usado no smoke test)
  useEffect(() => {
    (window as any).__setSectionForTest = (s: Section) => setSection(s);
    return () => { delete (window as any).__setSectionForTest; };
  }, []);
  const [drawer, setDrawer] = useState(false);
  // Mascote arquivada por enquanto (código/assets guardados para reativar depois).
  const MASCOT_ENABLED = false;
  const [mascotVisible, setMascotVisible] = useState<boolean>(() => loadMascotVisible());
  const [mascotReaction, setMascotReaction] = useState<MascotExpression | null>(null);
  const [mascotIdleForMs, setMascotIdleForMs] = useState(0);
  const [mascotPoke, setMascotPoke] = useState(0);
  const mascotReactionTimer = useRef<number | null>(null);
  const [prompt, setPrompt] = useState("");
  const [messages, setMessages] = useState<StoredMessage[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>(() => loadConversations());
  const [currentId, setCurrentId] = useState<string>(() => newConversationId());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const { settings: aiSettings } = useAiSettings();
  const [aiConfigured, setAiConfigured] = useState(false);
  const [aiStatusMessage, setAiStatusMessage] = useState(
    "Verificando provedor de IA..."
  );
  const [aiProviderLabel, setAiProviderLabel] = useState("NEXORA");
  const [aiProviderId, setAiProviderId] = useState("nexora");
  const [aiModel, setAiModel] = useState("nexora-1");
  const [missionLog, setMissionLog] = useState<MissionEvent[]>([]);
  const [backupNote, setBackupNote] = useState("");
  const [convQuery, setConvQuery] = useState("");
  const [update, setUpdate] = useState<{ tag: string; url: string; apkUrl: string | null; notes: string } | null>(null);
  const [updateStatus, setUpdateStatus] = useState("");
  const [storageWarning, setStorageWarning] = useState("");
  const [previewFile, setPreviewFile] = useState<{ path: string; content: string } | null>(null);
  const [streamingText, setStreamingText] = useState("");
  const [liveCode, setLiveCode] = useState<{ file: string; text: string } | null>(null);
  const [busySince, setBusySince] = useState<number | null>(null);
  const [previewFiles, setPreviewFiles] = useState<Array<{ path: string; content: string }>>([]);
  const backupInputRef = useRef<HTMLInputElement | null>(null);
  const [attachments, setAttachments] = useState<Array<{ name: string; content: string }>>([]);
  const [imageAttachments, setImageAttachments] = useState<ChatImageAttachment[]>([]);
  const [imageGenOpen, setImageGenOpen] = useState(false);
  const [imageGenPrompt, setImageGenPrompt] = useState("");
  const [imageAspectId, setImageAspectId] = useState(IMAGE_ASPECTS[0].id);
  const [generatedImage, setGeneratedImage] = useState<{ url: string; prompt: string; aspectId: string; sourceUrl?: string } | null>(null);
  const [imageGenStatus, setImageGenStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [imageEditSource, setImageEditSource] = useState<{ url: string; prompt: string } | null>(null);
  const [imageHistory, setImageHistory] = useState<ImageHistoryEntry[]>(() => loadImageHistory());
  const [imageActionBusy, setImageActionBusy] = useState<"" | "save" | "share" | "attach">("");
  const [imageNote, setImageNote] = useState("");
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const [liveEvents, setLiveEvents] = useState<string[]>([]);
  const [permissionRequest, setPermissionRequest] = useState<PermissionRequestView | null>(null);
  const permissionResolver = useRef<((decision: PermissionDecision) => void) | null>(null);
  const [attachError, setAttachError] = useState("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [runtimeReady, setRuntimeReady] = useState(false);
  const [runtimeError, setRuntimeError] = useState("");
  const [deviceInfo, setDeviceInfo] = useState<DeviceInfo | null>(null);
  const [appStorage, setAppStorage] = useState<AppStorageInfo | null>(null);
  const [compatibility, setCompatibility] =
    useState<CompatibilityResult | null>(null);

  const endRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const title = SECTION_TITLES[section] ?? "Conversar";

  const filteredConversations = useMemo(
    () => searchConversations(conversations, convQuery),
    [conversations, convQuery]
  );

  const lastUserText = useMemo(() => {
    for (let index = messages.length - 1; index >= 0; index--) {
      if (messages[index].role === "user") return messages[index].content;
    }
    return "";
  }, [messages]);

  // Pedidos de construção (jogo/app/site) com autonomia desligada: o chat
  // sozinho entrega só código; oferecemos abrir o Code, que constrói com
  // arquivos, verificação e correção automática.
  const showBuildCta =
    section === "chat" &&
    !loading &&
    !aiSettings.terminalAutonomy &&
    looksLikeBuildRequest(lastUserText) &&
    dismissedBuildGoal !== lastUserText;

  function openBuildInCode() {
    queueCodeGoal(lastUserText);
    setDismissedBuildGoal(lastUserText);
    setSection("code");
    setDrawer(false);
  }

  // Navegação pedida por outras telas (ex.: "Configurar token" no Terminal).
  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      // "tools" era o nome antigo da tela de Configurações; mantido por compatibilidade.
      const aliases: Record<string, Section> = {
        chat: "chat",
        code: "code",
        settings: "settings",
        tools: "settings"
      };
      if (typeof detail === "string" && aliases[detail]) {
        setSection(aliases[detail]);
        setDrawer(false);
      }
    };
    window.addEventListener("nexora:navigate", handler);
    return () => window.removeEventListener("nexora:navigate", handler);
  }, []);

  useEffect(() => subscribeStorageErrors(setStorageWarning), []);

  useEffect(() => {
    let active = true;
    checkLatestRelease(url => appFetch(url))
      .then(info => {
        if (active && info && isNewerVersion(info.tag, APP_VERSION)) setUpdate(info);
      })
      .catch(() => { /* sem rede: ignora */ });
    return () => { active = false; };
  }, []);

  async function applyUpdate() {
    if (!update) {
      setUpdateStatus("Verificando...");
      const info = await checkLatestRelease(url => appFetch(url)).catch(() => null);
      if (info && isNewerVersion(info.tag, APP_VERSION)) {
        setUpdate(info);
        setUpdateStatus(`Nova versão ${info.tag} disponível. Toque de novo para atualizar.`);
      } else {
        setUpdateStatus("Você já está na versão mais recente.");
      }
      return;
    }

    if (canInstallNatively() && update.apkUrl) {
      setUpdateStatus("Baixando o APK...");
      try {
        await installUpdate(update.apkUrl);
        setUpdateStatus("Instalador aberto: confirme a instalação. Seus dados são mantidos.");
      } catch (error) {
        setUpdateStatus(error instanceof Error ? error.message : "Falha ao atualizar.");
      }
      return;
    }

    const target = update.apkUrl ?? update.url;
    if (target) window.open(target, "_blank", "noopener");
    setUpdateStatus("Link da atualização aberto.");
  }

  useEffect(() => {
    let active = true;

    async function initializeRuntime() {
      try {
        const status = await nexoraRuntime.initialize();

        if (!active) return;

        if (status.state !== "ready") {
          setRuntimeError(status.error ?? "Runtime indisponível.");
          return;
        }

        setRuntimeReady(true);

        const info = nexoraRuntime.device.getInfo();
        setDeviceInfo(info);

        const storage = await nexoraRuntime.getAppStorageInfo();

        if (!active) return;

        setAppStorage(storage);

        const result = await nexoraRuntime.evaluateCompatibility({
          id: "nexora-base",
          name: "NEXORA Base",
          platforms: ["android", "ios", "web"],
          minLogicalCores: 2
        });

        if (active) setCompatibility(result);
      } catch (err) {
        if (active) {
          setRuntimeError(
            err instanceof Error
              ? err.message
              : "Falha ao inicializar o NEXORA Core."
          );
        }
      }
    }

    initializeRuntime();

    return () => {
      active = false;
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    let active = true;

    async function refreshAiStatus() {
      try {
        const core = getAiCore();
        const engines = await core.listEngines();
        const selected = engines.find(engine => engine.id === aiSettings.provider);
        // O chat usa fallback real: se o selecionado não está configurado, usa outro disponível.
        const effective = (selected?.available ? selected : engines.find(engine => engine.available))
          ?? selected
          ?? engines[0];
        if (!active) return;
        const model = getModelForProvider(aiSettings, (effective?.id as AiProviderId) ?? aiSettings.provider);
        setAiProviderLabel(effective?.label ?? aiSettings.provider);
        setAiProviderId(effective?.id ?? aiSettings.provider);
        setAiModel(model);
        setAiConfigured(Boolean(effective?.available));
        setAiStatusMessage(
          effective
            ? effective.available
              ? `${effective.label} · ${model}`
              : `Configure o provedor ${effective.label} em Configurações → IA.`
            : "Provedor de IA não encontrado."
        );
      } catch (error) {
        if (!active) return;
        setAiConfigured(false);
        setAiStatusMessage(error instanceof Error ? error.message : String(error));
      }
    }

    void refreshAiStatus();
    return () => { active = false; };
  }, [aiSettings]);

  useEffect(() => {
    if (messages.length === 0) return;
    try {
      setConversations(previous => {
        const next = upsertConversation(previous, {
          id: currentId,
          title: titleFrom(messages),
          updatedAt: Date.now(),
          messages
        });
        try { saveConversations(next); } catch { /* storage cheio: não trava o chat */ }
        return next;
      });
    } catch {
      // nunca bloquear o chat por falha de persistência
    }
  }, [messages, currentId]);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      endRef.current?.scrollIntoView({
        behavior: loading ? "auto" : "smooth",
        block: "end"
      });
    });

    return () => cancelAnimationFrame(frame);
  }, [messages, loading]);

  useEffect(() => () => {
    if (mascotReactionTimer.current !== null) {
      window.clearTimeout(mascotReactionTimer.current);
      mascotReactionTimer.current = null;
    }
  }, []);

  // Depois de um tempo sem conversa a mascote cochila; qualquer atividade acorda.
  useEffect(() => {
    setMascotIdleForMs(0);
    if (loading || error) return;
    const timer = window.setTimeout(
      () => setMascotIdleForMs(MASCOT_SLEEP_AFTER_MS),
      MASCOT_SLEEP_AFTER_MS
    );
    return () => window.clearTimeout(timer);
  }, [messages.length, loading, error, mascotPoke]);

  async function sendMessage(
    event: React.FormEvent<HTMLFormElement>
  ) {
    event.preventDefault();
    await send(prompt);
  }

  async function send(rawContent: string, historyOverride?: StoredMessage[]) {
    const content = rawContent.trim();

    if (!content || loading) return;

    const files = attachments;
    const images = imageAttachments;
    const startedAt = Date.now();

    abortRef.current?.abort();

    const controller = new AbortController();
    abortRef.current = controller;

    const history = trimHistoryWithSummary([...(historyOverride ?? messages)]);
    // O limite de tokens é decidido pelo app a partir do tamanho real da conversa.
    const autoMaxTokens = estimateMaxTokens(history, content, {
      reserve: loadAiSettings().budgets.chatReserveTokens
    });

    const shown = `${content}`
      + (files.length > 0 ? `\n\n${files.map(file => `📎 ${file.name}`).join("\n")}` : "")
      + (images.length > 0 ? `\n\n${images.map(image => `🖼️ ${image.name}`).join("\n")}` : "");

    setMessages(previous => [
      ...previous,
      { role: "user", content: shown }
    ]);

    setPrompt("");
    setAttachments([]);
    setImageAttachments([]);
    try {
      if (composerRef.current) {
        composerRef.current.style.height = "auto";
        composerRef.current.focus();
      }
    } catch { /* noop */ }
    setError("");
    if (mascotReactionTimer.current !== null) {
      window.clearTimeout(mascotReactionTimer.current);
      mascotReactionTimer.current = null;
    }
    setMascotReaction(null);
    setMissionLog([]);
    setStreamingText("");
    setLiveCode(null);
    setBusySince(Date.now());
    setLiveEvents([]);
    setPermissionRequest(null);
    setLoading(true);

    try {
      const result = await runChatTurn(
        content,
        {
          history,
          signal: controller.signal,
          maxTokens: autoMaxTokens,
          attachments: files,
          images: images.length > 0 ? images : undefined,
          onProgress: event => {
            if (event.type === "code") {
              const file = event.file ?? "arquivo";
              setLiveCode(previous => {
                if (event.reset || !previous || previous.file !== file) {
                  return { file, text: event.text ?? "" };
                }
                return { file, text: previous.text + (event.text ?? "") };
              });
              return;
            }
            setMissionLog(previous => [...previous, event]);
          },
          onEngineEvent: (event: GenerateEvent) => setLiveEvents(previous => [...previous.slice(-11), event.text]),
          onToken: (delta: string) => setStreamingText(previous => previous + delta),
          requestPermission: (request: PermissionRequestView) => new Promise<PermissionDecision>(resolve => {
            permissionResolver.current = resolve;
            setPermissionRequest(request);
          })
        }
      );

      if (controller.signal.aborted) return;

      setMessages(previous => [
        ...previous,
        {
          role: "assistant",
          content: result.text,
          sources: result.sources,
          failures: result.failures,
          provider: aiProviderLabel,
          model: aiModel,
          ms: Date.now() - startedAt,
          files: result.files,
          verification: result.verification,
          verified: result.verified
        }
      ]);

      // A NEXORA também controla a expressão da mascote pela resposta.
      const mood = inferMascotExpression(result.text) ?? inferMascotExpression(content);
      if (mood) reactMascot(mood, 6500);

      // Memória automática: extrai sugestões em segundo plano (não atrasa a
      // resposta) e deixa pendente para revisão na aba Memória.
      if (result.kind === "answer" && !content.startsWith("/")) {
        void suggestMemoriesFromTurn(content, result.text).catch(() => undefined);
      }
    } catch (err) {
      if (
        controller.signal.aborted ||
        (err instanceof DOMException && err.name === "AbortError")
      ) {
        return;
      }

      const message = err instanceof Error
        ? err.message
        : "Não foi possível conectar ao provedor de IA.";

      setError(message);
    } finally {
      setBusySince(null);
      setLiveCode(null);
      if (abortRef.current === controller) {
        abortRef.current = null;
        setStreamingText("");
        setLoading(false);
      }
    }
  }

  function stopGeneration() {
    abortRef.current?.abort();
    abortRef.current = null;
    setLoading(false);
  }

  async function attachFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    setAttachError("");
    const next: Array<{ name: string; content: string }> = [];
    for (const file of Array.from(files).slice(0, 5)) {
      if (file.size > 200_000) {
        setAttachError(`${file.name} é grande demais (máximo 200 KB).`);
        continue;
      }
      try {
        next.push({ name: file.name, content: await file.text() });
      } catch {
        setAttachError(`Não foi possível ler ${file.name}.`);
      }
    }
    setAttachments(previous => [...previous, ...next].slice(0, 5));
  }

  async function attachImages(files: FileList | null) {
    if (!files || files.length === 0) return;
    setAttachError("");
    const room = Math.max(0, MAX_IMAGE_ATTACHMENTS - imageAttachments.length);
    for (const file of Array.from(files).slice(0, room)) {
      try {
        const image = await fileToImageAttachment(file);
        setImageAttachments(previous => [...previous, image].slice(0, MAX_IMAGE_ATTACHMENTS));
      } catch (err) {
        setAttachError(err instanceof Error ? err.message : `Não foi possível ler ${file.name}.`);
      }
    }
    if (files.length > room) {
      setAttachError(previous => previous || `Máximo de ${MAX_IMAGE_ATTACHMENTS} imagens por mensagem.`);
    }
  }

  function generateImage() {
    const text = imageGenPrompt.trim();
    if (!text || imageGenStatus === "loading") return;
    const aspect = IMAGE_ASPECTS.find(item => item.id === imageAspectId) ?? IMAGE_ASPECTS[0];
    try {
      const url = buildImageGenerationUrl(text, {
        width: aspect.width,
        height: aspect.height,
        seed: Math.floor(Math.random() * 1_000_000_000),
        ...(imageEditSource ? { referenceImage: imageEditSource.url } : {})
      });
      setGeneratedImage({
        url,
        prompt: text,
        aspectId: aspect.id,
        ...(imageEditSource ? { sourceUrl: imageEditSource.url } : {})
      });
      setImageGenStatus("loading");
      setImageNote("");
    } catch (err) {
      setAttachError(err instanceof Error ? err.message : "Não consegui montar a imagem.");
      setImageGenStatus("error");
    }
  }

  function imageLoaded() {
    setImageGenStatus("ready");
    if (!generatedImage) return;
    setImageHistory(addImageHistory({
      prompt: generatedImage.prompt,
      url: generatedImage.url,
      aspectId: generatedImage.aspectId,
      model: generatedImage.sourceUrl ? IMAGE_EDIT_MODEL : "flux",
      ...(generatedImage.sourceUrl ? { sourceUrl: generatedImage.sourceUrl } : {})
    }));
  }

  function editCurrentImage() {
    if (!generatedImage) return;
    setImageEditSource({ url: generatedImage.url, prompt: generatedImage.prompt });
    setImageGenPrompt("");
    setImageNote("Modo edição: descreva o que deve mudar na imagem.");
  }

  function editHistoryImage(entry: ImageHistoryEntry) {
    setGeneratedImage({
      url: entry.url,
      prompt: entry.prompt,
      aspectId: entry.aspectId,
      ...(entry.sourceUrl ? { sourceUrl: entry.sourceUrl } : {})
    });
    setImageAspectId(entry.aspectId);
    setImageEditSource({ url: entry.url, prompt: entry.prompt });
    setImageGenPrompt("");
    setImageGenStatus("ready");
    setImageNote("Modo edição: descreva o que deve mudar na imagem.");
  }

  function openHistoryImage(entry: ImageHistoryEntry) {
    setGeneratedImage({
      url: entry.url,
      prompt: entry.prompt,
      aspectId: entry.aspectId,
      ...(entry.sourceUrl ? { sourceUrl: entry.sourceUrl } : {})
    });
    setImageAspectId(entry.aspectId);
    setImageEditSource(null);
    setImageGenPrompt(entry.prompt);
    setImageGenStatus("ready");
    setImageNote("");
  }

  async function handleImageAction(kind: "save" | "share" | "attach") {
    if (!generatedImage || imageActionBusy) return;
    setImageActionBusy(kind);
    setImageNote(kind === "save" ? "Preparando imagem para salvar..." : kind === "share" ? "Preparando imagem para compartilhar..." : "Anexando imagem ao chat...");
    try {
      const dataUrl = await imageUrlToDataUrl(generatedImage.url);
      if (kind === "save") {
        const result = await saveImageToDevice(dataUrl, generatedImage.prompt);
        setImageNote(result.native ? `Imagem salva em ${result.location}.` : "Imagem baixada para o seu dispositivo.");
      } else if (kind === "share") {
        const result = await shareImageFromDevice(dataUrl, generatedImage.prompt);
        setImageNote(result === "shared" ? "Compartilhamento aberto." : result === "downloaded" ? "Compartilhamento indisponível aqui: imagem baixada." : "Compartilhamento cancelado.");
      } else {
        if (imageAttachments.length >= MAX_IMAGE_ATTACHMENTS) {
          setImageNote(`Máximo de ${MAX_IMAGE_ATTACHMENTS} imagens por mensagem.`);
          return;
        }
        const mime = dataUrlMime(dataUrl);
        const bytes = dataUrlToBytes(dataUrl).bytes;
        const attachment: ChatImageAttachment = {
          name: imageFileName(generatedImage.prompt, mime),
          mimeType: mime,
          dataUrl,
          sizeBytes: bytes.length
        };
        setImageAttachments(previous => [...previous, attachment].slice(0, MAX_IMAGE_ATTACHMENTS));
        setImageNote("Imagem anexada ao chat. Escreva o que quer fazer com ela e envie.");
      }
    } catch (err) {
      setImageNote(err instanceof Error ? err.message : "Não foi possível concluir a ação com a imagem.");
    } finally {
      setImageActionBusy("");
    }
  }

  function resolvePermission(decision: PermissionDecision) {
    const resolver = permissionResolver.current;
    permissionResolver.current = null;
    setPermissionRequest(null);
    resolver?.(decision);
  }

  function retryLast() {
    if (loading) return;
    const lastUserIndex = messages.map(message => message.role).lastIndexOf("user");
    if (lastUserIndex === -1) return;
    const last = messages[lastUserIndex];
    const history = messages.slice(0, lastUserIndex);
    setMessages(history);
    setError("");
    void send(last.content, history);
  }

  function openConversation(conv: Conversation) {
    if (loading) return;
    setCurrentId(conv.id);
    setMessages(conv.messages);
    setPrompt("");
    setError("");
    setSection("chat");
    setDrawer(false);
  }

  function removeConversation(id: string) {
    if (loading) return;
    setConversations(previous => {
      const next = deleteConversation(previous, id);
      try { saveConversations(next); } catch { /* storage cheio: não trava */ }
      return next;
    });
    if (id === currentId) {
      setCurrentId(newConversationId());
      setMessages([]);
      setPrompt("");
      setError("");
    }
  }

  function downloadConversations() {
    try {
      const blob = new Blob([exportConversations(conversations)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `nexora-conversas-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setBackupNote(`${conversations.length} conversa(s) exportada(s).`);
    } catch (err) {
      setBackupNote(err instanceof Error ? err.message : "Falha ao exportar.");
    }
  }

  async function restoreConversations(files: FileList | null) {
    const file = files?.[0];
    if (!file) return;
    try {
      const merged = importConversations(await file.text(), conversations);
      saveConversations(merged);
      setConversations(merged);
      setBackupNote(`Backup restaurado · ${merged.length} conversa(s).`);
    } catch (err) {
      setBackupNote(err instanceof Error ? err.message : "Falha ao importar.");
    }
  }

  function downloadFile(file: { path: string; content: string }) {
    try {
      const blob = new Blob([file.content], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = fileName(file.path);
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch { /* noop */ }
  }

  function downloadCurrentConversation() {
    if (messages.length === 0) return;
    try {
      const markdown = conversationToMarkdown({
        id: currentId,
        title: titleFrom(messages),
        updatedAt: Date.now(),
        messages
      });
      const blob = new Blob([markdown], { type: "text/markdown" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `nexora-conversa-${new Date().toISOString().slice(0, 10)}.md`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch { /* noop */ }
  }

  function newChat() {
    if (loading) return;

    setCurrentId(newConversationId());
    setMessages([]);
    setPrompt("");
    setError("");
    setSection("chat");
    setDrawer(false);
  }

  function setMascotVisibility(visible: boolean) {
    setMascotVisible(visible);
    saveMascotVisible(visible);
  }

  function reactMascot(expression: MascotExpression, durationMs = 5500) {
    setMascotReaction(expression);
    if (mascotReactionTimer.current !== null) {
      window.clearTimeout(mascotReactionTimer.current);
    }
    mascotReactionTimer.current = window.setTimeout(() => {
      setMascotReaction(null);
      mascotReactionTimer.current = null;
    }, durationMs);
  }

  function boopMascot() {
    setMascotPoke(previous => previous + 1);
    reactMascot("happy", 4200);
  }

  const mascotState = deriveMascotState({ loading, streamingText });
  const mascotExpression = deriveMascotExpression({
    loading,
    streamingText,
    error: Boolean(error),
    userText: lastUserText,
    reaction: mascotReaction,
    idleForMs: mascotIdleForMs
  });
  // Balão só quando ela tem algo a dizer (pensando/respondendo/expressão);
  // ociosa e calma ela só anda pela barrinha, sem balão.
  const mascotMessage = mascotExpression === "calm" && mascotState === "idle"
    ? ""
    : mascotExpressionSpeech(mascotExpression, mascotState) ?? mascotSpeech(mascotState, {
        hasMessages: messages.length > 0,
        error: Boolean(error) && !loading
      });

    return (
    <div className="app">
      {drawer && (
        <button
          className="scrim"
          aria-label="Fechar menu"
          onClick={() => setDrawer(false)}
        />
      )}

      <aside className={`sidebar ${drawer ? "open" : ""}`}>
        <div className="brand">
          <div className="brand-icon">
            <NexoraMark size={23} />
          </div>

          <div>
            <b>NEXORA</b>
            <small>INTELLIGENCE STUDIO</small>
          </div>

          <button
            className="close-menu"
            onClick={() => setDrawer(false)}
            aria-label="Fechar"
          >
            <X size={19} />
          </button>
        </div>

        <button className="new-chat" onClick={newChat}>
          <Plus size={18} /> Nova conversa
        </button>

        <div className="section-label">ESPAÇO DE TRABALHO</div>

        <nav>
          {sections.map(item => {
            const Icon = item.icon;

            return (
              <button
                key={item.id}
                className={`nav-item ${
                  section === item.id ? "active" : ""
                }`}
                onClick={() => {
                  setSection(item.id);
                  setDrawer(false);
                }}
              >
                <Icon size={18} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="section-label section-label-row">
          RECENTES
          <span className="row">
            <button className="tiny" title="Exportar conversas (backup)" aria-label="Exportar conversas" onClick={downloadConversations}>
              <Download size={11} />
            </button>
            <button className="tiny" title="Importar conversas (backup)" aria-label="Importar conversas" onClick={() => backupInputRef.current?.click()}>
              <Upload size={11} />
            </button>
            <input
              ref={backupInputRef}
              type="file"
              hidden
              accept="application/json,.json"
              onChange={event => { void restoreConversations(event.target.files); event.target.value = ""; }}
            />
          </span>
        </div>

        {backupNote && <small className="muted-note" style={{ margin: "0 9px 8px", display: "block" }}>{backupNote}</small>}

        <div className="sidebar-search">
          <Search size={12} />
          <input
            value={convQuery}
            onChange={event => setConvQuery(event.target.value)}
            placeholder="Buscar conversas..."
            aria-label="Buscar conversas"
          />
        </div>

        <nav>
          {conversations.length === 0 && (
            <small className="muted-note">Nenhuma conversa salva ainda.</small>
          )}

          {conversations.length > 0 && filteredConversations.length === 0 && (
            <small className="muted-note">Nada encontrado para "{convQuery}".</small>
          )}

          {filteredConversations.slice(0, 12).map(conv => (
            <div
              key={conv.id}
              className="nav-item"
              style={{ display: "flex", alignItems: "center", gap: 6 }}
            >
              <button
                onClick={() => openConversation(conv)}
                style={{
                  flex: 1,
                  textAlign: "left",
                  background: "none",
                  border: "none",
                  color: "inherit",
                  font: "inherit",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap"
                }}
              >
                {conv.title}
              </button>
              <button
                aria-label="Apagar conversa"
                title="Apagar"
                onClick={() => removeConversation(conv.id)}
                style={{ background: "none", border: "none", color: "inherit", padding: 2 }}
              >
                <X size={14} />
              </button>
            </div>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <div className="engine-card">
            <div className="engine-icon">
              <Cpu size={18} />
            </div>

            <div>
              <b>{aiProviderLabel}</b>
              <small>
                {aiConfigured
                  ? `Modelo ${aiModel}`
                  : "Configure em Configurações → IA"}
              </small>

              {!aiConfigured && (
                <small className="muted-note" role="status">
                  {aiStatusMessage}
                </small>
              )}
            </div>

            <i />
          </div>

          <button
            className="nav-item settings"
            onClick={() => setSection("settings")}
            title="Configurações de IA, GitHub e ferramentas"
          >
            <Settings2 size={18} />
            <span>Configurações</span>
          </button>

          <div className="version">
            NEXORA AI
            <span>ANDROID · v{APP_VERSION}</span>
            <button className="update-link" onClick={() => void applyUpdate()}>
              {update ? `Atualização: ${update.tag}` : "Verificar atualização"}
            </button>
            {updateStatus && <em className="update-note">{updateStatus}</em>}
            {update?.notes && (
              <details className="update-notes">
                <summary>Novidades da {update.tag}</summary>
                <pre>{update.notes}</pre>
              </details>
            )}
          </div>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <button
            className="menu-button"
            onClick={() => setDrawer(true)}
            aria-label="Abrir menu"
          >
            <Menu size={21} />
          </button>

          <div className="page-title">{title}</div>

          {messages.length > 0 && (
            <button
              className="tiny"
              onClick={downloadCurrentConversation}
              title="Exportar conversa em Markdown"
              aria-label="Exportar conversa"
            >
              <Download size={12} />
            </button>
          )}

          <div className="top-status">
            {MASCOT_ENABLED ? (
            <button
              type="button"
              className="mascot-toggle"
              onClick={() => setMascotVisibility(!mascotVisible)}
              aria-label={mascotVisible ? "Esconder mascote" : "Mostrar mascote"}
              title={mascotVisible ? "Esconder mascote" : "Mostrar mascote"}
              aria-pressed={mascotVisible}
            >
              {mascotVisible ? <EyeOff size={13} /> : <Eye size={13} />}
            </button>
            ) : null}
            <i />
            <span>{aiProviderId === "opencode"
              ? "OpenCode mode"
              : aiConfigured ? `IA · ${aiProviderLabel}` : "IA não configurada"}</span>
          </div>
        </header>

        {section === "settings" ? (
          <section className="content studio-content">
            <ErrorBoundary label="Configurações" resetKey={section}>
              <Tools />
            </ErrorBoundary>
          </section>
        ) : section === "code" ? (
          <section className="content studio-content code-content">
            <ErrorBoundary label="Code" resetKey={section}>
              <CodeScreen />
            </ErrorBoundary>
          </section>
        ) : (
          <ErrorBoundary label="Chat" resetKey={section}>
          <section className={`content ${
            section === "chat" && messages.length > 0
              ? "has-messages"
              : ""
          }`}>
            {messages.length > 0 ? (
              <div className="chat-thread">
                <div className="chat-messages" aria-live="polite">
                  {messages.map((message, index) => (
                    <div
                      key={index}
                      className={`message-row ${message.role}`}
                    >
                      <div className={`message-avatar${message.role === "assistant" && MASCOT_ENABLED ? " mascot-frame" : ""}`}>
                        {message.role === "assistant"
                          ? (MASCOT_ENABLED ? <MascotAvatar size={27} alt="" /> : <Bot size={17} />)
                          : <Bot size={17} />}
                      </div>

                      <div className="message-bubble">
                        <div className="message-meta">
                          {message.role === "assistant"
                            ? "NEXORA"
                            : "VOCÊ"}
                          {message.role === "assistant" && <CopyButton text={message.content} />}
                        </div>

                        <CollapsibleMessage text={message.content} />

                        {message.files && message.files.length > 0 && (
                          <div className="file-cards">
                            {message.files.map(file => (
                              <div key={file.path} className="file-card">
                                <span className="file-card-icon">
                                  {file.kind === "html" ? <Globe size={16} /> : <FileCode2 size={16} />}
                                </span>
                                <span className="file-card-body">
                                  <b>{fileName(file.path)}</b>
                                  <small>{fileLabel(file.path)} · {formatBytes(file.content.length)}</small>
                                </span>
                                <span className="file-card-actions">
                                  <button
                                    className="small"
                                    onClick={() => {
                                      setPreviewFile({ path: file.path, content: file.content });
                                      setPreviewFiles(message.files ?? []);
                                    }}
                                  >
                                    Abrir
                                  </button>
                                  <button className="tiny" title="Baixar" aria-label="Baixar arquivo" onClick={() => downloadFile(file)}>
                                    <Download size={11} />
                                  </button>
                                  <button
                                    className="tiny"
                                    title="Copiar"
                                    aria-label="Copiar arquivo"
                                    onClick={() => { void navigator.clipboard.writeText(file.content).catch(() => undefined); }}
                                  >
                                    <Copy size={11} />
                                  </button>
                                </span>
                              </div>
                            ))}
                          </div>
                        )}

                        {message.role === "assistant" && (message.provider || message.model) && (
                          <small className="message-info">
                            {[message.provider, message.model, message.ms ? `${(message.ms / 1000).toFixed(1)}s` : ""]
                              .filter(Boolean)
                              .join(" · ")}
                          </small>
                        )}

                        {message.verification && (
                          <small
                            className={message.verified ? "ok-note verification-note" : "warn-note verification-note"}
                            style={{ display: "block", marginTop: 6 }}
                          >
                            {message.verified ? "Verificado" : "Pendências na verificação"}: {" "}
                            {message.verification.slice(0, 180)}
                          </small>
                        )}

                        {message.sources && message.sources.length > 0 && (
                          <div className="message-sources">
                            <span className="muted-note">Fontes:</span>
                            {message.sources.map((source, index) => /^https?:\/\//i.test(source) ? (
                              <a key={`${source}-${index}`} href={source} target="_blank" rel="noreferrer">{source}</a>
                            ) : (
                              <span key={`${source}-${index}`}>{source}</span>
                            ))}
                          </div>
                        )}

                        {message.failures && message.failures.length > 0 && (
                          <small className="muted-note" style={{ display: "block", marginTop: 6 }}>
                            Não consegui abrir: {message.failures.join("; ")}
                          </small>
                        )}
                      </div>
                    </div>
                  ))}

                  {loading && (
                    <div className="message-row assistant">
                      <div className={`message-avatar${MASCOT_ENABLED ? " mascot-frame" : ""}`}>
                        {MASCOT_ENABLED ? <MascotAvatar size={27} alt="" /> : <Bot size={17} />}
                      </div>

                      <div className="message-bubble">
                        <div className="message-meta">
                          NEXORA
                          {busySince && <LiveTimer since={busySince} />}
                        </div>
                        {streamingText ? (
                          <div className="message-text streaming-text">
                            {streamingText}
                            <span className="stream-caret" aria-hidden="true" />
                          </div>
                        ) : liveCode ? null : (
                          <div className="typing-indicator">
                            <span />
                            <span />
                            <span />
                          </div>
                        )}
                        {liveCode && <LiveCodePanel file={liveCode.file} text={liveCode.text} />}
                        {missionLog.length > 0 && (
                          <div className="mission-log">
                            {missionLog.map((event, index) => (
                              <div key={index} className={`mission-line ${event.type}`}>
                                <span className="mission-step">{event.step ? `#${event.step}` : "·"}</span>
                                <span>{event.type === "command" ? `$ ${event.text}` : event.text}</span>
                              </div>
                            ))}
                          </div>
                        )}

                        {liveEvents.length > 0 && (
                          <div className="live-events">
                            {liveEvents.map((text, index) => (
                              <div key={index} className="live-event">{text}</div>
                            ))}
                          </div>
                        )}

                        {permissionRequest && (
                          <div className="permission-card">
                            <div className="permission-head">
                              <b>OpenCode pede permissão</b>
                              <span>{permissionRequest.action} {permissionRequest.resources.join(" ")}</span>
                            </div>
                            {permissionRequest.message && <p className="muted small">{permissionRequest.message}</p>}
                            <div className="row">
                              <button className="primary small" onClick={() => resolvePermission("once")}>Aprovar uma vez</button>
                              <button className="small" onClick={() => resolvePermission("always")}>Sempre</button>
                              <button className="danger small" onClick={() => resolvePermission("reject")}>Rejeitar</button>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  <div ref={endRef} />
                </div>
              </div>
            ) : (
              <div className="welcome">
                <div className="eyebrow">
                  <Sparkles size={13} />
                  SEU ESPAÇO DE CRIAÇÃO
                </div>

                <div className="hero-icon">
                  <NexoraMark size={40} />
                </div>

                <h1>
                  O próximo passo
                  <br />
                  <span>começa com uma ideia.</span>
                </h1>

                <p>
                  Converse, programe e crie projetos com uma IA que te ajuda
                  do começo ao fim — com clareza e no seu ritmo.
                </p>

                <div className="suggestion-row">
                  {["Crie um app completo para mim", "Corrija um bug no meu código", "Explique este código passo a passo", "Crie um site bonito e moderno"].map(suggestion => (
                    <button
                      key={suggestion}
                      className="chip"
                      onClick={() => {
                        setPrompt(suggestion + " ");
                        document.querySelector<HTMLTextAreaElement>(".composer textarea")?.focus();
                      }}
                    >
                      {suggestion}
                    </button>
                  ))}
                </div>

                <p className="muted-note" style={{textAlign:"center", margin:"-4px 0 14px"}}>
                  Pode falar do seu jeito — sem comandos. Ex.: “pesquisa na web sobre…”, “clona esse repo…”, “verifica o projeto”.
                </p>

                <div className="first-steps">
                  <div className="first-steps-head">
                    <b>Primeiros passos</b>
                    <span className="muted small">
                      {[aiConfigured, Boolean(aiSettings.githubToken), conversations.length > 0].filter(Boolean).length} de 3
                    </span>
                  </div>
                  {[
                    { label: "Conectar uma IA", done: aiConfigured, action: () => setSection("settings") },
                    { label: "Conectar o GitHub", done: Boolean(aiSettings.githubToken), action: () => setSection("settings") },
                    { label: "Fazer sua primeira pergunta", done: conversations.length > 0, action: () => document.querySelector<HTMLTextAreaElement>(".composer textarea")?.focus() }
                  ].map(step => (
                    <div key={step.label} className={`first-step ${step.done ? "done" : ""}`}>
                      <span className="first-step-dot">{step.done ? "✓" : "·"}</span>
                      <span>{step.label}</span>
                      {!step.done && <button className="small" onClick={step.action}>Fazer</button>}
                    </div>
                  ))}
                </div>

                <div className="cards">
                  <button onClick={() => setSection("code")}>
                    <Braces />
                    <b>Programar</b>
                    <small>Modo Code máximo com equipe</small>
                  </button>
                </div>

                {runtimeError && (
                  <span className="muted-note">
                    Diagnóstico: {runtimeError}
                  </span>
                )}
              </div>
            )}

            <div className="composer-area">
              {showBuildCta && (
                <div className="build-cta" role="region" aria-label="Construir no Code">
                  <div className="build-cta-text">
                    <b>Quer que a NEXORA construa isso de verdade?</b>
                    <span>
                      No Code ela cria os arquivos do jogo/app, valida sintaxe e referências,
                      revisa as regras e corrige sozinha antes de entregar.
                    </span>
                  </div>
                  <div className="build-cta-actions">
                    <button type="button" className="primary small" onClick={openBuildInCode}>
                      <Braces size={13} /> Construir no Code
                    </button>
                    <button
                      type="button"
                      className="tiny"
                      aria-label="Dispensar sugestão"
                      onClick={() => setDismissedBuildGoal(lastUserText)}
                    >
                      <X size={13} />
                    </button>
                  </div>
                </div>
              )}
              <div className="composer-label">
                <span>ASSISTENTE</span>
                <span className="offline">
                  <i />
                  {aiProviderId === "opencode"
                    ? <span className="opencode-badge"><TerminalSquare size={11} /> OpenCode mode</span>
                    : aiConfigured
                      ? `IA VIA ${aiProviderLabel.toUpperCase()}`
                      : "PROVEDOR DE IA NÃO CONFIGURADO"}
                </span>
              </div>

              <form className="composer" onSubmit={sendMessage}>
                {imageGenOpen && (
                  <div className="image-gen-panel">
                    {imageEditSource && (
                      <div className="image-edit-chip">
                        <img src={imageEditSource.url} alt="Imagem de referência para edição" />
                        <span className="image-gen-note">Editando a imagem: “{imageEditSource.prompt}”</span>
                        <button
                          type="button"
                          className="link-button"
                          onClick={() => { setImageEditSource(null); setImageNote(""); }}
                        >
                          <X size={11} /> Cancelar edição
                        </button>
                      </div>
                    )}
                    <div className="image-gen-row">
                      <input
                        value={imageGenPrompt}
                        onChange={event => setImageGenPrompt(event.target.value)}
                        onKeyDown={event => {
                          if (event.key === "Enter") {
                            event.preventDefault();
                            generateImage();
                          }
                        }}
                        placeholder={imageEditSource
                          ? "Descreva o que mudar (ex.: fundo azul, sorriso maior)"
                          : "Descreva a imagem (ex.: um robô desenhando, pixel art)"}
                        aria-label={imageEditSource ? "Descrição da edição da imagem" : "Descrição da imagem a criar"}
                      />
                      <select
                        value={imageAspectId}
                        onChange={event => setImageAspectId(event.target.value)}
                        aria-label="Proporção da imagem"
                      >
                        {IMAGE_ASPECTS.map(aspect => (
                          <option key={aspect.id} value={aspect.id}>{aspect.label}</option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={generateImage}
                        disabled={!imageGenPrompt.trim() || imageGenStatus === "loading"}
                      >
                        {imageGenStatus === "loading" ? "Gerando..." : imageEditSource ? "Editar imagem" : "Criar imagem"}
                      </button>
                    </div>
                    {generatedImage ? (
                      <>
                        {imageGenStatus === "error" ? (
                          <span className="image-gen-note">Não consegui carregar a imagem gerada. Confira a conexão e tente de novo. </span>
                        ) : imageGenStatus === "loading" ? (
                          <span className="image-gen-note">Gerando imagem, aguarde... </span>
                        ) : null}
                        <img
                          className="image-gen-result"
                          src={generatedImage.url}
                          alt={generatedImage.prompt}
                          onLoad={imageLoaded}
                          onError={() => setImageGenStatus("error")}
                        />
                        <div className="image-gen-links">
                          <a href={generatedImage.url} target="_blank" rel="noreferrer">Abrir imagem</a>
                          <button
                            type="button"
                            className="primary"
                            disabled={imageGenStatus !== "ready" || imageActionBusy !== ""}
                            onClick={() => void handleImageAction("save")}
                          >
                            <Download size={12} /> {imageActionBusy === "save" ? "Salvando..." : "Salvar"}
                          </button>
                          <button
                            type="button"
                            disabled={imageGenStatus !== "ready" || imageActionBusy !== ""}
                            onClick={() => void handleImageAction("share")}
                          >
                            <Upload size={12} /> {imageActionBusy === "share" ? "Compartilhando..." : "Compartilhar"}
                          </button>
                          <button
                            type="button"
                            disabled={imageGenStatus !== "ready" || imageActionBusy !== ""}
                            onClick={() => void handleImageAction("attach")}
                          >
                            <ImagePlus size={12} /> {imageActionBusy === "attach" ? "Anexando..." : "Usar no chat"}
                          </button>
                          <button
                            type="button"
                            disabled={imageGenStatus !== "ready"}
                            onClick={editCurrentImage}
                          >
                            <Sparkles size={12} /> Editar
                          </button>
                          {imageNote && <span className="image-actions-note">{imageNote}</span>}
                          <span className="image-gen-note">Grátis via Pollinations · “{generatedImage.prompt}”</span>
                        </div>
                      </>
                    ) : (
                      <span className="image-gen-note">Grátis via Pollinations. A imagem aparece aqui quando o servidor terminar de gerar.</span>
                    )}
                    {imageHistory.length > 0 && (
                      <div className="image-history">
                        <div className="image-history-head">
                          <span className="image-gen-note">Imagens recentes (salvas só neste dispositivo)</span>
                          <button
                            type="button"
                            className="link-button"
                            onClick={() => { clearImageHistory(); setImageHistory([]); }}
                          >
                            Limpar
                          </button>
                        </div>
                        <div className="image-history-row">
                          {imageHistory.slice().reverse().map(entry => (
                            <div key={entry.id} className="image-history-item">
                              <button
                                type="button"
                                className="image-history-open"
                                title={entry.prompt}
                                aria-label={`Abrir imagem: ${entry.prompt}`}
                                onClick={() => openHistoryImage(entry)}
                              >
                                <img src={entry.url} alt={entry.prompt} loading="lazy" />
                              </button>
                              <div className="image-history-actions">
                                <button type="button" className="link-button" onClick={() => editHistoryImage(entry)}>Editar</button>
                                <button
                                  type="button"
                                  className="link-button"
                                  aria-label="Remover do histórico"
                                  onClick={() => setImageHistory(removeImageHistory(entry.id))}
                                >
                                  <X size={11} />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {imageAttachments.length > 0 && (
                  <>
                    <div className="attachment-row">
                      {imageAttachments.map((image, index) => (
                        <span key={`${image.name}-${index}`} className="image-attach-chip">
                          <img className="image-attach-thumb" src={image.dataUrl} alt={image.name} />
                          {image.name}
                          <button
                            type="button"
                            aria-label={`Remover ${image.name}`}
                            onClick={() => setImageAttachments(previous => previous.filter((_, i) => i !== index))}
                          >
                            <X size={11} />
                          </button>
                        </span>
                      ))}
                    </div>
                    <div className="image-vision-hint">
                      {modelMaySupportVision(aiModel)
                        ? `Modelo ${aiModel} parece aceitar imagens.`
                        : `Atenção: o modelo atual (${aiModel}) pode não aceitar imagens. Se a resposta disser que não vê, use um modelo com visão (ex.: gpt-4o) ou um servidor local com visão.`}
                    </div>
                  </>
                )}

                {attachments.length > 0 && (
                  <div className="attachment-row">
                    {attachments.map((file, index) => (
                      <span key={`${file.name}-${index}`} className="attachment-chip">
                        <Paperclip size={11} /> {file.name}
                        <button
                          type="button"
                          aria-label={`Remover ${file.name}`}
                          onClick={() => setAttachments(previous => previous.filter((_, i) => i !== index))}
                        >
                          <X size={11} />
                        </button>
                      </span>
                    ))}
                  </div>
                )}

                <textarea
                  ref={composerRef}
                  value={prompt}
                  onChange={event => {
                    setPrompt(event.target.value);
                    const el = event.target;
                    el.style.height = "auto";
                    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
                  }}
                  onKeyDown={event => {
                    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      void send(prompt);
                    }
                  }}
                  onFocus={event => {
                    const target = event.target;
                    setTimeout(() => {
                      try { target.scrollIntoView({ block: "nearest", behavior: "smooth" }); } catch { /* noop */ }
                    }, 300);
                  }}
                  placeholder="Escreva sua ideia... (Enter envia, Shift+Enter quebra linha)"
                  enterKeyHint="send"
                  rows={2}
                />

                <div className="composer-bottom">
                  <span className="speed-row">
                    <input
                      ref={fileInputRef}
                      type="file"
                      multiple
                      hidden
                      accept=".txt,.md,.json,.ts,.tsx,.js,.jsx,.py,.java,.kt,.go,.rs,.css,.html,.xml,.yml,.yaml,.toml,.sql,.sh,.c,.h,.cpp,.vue,.svelte"
                      onChange={event => { void attachFiles(event.target.files); event.target.value = ""; }}
                    />
                    <button
                      type="button"
                      className="attach-button"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={loading}
                      title="Anexar arquivo de texto"
                      aria-label="Anexar arquivo"
                    >
                      <Paperclip size={14} />
                    </button>
                    <input
                      ref={imageInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      multiple
                      hidden
                      onChange={event => { void attachImages(event.target.files); event.target.value = ""; }}
                    />
                    <button
                      type="button"
                      className="attach-button"
                      onClick={() => imageInputRef.current?.click()}
                      disabled={loading}
                      title="Anexar imagem para o modelo analisar"
                      aria-label="Anexar imagem"
                    >
                      <ImagePlus size={14} />
                    </button>
                    <button
                      type="button"
                      className={`attach-button${imageGenOpen ? " active" : ""}`}
                      onClick={() => setImageGenOpen(previous => !previous)}
                      disabled={loading}
                      title="Criar imagem"
                      aria-label="Criar imagem"
                    >
                      <Sparkles size={14} />
                    </button>
                    {loading
                      ? "NEXORA está processando..."
                      : `Provedor: ${aiProviderLabel} · modelo: ${aiModel}`}

                  </span>

                  {loading ? (
                    <button
                      type="button"
                      className="stop-button"
                      onClick={stopGeneration}
                      aria-label="Parar geração"
                      title="Parar"
                    >
                      <Square size={14} />
                    </button>
                  ) : (
                    <button
                      type="submit"
                      disabled={!prompt.trim()}
                      aria-label="Enviar mensagem"
                    >
                      <ArrowUp size={19} />
                    </button>
                  )}
                </div>
              </form>

              {!aiConfigured && (
                <div className="chat-error" role="status">
                  <b>Provedor de IA não configurado</b>
                  <span>{aiStatusMessage}</span>
                  <button className="small" style={{ alignSelf: "flex-start", marginTop: 4 }} onClick={() => setSection("settings")}>
                    Configurar agora
                  </button>
                </div>
              )}

              {storageWarning && (
                <div className="chat-error" role="alert">
                  <b>Armazenamento</b>
                  <span>{storageWarning}</span>
                  <button className="small" style={{ alignSelf: "flex-start", marginTop: 4 }} onClick={() => setStorageWarning("")}>
                    Fechar
                  </button>
                </div>
              )}

              {attachError && (
                <div className="chat-error" role="status">
                  <b>Anexo</b>
                  <span>{attachError}</span>
                </div>
              )}

              {error && (
                <div className="chat-error" role="alert">
                  <b>Não foi possível obter uma resposta.</b>
                  <span>{error}</span>
                  <button className="small" style={{ alignSelf: "flex-start", marginTop: 4 }} onClick={retryLast}>
                    <RefreshCw size={12} /> Tentar de novo
                  </button>
                </div>
              )}

              <p className="footnote">
                NEXORA AI · Respostas reais, sem simulações. · /sh comando · /agente objetivo (terminal autônomo)
              </p>
            </div>
          </section>
          </ErrorBoundary>
        )}
      </main>

      {previewFile && (
        <FilePreview
          file={previewFile}
          files={previewFiles}
          onClose={() => { setPreviewFile(null); setPreviewFiles([]); }}
        />
      )}

      {MASCOT_ENABLED ? (
      <NexoraMascot
        state={mascotState}
        expression={mascotExpression}
        visible={mascotVisible && section === "chat"}
        speech={mascotMessage}
        onHide={() => setMascotVisibility(false)}
        onBoop={boopMascot}
      />
      ) : null}
    </div>
  );
}
