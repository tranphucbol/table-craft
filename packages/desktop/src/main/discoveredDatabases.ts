import { createHash } from "node:crypto";

const DISCOVERED_ID_PREFIX = "db-";
const DISCOVERED_ID_DIGEST_LENGTH = 40;

export interface DiscoveredDatabase {
  readonly sourceId: string;
  readonly database: string;
  readonly field: string;
}

/** Session-only database siblings and the full picker cache, kept out of datasource persistence. */
export class DiscoveredDatabases {
  readonly entries = new Map<string, DiscoveredDatabase>();
  readonly names = new Map<string, readonly string[]>();

  constructor(
    private readonly stop: (id: string) => Promise<void>,
    private readonly cleanFiles: (id: string) => Promise<void>,
  ) {}

  /**
   * Stable across restarts, since consoles, history and diagrams are keyed by datasource id, and
   * short enough for `CONSOLE_NAME_PATTERN`, which a source id plus a database name could exceed.
   */
  id(sourceId: string, database: string): string {
    const digest = createHash("sha256").update(`${sourceId}\0${database}`, "utf8").digest("hex");
    return `${DISCOVERED_ID_PREFIX}${digest.slice(0, DISCOVERED_ID_DIGEST_LENGTH)}`;
  }

  async synchronize(
    sourceId: string,
    names: readonly string[],
    selected: ReadonlySet<string>,
    field: string,
    invalidName: () => Error,
  ): Promise<readonly string[]> {
    for (const database of names) {
      if (database.length === 0 || database.includes("\0")) throw invalidName();
    }
    const uniqueNames = [...new Set(names)];
    this.names.set(sourceId, uniqueNames);
    await Promise.all(
      this.siblingsOf(sourceId).flatMap(([id, { database }]) => {
        if (!uniqueNames.includes(database)) return [this.discard(id, true)];
        return selected.has(database) ? [] : [this.discard(id, false)];
      }),
    );
    const registered: string[] = [];
    for (const database of uniqueNames) {
      if (!selected.has(database)) continue;
      const id = this.id(sourceId, database);
      this.entries.set(id, { sourceId, database, field });
      registered.push(id);
    }
    return registered;
  }

  /** Stops the sibling; `removeFiles` also deletes its consoles and history, for a database that is gone. */
  async discard(id: string, removeFiles: boolean): Promise<void> {
    this.entries.delete(id);
    await this.stop(id);
    if (!removeFiles) return;
    try {
      await this.cleanFiles(id);
    } catch {
      // Leftover console files only cost disk; failing here would block saving or deleting the source.
    }
  }

  /** Drops every sibling of a source that is deleted or no longer lists databases. */
  async discardSource(sourceId: string): Promise<void> {
    this.names.delete(sourceId);
    await Promise.all(this.siblingsOf(sourceId).map(([id]) => this.discard(id, true)));
  }

  /** Stops the source's siblings but keeps them, so the next connect uses the source's new settings. */
  async disconnectSource(sourceId: string): Promise<void> {
    await Promise.all(this.siblingsOf(sourceId).map(([id]) => this.stop(id)));
  }

  private siblingsOf(sourceId: string): [string, DiscoveredDatabase][] {
    return [...this.entries].filter(([, target]) => target.sourceId === sourceId);
  }
}
