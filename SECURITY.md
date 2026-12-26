# Security

## Report a problem

Please report security problems **privately**: [open a private report](https://github.com/djshiye/SoundMix/security/advisories/new).
Only you and the maintainer can see it. Please don't open a public issue for it.

Say what someone could do with the problem, and how to make it happen.

## Which versions get fixes

The newest release. Fixes come as a new version through your normal system update.

## What SoundMix promises

- The engine runs as you, never as root, and opens no network connection.
- It confines itself: it cannot write files or start programs, and can read only what the [README](README.md#safe-by-design) lists.
- Every package and every repository index is signed. The private key is never on GitHub. [How signing works](docs/SIGNING.md).

A way around any of these is a security problem, and so is anything that lets an app do more through SoundMix than it could without it.
