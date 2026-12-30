# muse-social

Drop a post into a folder. Twice a day, Muse picks up whatever is due and publishes it to Instagram through its Instagram connector. A small local web page shows what's coming up.

No database and no dependencies: the folders are the schedule.

```
queue/     posts waiting to go out (you add these)
posted/    published posts, each with result.json holding the post link
failed/    posts Muse couldn't publish, with the reason. Move one back to queue/ to retry.
removed/   posts taken off the calendar from the web page. Move one back to queue/ to restore it.
```

## A post

One folder per post in `queue/`. Make it by hand or with **New post** on the web page, which writes the same folder. Name it however you like; date first keeps it sorted. The date in `post.md` is what counts, not the folder name.

```
queue/2027-01-05-morning-beach/
  post.md
  01.jpg
  02.jpg        ← more files make a carousel, in filename order
```

`post.md`:

```markdown
---
date: 2027-01-05
slot: morning     # a pickup name from config.json
account: main     # an account name from config.json
type: carousel    # post | carousel | reel | story
status: approved  # draft posts are never published
title: Beach day  # optional; the page shows the folder name otherwise
---
The caption, exactly as it should appear. #hashtags
```

A post goes out at the first pickup at or after its date and slot. If the computer was asleep at pickup time, it goes out at the next one. The web page flags any post that can't go out, such as one with a missing image or an unknown slot.

## The web page

Setup keeps the page running at http://localhost:4321: a calendar (day, week, month), a queue and a profile grid.

- **Reschedule:** drag a post to another day (it keeps its pickup), or to another pickup in week and day views. On a phone, open the post and use **Move to**. Only posts still in `queue/` can move, and never to a pickup that has passed. Moving edits `date` and `slot` in `post.md`; the folder keeps its name.
- **Review:** open a post to edit its caption, **Approve** it (drafts are never posted), send it **Back to draft**, or **Remove** it. Removing moves the folder to `removed/`; nothing is deleted. Approving a draft opens the next one, so a batch of drafts can be worked through in one go.
- **Create:** **New post**, or the **+** in a calendar cell to start on that day and pickup. Add photos or videos, a caption and a type, then **Schedule** (`status: approved`) or **Save draft**.

The page listens on localhost only. Anyone who can reach it can add and move posts, so share it only on a private network (for example with `tailscale serve`).

## Setup

On a Mac, paste this into Terminal:

```sh
curl -fsSL https://raw.githubusercontent.com/ryanapfel/muse-social/main/install.sh | bash
```

It downloads muse-social to `~/muse-social`, offers to install Node and [Muse Code](https://dev.meta.ai/docs/muse-code) if they're missing, and asks two questions: the Instagram account to post to, and the pickup times (default 09:00 and 18:00). Then it:

- schedules the pickups
- starts the web page and keeps it running, including after a restart
- offers to open Muse once, so you can sign in, trust the folder and check Instagram shows up in `/mcp`
- checks everything and opens http://localhost:4321

You still connect Instagram in Muse yourself. Run the same line again to update; your posts and settings stay.

Already have the folder? `node bin/muse-social.mjs setup` does the same. `doctor` rechecks the setup, and `uninstall` stops the pickups and the page.

`config.json`:

| Key | Meaning |
|---|---|
| `pickups` | Slot names and the local times Muse runs, e.g. `"morning": "09:00"` |
| `accounts` | Names you use in `post.md`, each with its Instagram `handle`. Muse refuses to post if the connected account is a different one. |
| `port` | Port for the web page |
| `muse.command`, `muse.args` | Override how a pickup starts Muse. Default: `muse exec --prompt-file prompts/pickup.md --disable-approval` |

## How a pickup works

1. launchd runs `node bin/muse-social.mjs run` at each pickup time (setup installs this).
2. If nothing is due, it stops there without starting Muse, so an empty pickup costs nothing.
3. Otherwise it starts Muse with `prompts/pickup.md`. Muse follows the skill in `.agents/skills/instagram-poster/`: it lists due posts, publishes each one, and records the result with `muse-social done` or `fail`.

Logs are in `logs/pickup.log`.

## Commands

```
node bin/muse-social.mjs setup                set up or change handle and pickup times
node bin/muse-social.mjs doctor               check the setup
node bin/muse-social.mjs uninstall            stop the pickups and the page
node bin/muse-social.mjs list                 every post and its state
node bin/muse-social.mjs due                  what the next pickup would publish
node bin/muse-social.mjs run                  run a pickup now
node bin/muse-social.mjs serve                the web page (setup keeps it running)
npm test
```

## Not yet verified

This hasn't been tested against a real Muse and Instagram account yet. Before trusting it:

- **Connector access from Muse Code.** The Instagram connector is documented in the Muse app. Confirm that `muse exec` can use it: in `muse`, run `/mcp` and look for Instagram tools.
- **Approvals.** Muse asks before publishing by default. Unattended pickups need Instagram publishing allowed without a prompt; `status: approved` in `post.md` is the approval. If Muse still asks, the post lands in `failed/` with a reason.
- **Local media.** Check that the connector accepts files from disk. Some publishing APIs need a public image URL.
- **Video.** The web page shows a blank tile for reels and other videos instead of a preview.
