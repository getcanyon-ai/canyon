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

<a class="dark:sl-hidden" href="/screens/fleet-light.webp"><img src="/screens/fleet-light.webp" alt="The fleet of the demo org Meridian: four counts, a line saying to start with claims-portal, a Needs you list with a leaked secret, a blocked app, and an app never reviewed and with no owner, and claims-portal's details panel open beside the list." width="1056" loading="lazy"></a>
<a class="light:sl-hidden" href="/screens/fleet-dark.webp"><img src="/screens/fleet-dark.webp" alt="The fleet of the demo org Meridian: four counts, a line saying to start with claims-portal, a Needs you list with a leaked secret, a blocked app, and an app never reviewed and with no owner, and claims-portal's details panel open beside the list." width="1056" loading="lazy"></a>

An admin's counts and lists cover the whole org; a member's cover their own apps. A member's fleet opens
on "Your apps", the apps they own or work on, and "All apps" shows the rest of the org. Above the list,
"Needs you" says what needs a person. It can say:

- apps with a secret in their code: rotate the key, then upload a fix;
- apps blocked at review: fix the blocking finding, or
  [have it approved](/org/who-can-do-what/#approving-a-blocking-finding);
- apps whose last run failed: the run says why;
- apps whose blocking finding was approved: check the reason still holds;
- apps with no owner: assign one, or claim it;
- apps never reviewed: deploy or check it so Canyon reviews it.

"Only apps that need you" also picks apps waiting on your decision: a patch asking to go to production, or a
destination [refused on its outbound allowlist](/org/outbound/#on-an-apps-page) that nobody has allowed or dismissed.

**The list.** Where people sign in, an Access column says who can open each app, and a filter picks
by it. "Filter" also has "Only apps that need you". In an app's details
panel, security responders and admins can stop its production, and admins can lift its hold
([Stopping production](/org/who-can-do-what/#stopping-production)). For an app outside their teams, a
responder does either on the app's row.

**The details panel.** Click a row to open its panel beside the list. When something blocks the app,
"Copy for your agent" copies the problem for a coding agent. "All activity" opens its audit trail. On
a wide screen, with the keyboard in the list, `j` and `k` move between rows, Space opens or closes
the panel, Enter opens the app whose panel is open, and Esc closes the panel.

**Recent activity.** Under the list, the org's latest deploys, reviews and promotions, with failures
from the last 24 hours first. "Open audit" opens the [audit trail](/org/audit-trail/).

## An app's page

<a class="dark:sl-hidden" href="/screens/app-blocked-light.webp"><img src="/screens/app-blocked-light.webp" alt="claims-portal's page: its headline says the newest version is blocked by one finding, with the fix to copy for an agent. The previous version keeps running in preview, and its three go-live checks are met." width="1056" loading="lazy"></a>
<a class="light:sl-hidden" href="/screens/app-blocked-dark.webp"><img src="/screens/app-blocked-dark.webp" alt="claims-portal's page: its headline says the newest version is blocked by one finding, with the fix to copy for an agent. The previous version keeps running in preview, and its three go-live checks are met." width="1056" loading="lazy"></a>

The "⋯" button ("More actions") holds "Take preview offline", "Take production offline" and, for
the app's owners and admins, "Rename…" and "Delete app…". For security responders and admins it also
holds "Stop production". Further down the page:

- **Review**: what blocks comes first. What doesn't block waits behind "Doesn't block". See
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
