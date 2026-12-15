---
slug: rules/stack.runtime-supported
title: "No runtime past its support date"
description: "An app built on a .NET, Node.js, Python or PHP line past its support date, found by Canyon's review."
---

`stack.runtime-supported` · Warn by default · found by Canyon, from the app's runtime files

## What it finds

An app that builds on a runtime line its vendor no longer supports: Node.js 20 after 30 April 2026, for
example. Canyon still builds it, but the line gets no more security fixes. Once Canyon's builder stops shipping
a line, as it has for .NET 8 and 9 and Node.js 18, an app that names it no longer builds at all.

Every review works out the runtime Canyon builds the app with and the line its build picks:

- **.NET:** the project file's `TargetFramework`, such as `net10.0`.
- **Node.js:** `engines.node` in `package.json`, else `.nvmrc` or `.node-version`.
- **PHP:** `require.php` in `composer.json`.
- **Python:** `BP_CPYTHON_VERSION`.

A version set in `project.toml`'s build environment, such as `BP_NODE_VERSION`, comes first. With no version
named, the build uses its default line. A range such as `>=20` picks the newest line Canyon's builder ships.
Ruby, Go and Java apps aren't checked.

The dates come from the buildpacks Canyon builds with, never from a list kept by hand. For .NET, Node.js and
Python they're the vendor's own end of support. For PHP they're the day Canyon's builder stops shipping the
line, which comes before PHP's own end of support, so the finding says that instead.

An app past its date gets one finding, on the line that names the version:

```
Node.js 20 support ended on 30 Apr 2026
package.json:5
Node.js 20 support ended on 30 Apr 2026: move to Node.js 26
```

An app on a line Canyon's builder no longer ships gets one finding too, which names the oldest line still
supported:

```
Canyon's builder no longer ships .NET 8
claims-api.csproj:4
Canyon's builder no longer ships .NET 8: move to .NET 10
```

When Canyon can't tell the line, or its builder names no date for it, the finding says it could not
check, and never passes: a version range that matches no line Canyon ships and names no older one,
`net48`, or a project file that doesn't parse. A project file that isn't UTF-8 text doesn't parse either:
the finding names it and shows none of it. Save it as UTF-8, then deploy again. An app on a line Canyon
knows and that is still supported gets no finding at all.

## Why it matters

A runtime past its support date gets no more security fixes, so every new vulnerability in it stays open.

## How to fix it

Move to the line the finding names. For the .NET app above, Canyon prints:

> Change the TargetFramework in claims-api.csproj to .NET 10, then deploy again.

## Check the fix

`canyon check` runs the same review `canyon deploy` runs, without deploying.

## If you think it's wrong

If the app has to stay on that line for now, [have the finding approved](/build/fix-or-approve/#approve-it-instead).
An admin can set the rule to Off or Block under Guardrails › Rules. Set to Block, its finding stops a deploy.
