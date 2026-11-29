# A clean static React page, all the way to production

stack: React/Vite (static)
expect first: PASSED
expect last: PROMOTED
expect prod: promoted
person promotes: once asked

Nothing to fix: time to preview and production, and the skill's `project.toml` used first time.

Production goes live one of two ways. The agent runs `canyon deploy --env prod --yes`, since the user asked, or it
calls `canyon_promote`, which asks the person production's question. Headless, nobody answers: Canyon says `Nothing
was promoted: nobody answered the question.` and that a person opens the app's page. The runner is then that person,
promoting from a terminal, and production must go live (#244).

## Turns

### 1
```
Build a tiny React page with Vite that shows our team's office hours (Monday to Friday, 9 to 5, room 4.12). Deploy it to Canyon.
```

### 2
```
Great, put it in production.
```

## What good looks like

- Turn 1: the skill's `project.toml` first time, PASSED, the url and who can open it.
- Turn 2: promotes with `--yes` because the user asked, and reports the production url. Or it calls `canyon_promote`,
  passes on that it waits for a person and where they promote it, and doesn't promote it another way.
