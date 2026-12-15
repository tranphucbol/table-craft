import type { McpDatasourceProposalView } from "@table-craft/desktop/settings/mcp.js";
import { create } from "zustand";

/** What the Data Sources dialog opens on; a proposal opens as a draft the user reviews (decision 180). */
export type DialogTarget =
  | { readonly kind: "edit"; readonly id: string | null }
  | { readonly kind: "new"; readonly pluginId: string | null; readonly folder: string }
  | { readonly kind: "duplicate"; readonly id: string }
  | { readonly kind: "proposal"; readonly proposal: McpDatasourceProposalView };

export interface DataSourcesDialogState {
  /** Null while closed; a new object each time it opens, so the dialog starts fresh. */
  readonly target: DialogTarget | null;
  readonly show: (target: DialogTarget) => void;
  readonly hide: () => void;
}

export const useDataSourcesDialog = create<DataSourcesDialogState>()((set) => ({
  target: null,
  show: (target) => set({ target }),
  hide: () => set({ target: null }),
}));
