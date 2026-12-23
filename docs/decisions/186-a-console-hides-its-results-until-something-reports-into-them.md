# 186: A console hides its results until something reports into them

Status: Accepted.

## Decision

- **Hidden is per console and lives only in memory.** `ConsoleSession.resultsHidden` starts false,
  as the console's results do. The panel's size stays shared and persisted in the layout, so the
  panel returns at the size it had.
- **The store shows the panel, not the commands.** A run, a rerun or an explain sets it back when it
  starts, and so does any change that brings a result tab to the front or puts a new error or a
  new question in the panel. Switching the namespace and closing a tab leave a hidden panel hidden.
- **Closing a result tab releases it.** The engine drops the rows and any open cursor. Unsubmitted
  edits go through the same Submit, Discard or Cancel question as a rerun; Cancel keeps every tab
  the command named. Close Others and Close All skip pinned tabs, and a pinned tab's own button still
  closes it.
- **A tab with unsaved edits does not close while its console runs or submits.** The console says why
  above the results until it is free again, and nothing is asked; the state is checked again once the
  question is answered. Tabs without edits still close.
- **Clear Output releases the replies it drops.** An Output line can hold a reply's result for Show
  as Result (decision 119); one a tab still shows is kept.

## Rationale

A shared or persisted flag was the alternative, as the tool windows have. The panel belongs to one
console's results: hiding it to write a long query in one tab should not hide the grid being read in
the next. A console restored after a restart has no results, so a remembered flag would only hide an
empty panel.

Runs start from the toolbar, menus, shortcuts, the plan view, a grid's sort or refresh, a routine
call and the resubmit after an edit. Showing the panel in each command would miss the next one
added; the store is where all of them meet. Errors and the "skip or stop" question are drawn inside
the panel, so a hidden panel would leave a run waiting on a question nobody can see.

A console runs one thing at a time, so edits cannot be submitted during a run, and discarding them
during their own submit would come too late: the server may already have them. Either answer to the
question would be false, so it is not put.

## Consequences

- Output lines let go of their replies when the session closes: the next engine numbers its results
  from the start again, so an old handle would name another console's result.
- A new way to run something shows the panel only if it goes through the console store's `run`,
  `rerun` or `explain`, or brings a tab to the front.
- A request still loading rows when its tab closes fails with an unknown handle; the store drops that
  error, unless it says the connection was lost.
