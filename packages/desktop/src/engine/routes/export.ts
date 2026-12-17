import { MS_PER_SECOND } from "@table-craft/desktop/engine/connect.js";
import type { ConnectionContext } from "@table-craft/desktop/engine/connection.js";
import type { ExportJob } from "@table-craft/desktop/engine/exports.js";
import { BUG_HINT, EngineFailure } from "@table-craft/desktop/engine/failures.js";
import type { RoutesFor } from "@table-craft/desktop/engine/routes/types.js";

/** Kept on the job, so a Retry writes the mark the first run did. */
function marked(job: ExportJob, byteOrderMark: boolean): ExportJob {
  return job.format === "sql" ? job : { ...job, encoder: { ...job.encoder, byteOrderMark } };
}

export function exportRoutes(connection: ConnectionContext): RoutesFor<"export"> {
  const { qualifiedOf, tasks, tableJob, ddlJob, taskOf, absolutePath, exportTables, resultJob } = connection;
  return {
    "export.start": async ({ source, format, path, stallSeconds, byteOrderMark = false }) => {
      absolutePath(path);
      const stallMs = stallSeconds * MS_PER_SECOND;
      if (source.kind === "ddl" || format === "sql") {
        if (source.kind !== "ddl" || format !== "sql") {
          throw new EngineFailure({
            code: "invalidRequest",
            message: `An export of ${source.kind} cannot be written as ${format}.`,
            hint: BUG_HINT,
          });
        }
        return tasks.start(await ddlJob(source, path), stallMs);
      }
      if (source.kind === "table") {
        const job = marked(await tableJob(source, format, path), byteOrderMark);
        const task = tasks.start(job, stallMs);
        exportTables.set(task.taskId, await qualifiedOf(source.path, source.relation));
        return task;
      }
      return tasks.start(marked(resultJob(source, format, path), byteOrderMark), stallMs);
    },
    "export.cancel": ({ taskId }) => {
      taskOf(taskId);
      tasks.cancel(taskId);
      return Promise.resolve(null);
    },
    "export.retry": ({ taskId, stallSeconds }) => {
      if (!taskOf(taskId).retryable) {
        throw new EngineFailure({
          code: "invalidRequest",
          message: "This export wrote rows the grid held, and they cannot be read again.",
          hint: "Run the statement again, then export its result.",
        });
      }
      const task = tasks.retry(taskId, stallSeconds * MS_PER_SECOND);
      const table = exportTables.get(taskId);
      if (table !== undefined) exportTables.set(task.taskId, table);
      return Promise.resolve(task);
    },
    "export.list": () => Promise.resolve(tasks.list()),
  };
}
