/** What Manage Shown Schemas saves for a datasource that also lists discovered databases (decision 177). */
export interface ShownChoice {
  /** Undefined lists every namespace of the source's own session. */
  readonly shownNamespaces: readonly string[] | undefined;
  readonly shownDatabases: readonly string[];
}

export interface ShownLists {
  /** The top-level namespaces of the source's own session; its own database is one of them. */
  readonly namespaces: readonly string[];
  /** Every database discovery found, the source's own included. */
  readonly databases: readonly string[];
}

/** The databases that open as siblings: those discovery found that are not the source's own namespaces. */
export function siblingDatabases(lists: ShownLists): readonly string[] {
  const own = new Set(lists.namespaces);
  return lists.databases.filter((name) => !own.has(name));
}

/**
 * Splits the picker's checked names into namespaces and sibling databases. A database saved before
 * but missing from `lists`, such as while discovery has not answered yet, stays selected.
 */
export function splitShown(
  names: readonly string[] | undefined,
  lists: ShownLists,
  previous: readonly string[] | undefined,
): ShownChoice {
  const siblings = siblingDatabases(lists);
  const known = new Set([...lists.namespaces, ...lists.databases]);
  const kept = (previous ?? []).filter((name) => !known.has(name));
  if (names === undefined) return { shownNamespaces: undefined, shownDatabases: [...siblings, ...kept] };
  const sibling = new Set(siblings);
  return {
    shownNamespaces: names.filter((name) => !sibling.has(name)),
    shownDatabases: [...names.filter((name) => sibling.has(name)), ...kept],
  };
}

/** The picker's checked names, undefined (All) when every namespace and every sibling is shown. */
export function initialShown(
  shownNamespaces: readonly string[] | undefined,
  shownDatabases: readonly string[] | undefined,
  lists: ShownLists,
): readonly string[] | undefined {
  const selected = new Set(shownDatabases ?? []);
  const siblings = siblingDatabases(lists);
  if (shownNamespaces === undefined && siblings.every((name) => selected.has(name))) return undefined;
  return [...(shownNamespaces ?? lists.namespaces), ...siblings.filter((name) => selected.has(name))];
}
