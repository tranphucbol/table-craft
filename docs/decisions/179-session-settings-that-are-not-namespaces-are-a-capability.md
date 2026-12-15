# 179: Session settings that are not namespaces are a capability

Status: Accepted

## Decision

A plugin declares `sessionContext` when a session has settings besides its namespace that change
what a statement may do or what it costs, such as Snowflake's role and warehouse. Its
`SessionContext` lists the settings with their current values (`settings`), the values one setting
may take, each with an optional detail such as a warehouse's size and state (`options`), and sets
one (`set`). A statement the plugin classifies with `setsContext` makes the engine read the settings
again after it runs, and the statement's result carries them.

The console shows one picker per setting in its toolbar, before the schema picker. Choosing a value
runs the `console.setSessionContext` action, which changes that console's session only.

## Rationale

`currentNamespace` already moves a console between schemas, but a role or a warehouse is not a
place in the tree: it decides which objects the session may see and which compute runs the query.
Folding them into the namespace would put warehouses in the tree and make every namespace switch
carry a role. Typing `USE ROLE` works, but the console would then show a role it no longer has, and
a user who does not know the warehouse names has nowhere to see them.

The capability is generic, keys and labels come from the plugin, so another database with session
settings of this kind (a Databricks cluster, a BigQuery reservation) can use it without UI changes,
following decision 007.

## Consequences

The plugin API gains a capability, a session service and an optional `StatementClass` field, an
addition within major 2 (API 2.6.0). The engine gains three `sessionContext.*` calls. The Database
pane keeps reading with the data source's own role: a picker changes one console, so two consoles on
the same data source can run as different roles at once.
