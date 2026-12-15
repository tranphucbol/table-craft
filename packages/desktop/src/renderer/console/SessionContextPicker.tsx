import { useEffect } from "react";
import type { SessionOption, SessionSetting } from "@table-craft/desktop/engine/protocol.js";
import { invoke } from "@table-craft/desktop/renderer/actions/index.js";
import { SESSION_CONTEXT_ACTION_IDS } from "@table-craft/desktop/renderer/actions/sessionContextActions.js";
import { switchBlocked } from "@table-craft/desktop/renderer/model/namespaceSwitcher.js";
import type { ConsoleSession } from "@table-craft/desktop/renderer/state/consoles.js";
import { optionsKey, useSessionContext } from "@table-craft/desktop/renderer/state/sessionContext.js";
import { Dropdown, type DropdownOption } from "@table-craft/desktop/renderer/ui/Dropdown.js";

const NO_VALUE = "";
const EMPTY_OPTIONS: readonly SessionOption[] = [];

/**
 * What the dropdown lists: the values read when it opened, or only the current one before that, so
 * the trigger shows it without a round trip. A setting with no value shows "No <setting>", which
 * cannot be picked.
 */
export function contextChoices(setting: SessionSetting, options: readonly SessionOption[]): DropdownOption[] {
  const listed: DropdownOption[] = options.map((option) => ({
    value: option.value,
    label: option.value,
    ...(option.detail === null ? {} : { detail: option.detail }),
  }));
  const current = setting.current;
  const missing = current !== null && !options.some((option) => option.value === current);
  const head: DropdownOption[] =
    current === null
      ? [{ value: NO_VALUE, label: `No ${setting.label.toLowerCase()}`, disabled: true }]
      : missing
        ? [{ value: current, label: current }]
        : [];
  return [...head, ...listed];
}

function SettingDropdown({
  session,
  sessionId,
  setting,
  blocked,
  failure,
}: {
  readonly session: ConsoleSession;
  readonly sessionId: string;
  readonly setting: SessionSetting;
  readonly blocked: string | null;
  readonly failure: string | null;
}) {
  const options = useSessionContext((state) => state.options[optionsKey(sessionId, setting.key)] ?? EMPTY_OPTIONS);
  return (
    <Dropdown
      label={setting.label}
      title={blocked ?? failure ?? setting.label}
      testId={`console-session-context-${setting.key}`}
      variant="inline"
      tone={failure === null ? "ink" : "warning"}
      className="min-w-0"
      value={setting.current ?? NO_VALUE}
      options={contextChoices(setting, options)}
      disabled={blocked !== null}
      onOpenChange={(open) => {
        if (open) void useSessionContext.getState().list(session.datasourceId, sessionId, setting.key);
      }}
      onChange={(value) => void invoke(SESSION_CONTEXT_ACTION_IDS.setSessionContext, { key: setting.key, value })}
    />
  );
}

/**
 * The console's role and warehouse, or whatever other settings the plugin lists (decision 179), as
 * toolbar dropdowns beside the namespace. A change applies to this console's session only.
 */
export function SessionContextPicker({ session }: { readonly session: ConsoleSession }) {
  const sessionId = session.sessionId;
  const settings = useSessionContext((state) => (sessionId === null ? undefined : state.settings[sessionId]));
  const error = useSessionContext((state) => (sessionId === null ? undefined : state.errors[sessionId]));
  useEffect(() => {
    if (sessionId !== null) void useSessionContext.getState().load(session.datasourceId, sessionId);
  }, [sessionId, session.datasourceId]);
  if (sessionId === null || settings === undefined) return null;
  const blocked = switchBlocked(session);
  const failure = error === undefined ? null : `${error.message} ${error.hint}`;
  return (
    <span data-testid="console-session-context" className="flex min-w-0 items-center gap-1">
      {settings.map((setting) => (
        <SettingDropdown
          key={setting.key}
          session={session}
          sessionId={sessionId}
          setting={setting}
          blocked={blocked}
          failure={failure}
        />
      ))}
    </span>
  );
}
