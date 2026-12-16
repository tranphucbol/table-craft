# 180: Agents propose datasources, and the user saves them

Status: Accepted

## Decision

Agents can propose a new datasource (`create_datasource`) or changes to an exposed one
(`update_datasource`), after reading the plugins and their fields with `list_plugins`. Nothing an
agent sends is ever saved by the agent's call alone. Every proposal is an approval with the subject
`datasource` that cannot be allowed: the approval dialog offers Deny and **Review in Data
Sources**, which opens the proposal as a draft in the Data Sources dialog. Only the user's Apply or
OK there, once `datasources.save` has succeeded, settles the approval, through a control only main
sends. No setting, grant, access level or pause skips the review.

The agent may send secrets. Main keeps them as Buffers for the life of the proposal, the renderer
sees only which keys were supplied, and a save or test carries `{ action: "proposed" }` with the
proposal id so main puts the values back. They are zeroed when the proposal ends. A new datasource
starts at Ask before reads; agents never set access, colour, read-only, schemas, row cap or timeout.
A proposal waits five minutes, a session has one waiting at a time, and main holds at most eight.

## Rationale

Setting up a connection is a chore agents do well: they read a `.env`, a compose file or a
connection string and know the plugin's fields. But a datasource decides what TableCraft connects
to and with which credentials, and saving it is the step that grants anything, so it must stay the
user's. An Allow button on a summary would invite saving values the user never saw; a draft in the
dialog they already use shows every field, lets them test the connection and change the access
level, and saves through the same path as their own edits.

Sending secrets through the agent beats asking the user to type them again, which they would do
from the same `.env`. Keeping them in main, as decision 020 keeps stored secrets, means the
renderer never holds a value the user did not type.

Creating at Ask before reads, rather than Off, lets the agent continue with the datasource it just
proposed while every row it reads still waits for the user. The user picks the level while
reviewing.

## Consequences

Amends decision 127: a datasource agent request is an approval no access level allows, and its
deadline is five minutes rather than sixty seconds, since filling in a connection takes longer than
reading a statement. The agent hears which settings the user changed, by key, never their values.
When the agent stops waiting before the user saves, the draft stays the user's without the
proposed secrets, and the agent's call ends as timed out; it can check `list_datasources` later.
Agents cannot delete or move datasources, nor set SSH, TLS or file fields; those stay with the
user.
