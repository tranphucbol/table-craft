# 181: A field names the key file its passphrase unlocks

Status: Accepted

## Decision

A connection field may carry `passphraseOf`, the key of a `file` field holding a private key. The
field must be a secret `password`. Main then treats it as it treats `tls.keyPassphrase` (decision
072): when connecting, it asks for the passphrase only when the key in that file is encrypted, and
an unencrypted key connects without a prompt. The Snowflake plugin's Key passphrase names its
Private key this way. The field lands in plugin API 2.7.0.

## Rationale

A Snowflake user with an unencrypted key and no stored passphrase was asked for one on the first
connection, left it blank, and connected (issue #131). Main asked because a shown secret that is
not stored is a secret connecting needs, and only the TLS block told main that a secret is a key's
passphrase. Snowflake has no TLS block: its key signs a JWT, not a TLS handshake, and a `tls` block
would draw an SSL section with a mode it does not have.

Marking any secret that is not `required` as skippable would also skip a database password a user
chose not to store, which main must ask for. Naming the key file keeps the rule exact: the host
already reads the key to decide, as it does for SSH and TLS keys.

## Consequences

- A plugin API addition (decision 106): a plugin that uses `passphraseOf` declares `apiVersion`
  2.7.0, so an app on 2.6 keeps the plugin build it has instead of loading one whose manifest it
  would refuse.
- The renderer still keeps such a passphrase whatever the key file holds; only the connect prompt
  changes.
