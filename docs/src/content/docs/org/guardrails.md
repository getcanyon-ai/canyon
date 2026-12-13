---
title: Set guardrails and custom rules
description: Decide which rules block, warn or stay off, where they sit in the pipeline, which scanners run, and what coding agents are told.
---

Guardrails is where an admin decides which rules block a deploy, which only warn, and which are off;
where on the way to production each one is checked; which scanners run; and what coding agents are
told before they write code.

**Guardrails** in the dashboard is "What every app must pass before preview and before production, how
your org builds, and what coding agents are told." Only an admin can open it. A member who follows a link there is told "Only
an admin can open Guardrails." What an app must pass is on that app's page.

It has four pages, and opens on the first:

- **Rules:** each rule's state before preview and before production, whether a person approves each
  promotion, and your own custom rules.
- **Scanners:** the tools Canyon runs, and their settings.
- **Playbooks:** how your org builds, written down for coding agents to read.
- **Agent instructions:** what coding agents are told, and the stacks and design system they are told
  to use.

## Off, Warn, Block

A **rule** is one thing Canyon checks, such as "No secrets in the code". Each problem a rule finds
is a **finding**, rated critical, high, medium or low. Every rule has one of three states:

- **Off**: the rule isn't checked.
- **Warn**: its findings are shown, and stop nothing.
- **Block**: its high and critical findings stop the version, at the place in the pipeline where
  the rule sits. The go-live rules, which check the version rather than its code, stop it whenever
  they don't pass.

Each rule has a page under [Rules](/rules/) that says what it finds, which of its findings block,
and how to fix them.

## Change a rule, see what it would block

Moving a rule's control saves nothing yet. Under the rule, Canyon asks "Change" and the rule's name,
and first works out what the change would block today, from each app's latest review: how many apps
could not reach preview, or could not promote, and which, or "No app is affected today."

Some changes it can't work out, and it says so. While a rule is Off, reviews may not check it, so an
app whose latest review ran while it was Off is counted apart, as one Canyon can't tell about yet,
until it is reviewed again. Canyon checks some rules when an app is promoted, such as "Every app has an owner", so it can't say which
apps they affect. It doesn't check which apps a looser rule lets through.

The question says what the change does, then offers "Change now" and "Cancel". When a change makes a
rule stricter, it also offers "Change in 14 days": the rule keeps its state for 14 days and changes
after that, so teams have time to fix what it would block. Until then the rule's row says what it
becomes and when, with a button to keep the state it has now. A rule's row also says what it blocks
today, once it keeps an app out.

Changes are made one rule at a time: moving another rule's control puts the first one back.

Rules decide what can be deployed and promoted. They never stop an app that is already in
production.

Every saved change is in the [audit trail](/org/audit-trail/), with who made it.

## Rules

Rules draws the path every version takes: Upload, then Preview ("agents deploy"), then
Production ("people promote"). A rule is checked in one of two places, or both:

```diagram kind=flow title="Where a rule is checked: before preview, before production, or both, and who may let a blocked version through"
steps:
  - {who: Upload, icon: agent, what: "`canyon deploy`, or a GitHub push"}
  - {who: Canyon, icon: canyon, tone: canyon, step: 1, what: Before preview, more: "Runs on every check and deploy. A rule set to Block keeps the version out of preview."}
  - paths:
      - label: A rule set to Block finds something
        tone: blocked
        steps:
          - {who: Canyon, tone: blocked, what: Nothing is built, more: "The version that was running keeps running."}
          - {who: An admin or a security responder, icon: person, tone: person, what: Approves the finding, more: "With a reason and an expiry, never on a deploy they started. Or the agent fixes the code."}
        loop: Deploy again, back to step 1.
      - label: Nothing blocks
        tone: passed
        steps:
          - {who: Preview, icon: passed, tone: passed, step: 2, what: Running in preview, more: Agents deploy here.}
          - {who: Canyon, icon: canyon, tone: canyon, step: 3, what: Before production, more: "Checked when someone promotes, in Canyon or through an agent. A rule set to Block stops the promotion."}
          - {who: A person, icon: person, tone: person, step: 4, what: Promotes it, more: "Where the org turns on production approval, a promotion an agent asks for waits for a person to approve it in the dashboard."}
          - {who: Production, icon: canyon, tone: canyon, step: 5, what: "The same image, production's secrets", more: "Rules never stop an app that is already in production."}
```


- **Before preview**: "Runs on every check and deploy. A rule set to Block keeps the version out of
  preview."
- **Before production**: "Checked when someone promotes, in Canyon or through an agent. A rule set to
  Block stops the promotion."

To also check a rule before production, tick "Also before production" under its control before
preview. Each place then has its own state for that rule, set with its own control. Untick it to take
the rule out again. Under the tabs, "Before preview" and "Before production" take you to each one's
rules.

Before production starts with the switch "A person approves each promotion to production, here in
Canyon". Turning it on or off asks first. With it on, the CLI and agents only ask, and a person on the
app's team approves each promotion in the dashboard.

Six rules only ever run before production, because they are about going live. They are the
**go-live checks** on each app's page:
[Production needs a passing review](/rules/prod.clean-gate/),
[A person promotes](/rules/prod.human-approval/), [Approved stacks only](/rules/stack.blessed/),
[Every app has an owner](/rules/owner.required/),
[No known-vulnerable system libraries or build tools](/rules/platform.known-vuln/) and
[Production allows everything preview connects to](/rules/prod.egress-allowed/).

### The rules Canyon ships

<a class="dark:sl-hidden" href="/screens/guardrails-policies-light.webp"><img src="/screens/guardrails-policies-light.webp" alt="Guardrails → Rules: the Before preview gate, its rules grouped by the risk they cover, each with an Off, Warn or Block control and an Also before production box, and what it would stop today, such as “1 app could not reach preview today: commission-calc”." width="1056" loading="lazy"></a>
<a class="light:sl-hidden" href="/screens/guardrails-policies-dark.webp"><img src="/screens/guardrails-policies-dark.webp" alt="Guardrails → Rules: the Before preview gate, its rules grouped by the risk they cover, each with an Off, Warn or Block control and an Also before production box, and what it would stop today, such as “1 app could not reach preview today: commission-calc”." width="1056" loading="lazy"></a>

Rules lists every rule Canyon ships, each with its page under [Rules](/rules/):

- **Secrets in the code:** [`secrets.client-bundle`](/rules/secrets.client-bundle/) and
  [`sarif.gitleaks`](/rules/sarif.gitleaks/).
- **User input reaching SQL, commands, files, pages or URLs:**
  [`sql.string-concat`](/rules/sql.string-concat/) and [`code.injection`](/rules/code.injection/),
  found by scanners. [`ai.sql-string-concat`](/rules/ai.sql-string-concat/) and
  [`ai.code-injection`](/rules/ai.code-injection/) are the same checks made by the AI review, for
  files in languages the scanners can't read.
- **Packages and infrastructure config:** [`deps.known-vuln`](/rules/deps.known-vuln/) and
  [`iac.misconfig`](/rules/iac.misconfig/).
- **Found by the AI review alone:**
  [`auth.unauthenticated-route`](/rules/auth.unauthenticated-route/) and
  [`perf.unbounded-refetch`](/rules/perf.unbounded-refetch/).
- **The org's design system:** [`design.org-system`](/rules/design.org-system/).
- **Runtimes past their support date:** [`stack.runtime-supported`](/rules/stack.runtime-supported/), set to
  Warn out of the box.
- **The scanners' findings:** one rule for each tool on [Scanners](#scanners), such as "Trivy's
  findings".
- **The go-live checks** (above).

One row has no control: "Files Canyon can't read". When a scanner can't open a file, or can't
finish, the version gets a blocking finding, until it is [approved](/build/fix-or-approve/#approve-it-instead).

On a Canyon with no AI model, a rule the AI review checks can't be set to Block, or placed before
production. Canyon says why when you try.

## Custom rules

Below the gates, **Custom rules** are "Your org's own rules, checked on every review." Canyon checks a rule
with code when it can, and with its AI review otherwise. New rules start Off; set one to Warn first to see what
it finds.

1. Click "New rule".
2. Give it a name. The name becomes the rule's id: `custom.` followed by the name in lower-case
   letters and hyphens.
3. Say in plain words what Canyon should check. Describe one problem, and what counts and what
   doesn't.
4. Save it. It starts Off, with a row before preview like every rule. Set it to Warn first, to see
   what it finds before it blocks anything.

A Canyon takes up to 20 custom rules.

### Checked by code, or by AI

When you save a rule, Canyon asks its AI model once whether the rule can be decided from what Canyon
reads of every app: its programming languages, its files by path, the packages its lockfiles lock,
the resources and roles its `canyon.toml` declares, and the names of its secrets. "No app may depend on lodash" and "Every app has a README.md at its root"
can be. "Customer emails are encrypted at rest" can't: it needs someone to read the code.

- A rule that can be is **checked by code** on every review, the same way every time, with no AI call.
  Its card reads "Checked by code:" and the condition in plain words, and coding agents are handed that
  condition beside your text.
- Any other rule is **checked by AI**, as before. Its card reads "Checked by AI".
- "Check it with the AI instead" saves the rule's next version checked by AI. "Check it by code where
  Canyon can" asks again. When a rule you asked to be checked by code stays with the AI, its card says
  why.
- Saving takes a few seconds while Canyon works out how to check the rule. Canyon only checks a rule by
  code if the check runs quickly on a very large app. When it doesn't, or when no AI model is set up,
  the rule is checked by AI.
- After you save a rule checked by code, Canyon tries it on your apps and lists each one as "Would pass",
  "Would fail" or "Not checked" with why. It reads each app as its latest review did and writes
  nothing. "Try it on your apps" runs it again. It tries the 50 apps reviewed most recently, for up to
  50 seconds, so a front door that cuts a request off at a minute never cuts it off; any other app reads "Not checked", never "Would pass".
- When Canyon can't read what a rule checks, for example the packages of an app with no lockfile it
  reads, the review says "Canyon could not check" the rule. That blocks wherever the rule blocks, so
  an app is never passed unread.

#### The packages a rule checks

Canyon reads an app's packages with Trivy, so a rule about packages needs **Trivy's findings**
(`sarif.trivy`) on with Canyon running it. While it's off, every such rule reads "Canyon could not
check", with the reason "Canyon reads an app's packages with Trivy, which is off on this Canyon".

Canyon counts a package only from a file that names every package the app runs with:

| Language | Files Canyon reads packages from |
|---|---|
| JavaScript, TypeScript | `package-lock.json`, `yarn.lock`, `pnpm-lock.yaml`, `bun.lock` |
| Python | `uv.lock`, `poetry.lock`, `Pipfile.lock` |
| Go | `go.mod`, go 1.17 or later |
| Java, Kotlin | `gradle.lockfile` |
| Ruby | `Gemfile.lock` |
| Rust | `Cargo.lock` |
| PHP | `composer.lock` |
| C#, F# | `packages.lock.json` |
| Elixir | `mix.lock` |
| Dart | `pubspec.lock` |
| Swift | `Package.resolved`, `Podfile.lock` |
| C, C++ | `conan.lock` |

Other files don't name every package, so an app with one of them reads "Canyon could not check"
instead of a list that's too short. A `requirements.txt` names the packages it asks for, but not the
ones pip installs for them. A `pom.xml` doesn't name the packages Maven adds when it builds. A
`package.json` without its lockfile beside it names ranges, not versions. Canyon reads the files
without the network, so it never guesses a version.

Some lockfiles, such as `gradle.lockfile`, don't say which packages the app asks for itself. A rule
about direct dependencies ("no app depends directly on minimist") then reads "Canyon could not
check". A rule about every package ("no app depends on log4j") is checked as usual.

- A custom rule needs an AI model on this Canyon. Without one, it can be written but not turned on.
- The text is kept with every review and sent to the model, so it can't hold a secret.
- Once it blocks, before preview or before production, coding agents read its text at the start of
  each session. While it only warns, they see its name alone.
- Each save is a new version. The card says who wrote it, which version, and when. "History" opens
  every change to it in the audit trail.

Only an admin can change a rule or a custom rule, and only as a person: Canyon refuses the change
from anything else, such as the token your own deployment platform uses under
[hand-off](/self-host/hand-off/). A coding agent using your CLI sign-in counts as you.

When "A person approves each promotion to production, here in Canyon" is on (under Before production), rules, custom
rules, the approved buildpacks and the design system can be changed only in the dashboard, not from
a CLI sign-in. [Who can do what](/org/who-can-do-what/) lists every role and what each may change.

## A stricter rule for one app

An app's owner can make a rule stricter for their app alone, through
[Canyon's API](/reference/api/#make-a-rule-stricter-for-one-app); the dashboard has no screen for it. A stricter rule can only add to the org's rules, never weaken them. Rules shows
them under each gate, folded under "Added by apps", each a dashed row: the rule, then the app's name with
"only", and who added it. The count beside each gate under the tabs is the org's rules alone.

## Scanners

"Canyon runs these tools itself on every review, on this host." Scanners sets each tool up; what its
findings do is its rule's row on Rules, which each tool links to, such as "Its findings: Warn, set
on Rules". Each has a "Configure" button:

- **Trivy**: known-vulnerable dependencies and infrastructure config. Its rule is
  [`sarif.trivy`](/rules/sarif.trivy/).
- **Opengrep**: code patterns such as SQL injection. Its rule is
  [`sarif.opengrep`](/rules/sarif.opengrep/).
- **ESLint**: JavaScript and TypeScript patterns. Its rule is [`sarif.eslint`](/rules/sarif.eslint/).
- **Grype**: packages with known vulnerabilities. It isn't on out of the box: an admin adds it here,
  choosing what its findings do, and it starts Off. Its findings stay under its own rule, [`sarif.grype`](/rules/sarif.grype/).
- **Checkov**: infrastructure config. Its rule is [`sarif.checkov`](/rules/sarif.checkov/).

When a scanner's vulnerability data is about to go stale, or has, a line above the tools says so:
reviews can't check with that tool until Canyon refreshes it.

Under Configure, the "Canyon runs" box turns the tool on or off. Canyon runs it only while its
rule is set to Warn or Block. Every tool takes paths to skip. A skipped path is never scanned, so a
pattern like `**` makes the tool find nothing. Checkov also takes frameworks and checks to skip,
and Trivy which of its scans to run.

When Opengrep runs, it always uses GitLab's open-source security rules (sast-rules), which ship with
Canyon, and Canyon's own SQL rule. You can add a rules repository of your own, at a fixed commit, and
say which of its folders to read. "Use the community rules" fills in a community repository that
adds SQL injection rules for Ruby, PHP and Java. Its licence carries the Commons Clause, which limits
selling software built on it, so whether your organization may use it is your decision.

A private rules repository needs a username and token, saved once. Canyon never shows the token
again, only that a credential is set, for which repository, by whom and when. "Remove" asks first,
since Canyon can't fetch a private repository without it, then deletes it. Changing the repository
deletes it too.

## Playbooks

A playbook is how your org builds, in its own words: a **skill**, how to do a kind of task such as
adding a route, or a **note**, something to know such as how the database fails over. Every coding
agent is told each playbook's name and when to read it, and reads the ones that fit its task.
Canyon never checks a playbook: a rule does that.

1. Click "New playbook", or "Import a SKILL.md" to start from a skill file you already have: its
   name becomes the playbook's name, its description when to read it, and the rest the body.
2. Write the body in Markdown. "Preview" shows how it reads.
3. Save it. Each save is a new version.

"History" lists every version, shows what changed between any two, and restores an older one, which
saves its text as a new version. "Remove" stops agents being handed it and keeps its versions. A
playbook can't hold a secret: a save with one is refused. A Canyon keeps up to 50 playbooks.

A custom rule can point at a playbook: pick it under "Playbook" in the rule's editor. A finding of
that rule then tells the agent, after the fix, to read the playbook.

[Write playbooks for your agents](/org/playbooks/) has a worked example, and how each agent gets them.

## Agent instructions

This page shows what every coding agent in your org is told at the start of each session, through the
Canyon skill (the instructions `canyon` installs for the agent), and sets two parts of it:

- **Stacks to build with**: the languages and frameworks agents are told to use. This list guides
  agents and blocks nothing. "Save the stacks" saves it.
- **Design system**: the registry agents take components from. It saves as you pick it. "Add a design
  system" registers one, to pick. Each review checks the app uses it:
  [Apps use the org's design system](/rules/design.org-system/).

The buildpacks [Approved stacks only](/rules/stack.blessed/) accepts are set on that rule's row, on
Rules: Canyon builds every app with buildpacks, which detect the language and install what the app
needs. The row lists every stack Canyon builds, each language and static sites, marking the ones
your apps use now, so you can approve one before its first app. Ticking a stack approves every
buildpack a build of it can run, so its apps pass. A Procfile is approved on its own, under
Procfile, because it can start anything. Each buildpack also has its own checkbox under
"Advanced: buildpacks".

Under each rule that blocks, agents read one line on how to pass it, so they write code that meets
the rule before a deploy is blocked by it. Canyon writes those lines; there's nothing to set. Each
custom rule that blocks is also handed to agents in full, under "Your org's own rules (written by
its admins):". A rule that only warns is listed by its name alone.

On a Canyon whose AI model is on the Claude API, **Set up with Canyon** lets you describe what your
teams build. Canyon fills in the form above from what you say, and can propose a rule change with
what it would block today.
