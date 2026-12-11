---
title: Using the dashboard
description: The screens in Canyon's dashboard, what each one shows, and who can use it.
---

The dashboard is Canyon's web app, at the address Canyon runs on. A menu down the left holds
**Fleet**, **Guardrails**, **Audit** and **Settings**. Guardrails is shown to admins only. Where people
sign in, the foot of the menu holds your name, your role ("Admin", "Security responder" or
"Member") and "Sign out". On a narrow screen the menu
becomes a bar across the top with a menu button.

## Fleet

The fleet is the list of every app in your org.

<a class="dark:sl-hidden" href="/screens/fleet-light.webp"><img src="/screens/fleet-light.webp" alt="The fleet of the demo org Meridian: the health bar, a line saying to start with claims-portal, a Needs you list, the apps grouped by status, and claims-portal's peek open on the right." width="1056" loading="lazy"></a>
<a class="light:sl-hidden" href="/screens/fleet-dark.webp"><img src="/screens/fleet-dark.webp" alt="The fleet of the demo org Meridian: the health bar, a line saying to start with claims-portal, a Needs you list, the apps grouped by status, and claims-portal's peek open on the right." width="1056" loading="lazy"></a>

An admin's counts and lists cover the whole org; a member's cover their own apps. A member's fleet opens
on "Your apps": the apps they own or work on, then "Shared with you", the apps they can open read-only.
"All apps" lists every app in the org with its summary and owner, and a way to ask for access. Your
choice is kept in your browser for next time.

**The health bar.** At the top, one bar shows your apps by status: how many apps need a person, then "In progress",
"Live" and "Not deployed". Click one to show only those apps, and click it again to show them all.
Admins also see "Secrets in code" in red when an app has a secret in its code. To the right is how many
deploys went out this week, and how many of them reached production.

**Needs you.** Under the bar, "Needs you" lists what needs you, with the same count as the menu's. It can say:

- apps with a secret in their code: rotate the key, then upload a fix;
- apps blocked at review: fix the blocking finding, or
  [have it approved](/org/who-can-do-what/#approving-a-blocking-finding);
- apps whose last run failed: the run says why;
- apps whose blocking finding was approved: check the reason still holds;
- apps with no owner: assign one, or claim it.

An app no review has looked at yet isn't listed: its status says "Not reviewed yet". When two or more apps need the
same thing, they share one line, such as "3 apps have a secret in their
code". Click it to see each app's own line.

"Only apps that need you" also picks apps waiting on your decision: a patch asking to go to production, or a
destination [refused on its outbound allowlist](/org/outbound/#on-an-apps-page) that nobody has allowed or dismissed.

**The list.** Sorted by risk, the list is split into the health bar's four groups. Each group shows its
first 25 apps, then "Show all". Sorted by name or by recent changes, it is one list. Each app takes one
line: its status, name, version, what runs in preview and in production, its owner and when it last
changed. "Compact rows" fits more on the screen. A responder sees an app outside their teams by its
name, production and owner, and can stop its production or lift its hold from its row
([Stopping production](/org/who-can-do-what/#stopping-production)).

**The peek.** Click a row, or press Space, to open the app's peek on the right. It shows what the app
needs, with the actions you can take, then its preview and production, its latest review and its go-live
checks. "Open app", "Open review" and "Open preview" are at the bottom. In the peek, security responders
and admins can stop production, and admins can lift a hold. For an app you can open read-only, the peek
shows its addresses and whether each runs; for one you can't open, it shows the way to ask for access.

**Keys.** With the keyboard in the list, `j` and `k` move between apps, Space opens or closes the peek,
Enter opens the app, Esc closes the peek, `/` jumps to the search, `[` and `]` go to the previous or next
group, and `?` lists the keys.

What changed, and who changed it, is on the [audit trail](/org/audit-trail/), and each app's page lists its own
recent changes.

## An app's page

<a class="dark:sl-hidden" href="/screens/app-blocked-light.webp"><img src="/screens/app-blocked-light.webp" alt="claims-portal's page: its headline says the newest version is blocked by one finding, with the fix to copy for an agent. The previous version keeps running in preview: three of its go-live checks are met, and one isn't set up." width="1056" loading="lazy"></a>
<a class="light:sl-hidden" href="/screens/app-blocked-dark.webp"><img src="/screens/app-blocked-dark.webp" alt="claims-portal's page: its headline says the newest version is blocked by one finding, with the fix to copy for an agent. The previous version keeps running in preview: three of its go-live checks are met, and one isn't set up." width="1056" loading="lazy"></a>

The "⋯" button ("More actions") holds "Copy link", "Take preview offline" and "Take production offline",
which takes production offline until the next promotion. For security responders and admins it also holds
"Stop production…", which stops production and holds it: nobody promotes until a responder or an admin
lifts the hold. Each item says so under its name. "Rename…" and "Delete app…" are on the app's
**Settings** tab, for its owners and admins. Further down the page:

- **Review**: what blocks comes first. Warnings wait, folded, under "Warnings". See
  [Fix or approve a finding](/build/fix-or-approve/).
- **Go-live checks** for the version in preview: the rules checked before production, with
  **Promote**. Promote stays disabled while a check blocks. See [Get to production](/build/production/).
- **What Canyon checked**: what this review ran.
- **Who can open it**, where people sign in: who the app is shared with. Its owners and admins share it and answer
  requests here. See [Share an app](/build/share/).
- **Secrets**, for the app's owners and contributors and admins: the app's secrets by name, and a
  form to set, replace or remove one. See [Secrets](/build/secrets/#in-the-dashboard).
- **History**, closed until you open it, with three tabs: **Versions**, **Reviews** and **Activity**.

Someone without access to an app who opens its link sees "You don't have access to" the app, and an
"Ask for access" button.

## Settings

Settings has a tab for each part of the organization's set-up. A member doesn't see the tabs that are an admin's alone, such as **GitHub**.

- **General**: the organization's name, and whether AI review is on: "AI review is on" when an AI
  model is set up on this Canyon, on Anthropic, OpenAI, or a gateway in front of either. Otherwise it
  is off, and the scanners still run.
- **People**: who may sign in, who administers Canyon, the security responders and the groups claim.
  See [First boot and sign-in](/org/first-boot/).
- **Agents**: how to connect a coding agent to Canyon, from a laptop or the cloud, and **Signed in
  now**: where you're signed in, where you disconnect an agent. Every member's. See
  [Connect your agent](/start/connect-your-agent/).
- **Hosting**: on Kubernetes, the front door: "The front door is how people get to an app on this
  Canyon: the address it answers at, and who signs them in before the app sees them."
  [How people reach apps](/self-host/front-door/) explains the choices. On a Canyon that runs apps
  on Docker, there is no front door to set. Below it, whether people may open
  [database sessions](/build/your-apps-data/).
- **Patching** (beta): whether Canyon patches the platform under your apps, and rebuilds on newer
  build tools. Shown to admins only. See [the platform rule](/rules/platform.known-vuln/).
- **GitHub**: connected GitHub organizations and their repositories. Shown to admins only. See
  [GitHub](/build/github/).
- **Outbound calls** (beta): whether apps' calls out go through Canyon, and what they may call. Every member
  reads it; an admin changes it. See [Outbound](/org/outbound/).
- **Notifications**: the chat channels Canyon posts to. Shown to admins only. See
  [Slack and Teams](/org/integrations/).
- **Telemetry** and **Licence**: shown to admins only.

Admins change these settings. Members see them read-only, except Agents, which is every member's own.

## Approve a promotion

When "A person approves each promotion to production, here in Canyon" is on, `canyon deploy --env prod` gives a link
instead of promoting. The link opens a page such as "Promote claims-portal v1.4 to production?", or "Put claims-portal v1.2 back in
production, replacing v1.4?" for an earlier version. It shows
who asked and when, what is in production now, and what goes live. "Approve" promotes it and "Deny"
stops it. If something blocks the version, the page says "This can't go to production now" and why.

An owner or a contributor of the app, or an admin, approves it, signed in to the dashboard. A
request expires after 24 hours. If preview runs another version before it is approved, ask for a new
one from the CLI.

## Approve the CLI

`canyon login` sends you to "Sign in to the Canyon CLI". Check the code matches your terminal, then
click "Approve" or "Deny". See [Deploy on your company's Canyon](/start/deploy-on-your-companys-canyon/#2-sign-in).
