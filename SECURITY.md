# Security policy

## Scope

BeatGrid is a static, client-side rhythm studio. Pattern editing, cycle analysis,
bookmark decoding, session imports, and MIDI, LilyPond, JSON, CSV, and Markdown
exports run locally in the browser. The app has no server-side API, user accounts,
third-party runtime dependencies, or scripted upload path.

In scope are exploitable defects in the shipped app, including DOM injection
from imported sessions, pattern data, or URL hashes; unsafe export handling; and
unintended disclosure of local data. Hosting configuration and browser defects
should be reported to the relevant provider as well.

## Reporting a vulnerability

Open the repository's Security tab. If GitHub offers "Report a vulnerability",
use that private reporting option to submit a GitHub Security Advisory draft.
Private vulnerability reporting availability depends on repository settings;
this policy does not claim it is enabled.

If that option is unavailable, open a GitHub issue asking for a private reporting
channel. Do not post exploit details, sensitive inputs, or personal data in the
public issue. Ordinary non-sensitive bugs may be reported directly as issues.
There is no private reporting email published by this project.

## What to include in a private report

- The affected version or commit and browser version
- The affected file, component, or input boundary
- Reproduction steps with minimal, non-sensitive sample input
- The observed impact and any suggested remediation

## Supported versions

Security fixes target the latest code on `main`. Older copies should be updated.
Response and fix timing depend on maintainer availability.

## Good-faith research

Test on your own local copy and with data you control. Do not target other users
or shared hosting infrastructure, publish sensitive data, or disrupt services.
