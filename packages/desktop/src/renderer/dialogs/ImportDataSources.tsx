import * as Dialog from "@radix-ui/react-dialog";
import { useEffect, useRef, useState } from "react";
import type {
  BridgeFailure,
  ImportPreview,
  ImportPreviewRequest,
  ImportProgress,
  ImportRow,
  ImportSource,
  ImportSummary,
  InvokeResult,
} from "@table-craft/desktop/preload/bridge.js";
import { bridge } from "@table-craft/desktop/renderer/bridge.js";
import {
  Button,
  Check,
  CONTENT_CLASS,
  DialogHeader,
  OVERLAY_CLASS,
  TextInput,
} from "@table-craft/desktop/renderer/dialogs/parts.js";
import {
  PASSWORD_LABELS,
  STATUS_LABELS,
  allSelected,
  asksKeychain,
  filePreviewRequest,
  initialSelection,
  type FileUnlock,
  selectedKeys,
  sourceDetail,
  summaryNotes,
  summaryText,
  toggled,
} from "@table-craft/desktop/renderer/model/importDataSources.js";
import { useDatasources } from "@table-craft/desktop/renderer/state/datasources.js";
import {
  useImportDataSourcesDialog,
  type ImportDataSourcesRequest,
  type ReadyImportPreview as ReadyPreview,
} from "@table-craft/desktop/renderer/state/importDataSourcesDialog.js";
import { cn } from "@table-craft/desktop/renderer/ui/cn.js";
import { MissingPlugin } from "@table-craft/desktop/renderer/ui/MissingPlugin.js";

type Step =
  | { readonly kind: "source" }
  | { readonly kind: "choose"; readonly preview: ReadyPreview }
  | { readonly kind: "import"; readonly preview: ReadyPreview }
  | { readonly kind: "done"; readonly summary: ImportSummary };

const BROWSE_TITLE = "Import Data Sources from a File";
const FILE_FIELD_ID = "import-datasources-file";
const FILE_FORMATS_ID = "import-datasources-file-formats";
const PASSPHRASE_FIELD_ID = "import-datasources-passphrase";
interface PassphraseState {
  readonly needed: boolean;
  readonly error: string | null;
  readonly skippable: boolean;
}

const NO_PASSPHRASE: PassphraseState = { needed: false, error: null, skippable: false };
const KEYCHAIN_NOTE = "The system may ask once for each password; on macOS click Allow, not Always Allow.";

function SourceCard({
  source,
  busy,
  onPick,
}: {
  readonly source: ImportSource;
  readonly busy: boolean;
  readonly onPick: () => void;
}) {
  return (
    <button
      type="button"
      data-testid={`import-source-${source.app}`}
      disabled={busy}
      className="flex min-w-0 flex-col items-start gap-1 rounded border border-line bg-canvas p-gap text-left hover:bg-hover disabled:opacity-50 disabled:hover:bg-canvas"
      onClick={onPick}
    >
      <span className="font-semibold">{source.label}</span>
      <span>{sourceDetail(source)}</span>
      {source.locations.map((location) => (
        <span key={location} className="w-full truncate text-ink-muted" title={location}>
          {location}
        </span>
      ))}
      <span className="text-ink-muted">Passwords: {source.passwords}</span>
    </button>
  );
}

/**
 * The apps with nothing to import, on one line: a card each would fill the dialog with dead ends.
 * Each stays a disabled button, and its tooltip names where TableCraft looked.
 */
function MissingSources({ sources }: { readonly sources: readonly ImportSource[] }) {
  if (sources.length === 0) return null;
  return (
    <p className="flex flex-wrap items-baseline gap-x-cell text-ink-muted">
      <span>Not found on this computer:</span>
      {sources.map((source) => (
        <span key={source.app} title={source.locations.map((location) => `Looked in ${location}`).join("\n")}>
          <button type="button" data-testid={`import-source-${source.app}`} disabled>
            {source.label}
          </button>
        </span>
      ))}
    </p>
  );
}

function RowsTable({
  rows,
  selection,
  onToggle,
}: {
  readonly rows: readonly ImportRow[];
  readonly selection: ReadonlySet<string>;
  readonly onToggle: (key: string, on: boolean) => void;
}) {
  return (
    <div data-testid="import-rows" className="min-h-0 flex-1 overflow-auto rounded border border-line bg-canvas">
      <table className="w-full border-collapse">
        <thead className="sticky top-0 bg-panel text-left">
          <tr>
            <th className="w-8 border-b border-line px-cell" />
            <th className="border-b border-line px-cell font-semibold">Name</th>
            <th className="border-b border-line px-cell font-semibold">Type</th>
            <th className="border-b border-line px-cell font-semibold">Target</th>
            <th className="border-b border-line px-cell font-semibold">User</th>
            <th className="border-b border-line px-cell font-semibold">Folder</th>
            <th className="border-b border-line px-cell font-semibold">Password</th>
            <th className="border-b border-line px-cell font-semibold">Notes</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const status = STATUS_LABELS[row.status];
            const notes = [...(status === null ? [] : [status]), ...row.warnings];
            return (
              <tr
                key={row.key}
                data-testid="import-row"
                data-status={row.status}
                className={cn("align-top", row.status === "unsupported" && "text-ink-muted")}
              >
                <td className="px-cell">
                  <input
                    type="checkbox"
                    aria-label={`Import ${row.name}`}
                    disabled={row.status === "unsupported"}
                    checked={selection.has(row.key)}
                    onChange={(event) => onToggle(row.key, event.target.checked)}
                  />
                </td>
                <td className="max-w-48 truncate px-cell" title={row.name}>
                  {row.name}
                </td>
                <td className="px-cell whitespace-nowrap">
                  <span className="rounded bg-raised px-1">{row.pluginName}</span>
                </td>
                <td className="max-w-56 truncate px-cell font-editor" title={row.target}>
                  {row.target}
                </td>
                <td className="max-w-32 truncate px-cell">{row.user ?? ""}</td>
                <td className="max-w-32 truncate px-cell" title={row.folder ?? ""}>
                  {row.folder ?? ""}
                </td>
                <td className="px-cell whitespace-nowrap" data-testid="import-password">
                  {PASSWORD_LABELS[row.password]}
                </td>
                <td className="max-w-72 px-cell">
                  {notes.map((note) => (
                    <span
                      key={note}
                      className={cn("block", row.status === "ready" ? "text-ink-muted" : "text-warning")}
                    >
                      {note}
                    </span>
                  ))}
                  {row.status === "unsupported" && row.pluginId !== null ? (
                    <MissingPlugin pluginId={row.pluginId} />
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Failure({ failure }: { readonly failure: BridgeFailure | null }) {
  if (failure === null) return null;
  return (
    <p role="alert" className="text-danger">
      {failure.message} <span className="text-ink-muted">{failure.hint}</span>
    </p>
  );
}

/**
 * Import Data Sources (plans 035, 040, 143, 150): pick DataGrip, TablePro, MySQL Workbench, Beekeeper Studio or a file, tick the
 * connections, then import them. Main reads the other apps' files and secrets; this view only sees rows.
 */
function Wizard({ start }: { readonly start: ImportDataSourcesRequest | null }) {
  const hide = useImportDataSourcesDialog((state) => state.hide);
  const pasted = start !== null && "preview" in start ? start : null;
  const app = start !== null && "app" in start ? start.app : null;
  const [step, setStep] = useState<Step>(
    pasted === null ? { kind: "source" } : { kind: "choose", preview: pasted.preview },
  );
  const [sources, setSources] = useState<readonly ImportSource[] | null>(null);
  const [failure, setFailure] = useState<BridgeFailure | null>(null);
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState("");
  const [passphrase, setPassphrase] = useState<PassphraseState>(NO_PASSPHRASE);
  const [passphraseText, setPassphraseText] = useState("");
  const [selection, setSelection] = useState<ReadonlySet<string>>(() =>
    pasted === null ? new Set() : initialSelection(pasted.preview.rows),
  );
  const [importPasswords, setImportPasswords] = useState(true);
  const [topFolder, setTopFolder] = useState(true);
  const [progress, setProgress] = useState<ImportProgress | null>(null);

  useEffect(() => {
    let current = true;
    void bridge()
      .importScan()
      .then((answer) => {
        if (!current) return;
        if (!answer.ok) {
          setFailure(answer.error);
          return;
        }
        setSources(answer.value);
        if (app !== null && answer.value.some((source) => source.app === app && source.found))
          void preview({ source: app });
      });
    return () => {
      current = false;
    };
    // The app is fixed for the dialog's session; `preview` only reads refs and setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => bridge().onImportProgress(setProgress), []);

  const lastRequest = useRef<ImportPreviewRequest | null>(pasted?.request ?? null);
  // Installing a missing plugin from a row reads the source again, so its rows become importable.
  useEffect(() => {
    if (step.kind !== "choose") return;
    const missing = new Set(
      step.preview.rows.flatMap((row) => (row.status === "unsupported" && row.pluginId !== null ? [row.pluginId] : [])),
    );
    if (missing.size === 0) return;
    return useDatasources.subscribe((state) => {
      const request = lastRequest.current;
      const installed = state.plugins.some((plugin) => missing.has(plugin.id) && plugin.unavailableReason === null);
      if (installed && request !== null) {
        missing.clear();
        void preview(request);
      }
    });
  }, [step]);

  async function preview(request: ImportPreviewRequest): Promise<void> {
    lastRequest.current = request;
    setBusy(true);
    setFailure(null);
    let answer: InvokeResult<ImportPreview>;
    try {
      answer = await bridge().importPreview(request);
    } finally {
      setBusy(false);
    }
    if (!answer.ok) {
      setFailure(answer.error);
      return;
    }
    const value = answer.value;
    if (value.status === "ready") {
      setPassphraseText("");
      setPassphrase(NO_PASSPHRASE);
      setSelection(initialSelection(value.rows));
      setStep({ kind: "choose", preview: value });
      return;
    }
    setPassphrase({
      needed: true,
      error: value.status === "wrongPassphrase" ? value.message : null,
      skippable: value.skippable,
    });
  }

  async function browse(): Promise<void> {
    const picked = await bridge().chooseFile(BROWSE_TITLE);
    if (picked.ok && picked.value !== null) {
      setFile(picked.value);
      setPassphrase(NO_PASSPHRASE);
      await preview({ source: "file", path: picked.value });
    }
  }

  function readFile(unlock: FileUnlock): void {
    const path = file.trim();
    if (path === "") return;
    void preview(filePreviewRequest(path, unlock));
  }

  async function run(chosen: ReadyPreview): Promise<void> {
    setProgress(null);
    setFailure(null);
    setStep({ kind: "import", preview: chosen });
    const answer = await bridge().importRun({
      previewId: chosen.previewId,
      keys: selectedKeys(chosen.rows, selection),
      importPasswords,
      topFolder,
    });
    if (answer.ok) setStep({ kind: "done", summary: answer.value });
    else {
      setFailure(answer.error);
      setStep({ kind: "choose", preview: chosen });
    }
  }

  function finish(summary: ImportSummary): void {
    const first = summary.ids[0];
    if (first !== undefined) useDatasources.getState().select({ kind: "datasource", id: first });
    hide();
  }

  return (
    <div className={cn("flex min-h-0 flex-col", step.kind === "choose" && "h-dialog-height")}>
      <DialogHeader title="Import Data Sources" dialog="Import Data Sources" />
      <div className="flex min-h-0 flex-1 flex-col gap-gap p-gap">
        {step.kind === "source" ? (
          <>
            <p className="text-ink-muted">Copy connections from another app. Nothing in it is changed.</p>
            <div className="flex flex-col gap-gap" data-testid="import-sources">
              {sources === null ? (
                <span className="text-ink-muted">Looking for other apps…</span>
              ) : (
                <>
                  {sources.some((source) => source.found) ? (
                    <div className="grid grid-cols-2 gap-gap">
                      {sources
                        .filter((source) => source.found)
                        .map((source) => (
                          <SourceCard
                            key={source.app}
                            source={source}
                            busy={busy}
                            onPick={() => void preview({ source: source.app })}
                          />
                        ))}
                    </div>
                  ) : null}
                  <MissingSources sources={sources.filter((source) => !source.found)} />
                </>
              )}
            </div>
            <form
              className="flex flex-col gap-cell"
              onSubmit={(event) => {
                event.preventDefault();
                readFile(passphrase.needed ? { kind: "passphrase", passphrase: passphraseText } : { kind: "plain" });
              }}
            >
              <label htmlFor={FILE_FIELD_ID}>File</label>
              <div className="flex items-center gap-cell">
                <TextInput
                  id={FILE_FIELD_ID}
                  data-testid="import-datasources-file"
                  aria-describedby={FILE_FORMATS_ID}
                  className="flex-1"
                  value={file}
                  onChange={(event) => {
                    setFile(event.target.value);
                    setPassphrase(NO_PASSPHRASE);
                  }}
                />
                <Button disabled={busy} onClick={() => void browse()}>
                  From a file…
                </Button>
                <Button type="submit" disabled={busy || file.trim() === ""}>
                  Read
                </Button>
              </div>
              <p id={FILE_FORMATS_ID} className="text-ink-muted">
                TableCraft .json, TablePro .tablepro, DataGrip dataSources.xml, MySQL Workbench connections.xml or
                Backup Connections .zip, Beekeeper Studio app.db
              </p>
              {passphrase.needed ? (
                <div className="flex items-center gap-cell">
                  <label htmlFor={PASSPHRASE_FIELD_ID} className="text-ink-muted">
                    Passphrase
                  </label>
                  <TextInput
                    id={PASSPHRASE_FIELD_ID}
                    data-testid="import-passphrase"
                    type="password"
                    autoFocus
                    className="flex-1"
                    aria-invalid={passphrase.error !== null}
                    value={passphraseText}
                    onChange={(event) => setPassphraseText(event.target.value)}
                  />
                  <Button type="submit" variant="primary" disabled={busy || passphraseText === ""}>
                    Unlock
                  </Button>
                  {passphrase.skippable ? (
                    <Button
                      data-testid="import-skip-passwords"
                      disabled={busy}
                      onClick={() => readFile({ kind: "skipSecrets" })}
                    >
                      Import without passwords
                    </Button>
                  ) : null}
                </div>
              ) : null}
              {passphrase.needed ? (
                <p
                  data-testid="import-passphrase-note"
                  className={passphrase.error === null ? "text-ink-muted" : "text-danger"}
                >
                  {passphrase.error ??
                    (passphrase.skippable
                      ? "This file's passwords are encrypted; enter the passphrase, or import without them."
                      : "This file is encrypted; enter the passphrase it was exported with.")}
                </p>
              ) : null}
            </form>
            {busy ? <p className="text-ink-muted">Reading…</p> : null}
          </>
        ) : step.kind === "choose" ? (
          <>
            <div className="flex items-center gap-cell">
              <span className="text-ink-muted">
                {String(selectedKeys(step.preview.rows, selection).length)} of {String(step.preview.rows.length)}{" "}
                selected
              </span>
              <Button onClick={() => setSelection(allSelected(step.preview.rows))}>Select All</Button>
              <Button onClick={() => setSelection(new Set())}>Select None</Button>
            </div>
            <RowsTable
              rows={step.preview.rows}
              selection={selection}
              onToggle={(key, on) => setSelection((current) => toggled(current, key, on))}
            />
            <div className="flex flex-wrap items-center gap-x-gap">
              <Check label="Import passwords" checked={importPasswords} onChange={setImportPasswords} />
              <Check
                label={`Put them in a “${step.preview.topFolder}” folder`}
                checked={topFolder}
                onChange={setTopFolder}
              />
            </div>
            {asksKeychain(step.preview.rows, selection, importPasswords) ? (
              <p className="text-ink-muted">{KEYCHAIN_NOTE}</p>
            ) : null}
          </>
        ) : step.kind === "import" ? (
          <div className="flex flex-col gap-cell" data-testid="import-progress">
            <span>{progress?.message ?? "Importing…"}</span>
            <progress
              className="w-full"
              max={progress?.total ?? 1}
              value={progress?.done ?? 0}
              aria-label="Import progress"
            />
          </div>
        ) : (
          <div className="flex flex-col gap-cell" data-testid="import-summary">
            <span>{summaryText(step.summary)}</span>
            {summaryNotes(step.summary).map((note) => (
              <span key={note} className="text-ink-muted">
                {note}
              </span>
            ))}
          </div>
        )}
        <Failure failure={failure} />
      </div>
      <div className="flex shrink-0 items-center justify-end gap-gap border-t border-line p-gap">
        {step.kind === "choose" ? (
          <>
            <Button onClick={() => setStep({ kind: "source" })}>Back</Button>
            <span className="flex-1" />
            <Button onClick={hide}>Cancel</Button>
            <Button
              variant="primary"
              disabled={selectedKeys(step.preview.rows, selection).length === 0}
              onClick={() => void run(step.preview)}
            >
              Import
            </Button>
          </>
        ) : step.kind === "import" ? (
          <Button onClick={() => void bridge().importCancel()}>Cancel</Button>
        ) : step.kind === "done" ? (
          <Button variant="primary" autoFocus onClick={() => finish(step.summary)}>
            Done
          </Button>
        ) : (
          <Button onClick={hide}>Cancel</Button>
        )}
      </div>
    </div>
  );
}

export function ImportDataSourcesDialog() {
  const session = useImportDataSourcesDialog((state) => state.session);
  const start = useImportDataSourcesDialog((state) => state.start);
  return (
    <Dialog.Root
      open={session !== null}
      onOpenChange={(open) => {
        if (!open) useImportDataSourcesDialog.getState().hide();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className={OVERLAY_CLASS} />
        <Dialog.Content
          aria-describedby={undefined}
          className={cn(CONTENT_CLASS, "flex max-h-[95vh] w-dialog max-w-[95vw] flex-col overflow-hidden")}
          onInteractOutside={(event) => event.preventDefault()}
        >
          {session === null ? null : <Wizard key={session} start={start} />}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
