import test from "node:test";
import assert from "node:assert/strict";

import { reportStorageError, subscribeStorageErrors } from "../src/app/storageEvents.ts";

test("aviso de armazenamento chega aos inscritos", () => {
  const received: string[] = [];
  const listeners = new Set<(event: { detail?: unknown }) => void>();
  const fakeWindow = {
    addEventListener: (_: string, listener: (event: { detail?: unknown }) => void) => listeners.add(listener),
    removeEventListener: (_: string, listener: (event: { detail?: unknown }) => void) => listeners.delete(listener),
    dispatchEvent: (event: { detail?: unknown }) => {
      for (const listener of listeners) listener(event);
      return true;
    }
  };
  const originalWindow = globalThis.window;
  const originalCustomEvent = globalThis.CustomEvent;

  (globalThis as Record<string, unknown>).window = fakeWindow;
  (globalThis as Record<string, unknown>).CustomEvent = class {
    detail: unknown;
    constructor(_: string, init?: { detail?: unknown }) { this.detail = init?.detail; }
  };

  try {
    const unsubscribe = subscribeStorageErrors(detail => received.push(detail));
    reportStorageError("armazenamento cheio");
    reportStorageError("projetos não salvos");
    unsubscribe();
    reportStorageError("depois de sair");

    assert.deepEqual(received, ["armazenamento cheio", "projetos não salvos"]);
  } finally {
    (globalThis as Record<string, unknown>).window = originalWindow;
    (globalThis as Record<string, unknown>).CustomEvent = originalCustomEvent;
  }
});
