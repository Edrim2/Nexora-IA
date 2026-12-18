import { useCallback, useEffect, useState } from "react";
import {
  loadAiSettings,
  saveAiSettings,
  subscribeAiSettings,
  type AiSettings
} from "./aiSettings.ts";

export function useAiSettings() {
  const [settings, setSettings] = useState<AiSettings>(() => loadAiSettings());

  useEffect(() => {
    setSettings(loadAiSettings());
    return subscribeAiSettings(next => setSettings(next));
  }, []);

  const update = useCallback((patch: Partial<AiSettings>) => {
    const next = saveAiSettings({ ...loadAiSettings(), ...patch });
    setSettings(next);
    return next;
  }, []);

  const replace = useCallback((next: AiSettings) => {
    const saved = saveAiSettings(next);
    setSettings(saved);
    return saved;
  }, []);

  return { settings, update, replace };
}
