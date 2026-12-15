import { create } from "zustand";
import type { EngineError, SessionOption, SessionSetting } from "@table-craft/desktop/engine/protocol.js";
import { EngineRequestError, type EngineClient } from "@table-craft/desktop/renderer/engine/client.js";
import { useDatasources } from "@table-craft/desktop/renderer/state/datasources.js";

/**
 * Each console session's settings other than its namespace, such as role and warehouse (decision
 * 179), by session id: a setting belongs to one session, so two consoles may differ.
 */
export interface SessionContextState {
  readonly settings: Readonly<Record<string, readonly SessionSetting[]>>;
  /** The values each setting can take, by `optionsKey`; read when its dropdown opens. */
  readonly options: Readonly<Record<string, readonly SessionOption[]>>;
  /** Why the last read or change on a session failed; cleared by the next one that works. */
  readonly errors: Readonly<Record<string, EngineError>>;
  /** Keeps settings the engine read after a statement that may have changed one. */
  readonly note: (sessionId: string, settings: readonly SessionSetting[]) => void;
  readonly load: (datasourceId: string, sessionId: string) => Promise<void>;
  readonly list: (datasourceId: string, sessionId: string, key: string) => Promise<void>;
  readonly set: (datasourceId: string, sessionId: string, key: string, value: string) => Promise<void>;
  readonly forget: (sessionId: string) => void;
}

export interface SessionContextDependencies {
  readonly connect: (datasourceId: string) => Promise<EngineClient>;
}

const RETRY_HINT = "Open the list again to retry.";

export function optionsKey(sessionId: string, key: string): string {
  return `${sessionId}\u0000${key}`;
}

function toEngineError(cause: unknown): EngineError {
  if (cause instanceof EngineRequestError) return { code: cause.code, message: cause.message, hint: cause.hint };
  return { code: "internal", message: cause instanceof Error ? cause.message : String(cause), hint: RETRY_HINT };
}

function without<T>(record: Readonly<Record<string, T>>, key: string): Readonly<Record<string, T>> {
  if (!(key in record)) return record;
  const { [key]: _removed, ...rest } = record;
  return rest;
}

export function createSessionContextStore(dependencies: SessionContextDependencies) {
  return create<SessionContextState>()((set) => {
    function noted(sessionId: string, settings: readonly SessionSetting[]): void {
      set((state) => ({
        settings: { ...state.settings, [sessionId]: settings },
        errors: without(state.errors, sessionId),
      }));
    }

    function failed(sessionId: string, cause: unknown): void {
      set((state) => ({ errors: { ...state.errors, [sessionId]: toEngineError(cause) } }));
    }

    return {
      settings: {},
      options: {},
      errors: {},
      note: noted,
      async load(datasourceId, sessionId) {
        try {
          const client = await dependencies.connect(datasourceId);
          noted(sessionId, await client.call("sessionContext.settings", { sessionId }));
        } catch (cause) {
          failed(sessionId, cause);
        }
      },
      async list(datasourceId, sessionId, key) {
        try {
          const client = await dependencies.connect(datasourceId);
          const options = await client.call("sessionContext.options", { sessionId, key });
          set((state) => ({ options: { ...state.options, [optionsKey(sessionId, key)]: options } }));
        } catch (cause) {
          failed(sessionId, cause);
        }
      },
      async set(datasourceId, sessionId, key, value) {
        try {
          const client = await dependencies.connect(datasourceId);
          noted(sessionId, await client.call("sessionContext.set", { sessionId, key, value }));
        } catch (cause) {
          failed(sessionId, cause);
        }
      },
      forget(sessionId) {
        const prefix = optionsKey(sessionId, "");
        set((state) => ({
          settings: without(state.settings, sessionId),
          errors: without(state.errors, sessionId),
          options: Object.fromEntries(Object.entries(state.options).filter(([key]) => !key.startsWith(prefix))),
        }));
      },
    };
  });
}

export const useSessionContext = createSessionContextStore({
  connect: (id) => useDatasources.getState().connect(id),
});
