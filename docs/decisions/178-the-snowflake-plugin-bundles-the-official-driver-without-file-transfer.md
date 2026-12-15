# 178: The Snowflake plugin bundles the official driver without file transfer

Status: Accepted

## Decision

The Snowflake plugin talks to Snowflake through the official Node.js driver, `snowflake-sdk`,
bundled into the plugin by Vite. The cloud storage SDKs the driver needs only for `PUT` and `GET`
(AWS, Azure and Google), its workload identity sign-in and its browser sign-in are replaced at build
time by a stub that fails with _PUT and GET are not supported._ when called. The driver loads in
`connect`, after the plugin turns off the driver's cloud platform probe and its optional native
module.

The plugin reads the database tree with `SHOW` commands only, never `INFORMATION_SCHEMA` or
`RESULT_SCAN`, and signs in with a key pair, a programmatic access token or a password.

## Rationale

Snowflake's SQL API is stateless per request, so `USE`, session variables, temporary tables and
transactions across statements would not survive between two statements of a console. The driver's
own REST protocol, which keeps a session, is undocumented. The driver is the only supported way to
hold a session, so the plugin uses it.

Bundled whole, the driver is about 7.5 MB, most of it the three cloud storage SDKs that only `PUT`
and `GET` use. Without them the bundle is about 3.3 MB (600 KB compressed). File transfer to a stage
is a loading tool, not something a console or the table editor needs.

At module load the driver probes AWS, Google Cloud and Azure metadata addresses to report its
platform, which on a laptop means requests to link-local addresses each time a data source
connects. `SNOWFLAKE_DISABLE_PLATFORM_DETECTION` and `SNOWFLAKE_DISABLE_MINICORE` turn that and the
native helper off, so they are set before the driver is imported.

`SHOW` commands run in Snowflake's cloud services layer without a warehouse, so browsing the tree
never wakes a warehouse or uses its credits. `INFORMATION_SCHEMA` views need a running warehouse.

## Consequences

`PUT`, `GET` and loading files into a stage fail with a message that says so; `COPY INTO` from an
existing stage still works. A later plan that wants file transfer removes the stubs for the SDK it
needs and accepts the size. Browser single sign-on and OAuth need a browser flow TableCraft does not
have; until then they are out. `SHOW COLUMNS IN SCHEMA` stops at 10,000 rows, so a schema with more
columns is read again one table at a time.
