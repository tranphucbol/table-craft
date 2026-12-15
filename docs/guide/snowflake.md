# Snowflake

The Snowflake plugin connects to a Snowflake account over HTTPS with Snowflake's Node.js driver. It
downloads on demand like the other [plugins](plugins.md#databases-in-the-box-and-on-demand).

## Connect

**Account** is the account identifier Snowsight shows under your name, **Account**, **View account
details**, such as `MYORG-MYACCOUNT` or the locator `xy12345.us-east-1`. Pasting the Snowsight
address (`https://app.snowflake.com/myorg/myaccount/…`) or the account URL works too.

**Authentication** takes one of these:

- **Key pair**, the default: **Private key** is the path of a PKCS#8 key file, and **Key passphrase**
  opens it when it is encrypted.
- **Programmatic access token**: a token made for the user in Snowsight.
- **Password**: only for a user that does not need MFA. Snowflake asks most users for MFA, so a
  password sign-in for them fails and says to switch.

**Warehouse**, **Role**, **Database** and **Schema** are where each console starts. Leave one blank
to take the user's default. A Snowflake JDBC URL pasted into the form fills it in.

### Set up a key pair

1. Make the key and its public half:

   ```sh
   openssl genrsa 2048 | openssl pkcs8 -topk8 -v2 aes-256-cbc -inform PEM -out rsa_key.p8
   openssl rsa -in rsa_key.p8 -pubout -out rsa_key.pub
   ```

2. In Snowsight, give the user the public key, without its first and last lines:
   `ALTER USER MAI_TRAN SET RSA_PUBLIC_KEY='MIIBIjANBgkqh...';`
3. Pick **Key pair**, choose `rsa_key.p8` as **Private key** and enter its passphrase.
4. Click **Test Connection**.

When Snowflake refuses the key, Test Connection shows the key's fingerprint, `SHA256:…`. Compare it
with `RSA_PUBLIC_KEY_FP` in `DESC USER MAI_TRAN`.

## Role and warehouse

A Snowflake console shows its role and warehouse in the toolbar, before the schema. Choose one to
switch that console only; other consoles and the Database pane keep theirs. Typing `USE ROLE` or
`USE WAREHOUSE` in the console moves the pickers too.

The warehouse list shows each warehouse's size and whether it is running. Choosing a suspended
warehouse does not start it; the next query that needs it does.

### Run a query without a warehouse

A query that reads table data needs a warehouse. Without one it fails with _No warehouse is set for
this console_. Pick a warehouse in the toolbar and run it again.

## What uses credits

The Database pane, completion and **Explain Plan** read Snowflake's metadata with `SHOW` and
`EXPLAIN`, which run without a warehouse, so browsing a suspended account costs nothing. Queries
and the table editor run on the console's warehouse and wake it.

Every statement carries the query tag `TableCraft` (under Advanced), so it can be found in
`QUERY_HISTORY`.

## Database tree

The tree lists every database the role may see, their schemas, and in each schema its tables,
views, materialized views, functions, procedures and sequences. Dynamic, external, hybrid and
Iceberg tables show as tables. `SNOWFLAKE` and each `INFORMATION_SCHEMA` are system objects.

The tree reads with the data source's **Role**. A role picked in a console does not change it.

## Values

- `NUMBER` keeps every digit, and its scale.
- `VARIANT`, `OBJECT` and `ARRAY` read as JSON, and `GEOGRAPHY` and `GEOMETRY` as GeoJSON.
- `TIMESTAMP_LTZ` and `TIMESTAMP_TZ` show their offset.
- `BINARY` reads as bytes.

## Transactions

In manual mode the first statement opens a transaction. A DDL statement such as `CREATE TABLE`
commits it first, as Snowflake always does, so the console shows no open transaction afterwards.

## Edit table data

Snowflake does not enforce primary keys, so a table can hold two rows with the same key. The table
editor uses the declared key anyway, and refuses a change that would touch more than one row: the
whole submit rolls back and says which statement matched more. A table without a primary or unique
key opens read-only.

## Limits

- Browser single sign-on, OAuth and MFA prompts are not supported. Use a key pair or a programmatic
  access token.
- `PUT` and `GET` are not supported, so files cannot be uploaded to or downloaded from a stage.
- Stages, pipes, streams and tasks are not in the tree.
- There is no SSH tunnel or proxy setting.
- Explain shows the compiled plan only; there is no Explain Analyse.
