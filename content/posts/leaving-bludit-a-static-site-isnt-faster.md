---
title: "Leaving Bludit: A Static Site Isn't a Faster Site"
date: "2026-12-14"
discussion: 1
summary: "kbeezie.com left Bludit for a static Next.js export — not for speed, but for a smaller attack surface, less maintenance, and tooling I could stop fighting."
category: "discussion"
tags: [bludit, development, security]
audit:
    lastAudit: "December 2026"
    summary: "This is a decision essay, not a deployment guide. It documents why kbeezie.com moved from Bludit to a static Next.js export — a smaller attack surface, less maintenance, and tooling I stopped fighting — and states plainly that the move was not a performance gain. It closes by defining the threshold at which the site would become a Node.js application instead of a static export."
    scope: "This essay covers the reasoning behind the migration and the architectural line between a static export and a Node.js application. It does not reproduce deployment steps; the Nginx, Cloudflare, and build configurations live in their respective guides, cross-linked inline."
    updates:
    - date: "2026-12-14"
      text: "Initial publication — decision essay on the migration of kbeezie.com from Bludit to a static Next.js export. Cross-linked to the Bludit advisory round 2, production patches, PHP2Shell defense-in-depth, and human-in-the-loop position articles."
---

kbeezie.com no longer runs on Bludit. Where the site used to be a PHP application behind Nginx — an engine to keep patched, a login form to keep locked down — it's now a directory of Markdown files compiled to flat HTML at build time and served as static files. That reads like a performance decision. It wasn't. The old Bludit theme already scored 100 on PageSpeed Insights, and the static export hits the exact same 100. I didn't move to make the site faster; I moved because I was tired of maintaining a PHP engine the site didn't actually need.

### The site has a migration history

kbeezie.com has been through this cycle a few times: WordPress, then Nibbleblog, back to WordPress, then Bludit Pro, and now a static export out of Next.js. Every move came down to whether the underlying engine was still worth the maintenance overhead.

I looked at flat-file CMSes this time too, like Grav and its kin. They solve the database problem, sure — content lives as plain files — but they still run a PHP engine, still ship a login form, and still carry a plugin surface. I would have just traded one patch treadmill for a slightly shorter one. Going static goes all the way: no runtime engine at all, just files and a build step.

Back when they were the big hype, Drupal and Rails could have been on that list too. Neither made much sense unless I was willing to dedicate an entire VPS to one stack. This box shares itself among Nginx, PHP, and MariaDB across several sites, so a heavy framework that wants the room to itself is a poor neighbor. Whatever I picked had to sit quietly alongside everything else already running.

### What actually changed

:::cardgrid
:::card
**Performance**

Both the Bludit theme and the static export score 100 on PageSpeed Insights. If raw speed had been the goal, this migration would have been wasted effort.
:::
:::card
**Attack surface**

There is no PHP interpreter in this site's request path, no database, and no login form. The exposed surface drops to Nginx and the static files it serves.
:::
:::card
**Maintenance**

No more patching a CMS on top of the server, and no custom fork of Bludit to keep up with.
:::
:::

### The box, measured

None of this was driven by resource pressure. The VPS serving this site also runs Nginx, PHP-FPM, MariaDB, fail2ban, Tailscale, and a Discord bot under Monit's watch — and a typical snapshot sits nearly idle:

```text
$ free -hm
               total        used        free      shared  buff/cache   available
Mem:           1.9Gi       951Mi       153Mi       124Mi       1.2Gi       1.0Gi
Swap:          495Mi       256Ki       495Mi

$ uptime
 01:02:29 up 1 day, 21:44,  1 user,  load average: 0.02, 0.01, 0.00
```

That snapshot was captured mid-December 2026, with the main site still on Bludit and the static build still parked on the bench subdomain.

A load average under a tenth of a core, with about a gig of RAM available. That cuts both ways. It's why the migration was never about speed — the box already had plenty of headroom. It's also the baseline I keep in mind before adding any Node.js worker down the road: the server stays lean because I'm picky about what earns a resident process, and going static doesn't change that habit.

PHP-FPM and MariaDB are still running because other sites on the box still need WordPress. What changed is that kbeezie.com no longer touches them. There's no path from a request on this domain to a PHP interpreter anymore. The remaining sites keep their engines isolated in their own pools — the same containment the PHP2Shell piece argued for from the server side.

### What I was actually tired of

A good chunk of the past year went into patching Bludit. The [Advisory Round 2](/bludit-pro-3-22-0-advisory-round-2/) post documented seven CVEs alongside errors in an AI-generated manifest, and the [production patches](/bludit-pro-3-22-0-production-patches/) post walked through the fork I maintained to close gaps upstream hadn't touched. The 3.x line ended at 3.22.0, tagged on May 11, 2026. Since then, master has taken 337 commits — fixes for a predictable preview token, path traversal in the image-delete endpoint, SVG uploads carrying active content, a session-role desync, CSRF on GET actions, and stored XSS through tag names among them — and none of it has shipped as a release. The version string on master went to 4.0.0-beta-1, then back down to 4.0.0-alpha-1 with a commit message saying it isn't ready for the beta label. For Pro, my only visibility is the contributor channel, and 3.22.0 is still what it offers. The fixes exist; there's just no release to install them from. You run the alpha, or you maintain a fork. I maintained a fork.

None of it is theoretical from my side. I can line a couple of my fork's patches up against upstream commits by name: the session-role re-read I did in login.class.php appears upstream as "refresh the session role from the users database," and the page-UUID validation in pages.class.php shows up as "validate the page uuid and keep it and the owner on edit." My AJAX-endpoint ownership checks have counterparts in the commit list too. But a few things I patched don't appear upstream at all — filesystem.class.php wasn't touched once in those 337 commits, so rejecting `..` in `deleteRecursive()` is still mine alone. We found some of the same holes, and some of them are still only patched in my fork.

Every CVE was a reminder of the real cost: a dynamic CMS means an engine and a session layer that both have to stay airtight. For a site that is — as I've said before — roughly 99% text, that's a lot of moving parts to babysit for very little return.

I have no interest in becoming the unofficial maintainer of a Bludit fork. That's not a knock on the project; it's just a boundary on where I'm willing to spend my time.

### Attack surface, stated honestly

:::warning
**Static isn't hack-proof**

Static sites aren't magically immune to compromise, and I don't want to pretend otherwise. They just give an attacker a lot less to poke at.
:::

There's no application layer here for someone to reach through — no interpreter, no database, no login endpoint, and no template engine evaluating input. The [PHP2Shell piece](/php-defense-in-depth-after-php2shell/) looked at the problem from the other angle: no `php.ini` tweak saves you from engine-level memory corruption, so defense means per-site FPM pools and OS-level isolation. Going static sidesteps that problem completely by removing the engine from the path.

If someone wants to compromise this site now, they have to find a flaw in Nginx itself or a mistake in how I configured it to serve files. That's a much shorter list than "Nginx, PHP-FPM, the Bludit codebase, and every plugin." You still have to keep the server patched, of course, just not a CMS sitting on top of it.

### The tooling was the surprise

I expected to like the smaller attack surface. What caught me off guard was how much smoother the build tooling made the things I used to do by hand.

In Bludit, the callout boxes and card grids in my articles were raw HTML pasted straight into the editor. Now they're simple fenced blocks — `:::info`, `:::warning`, `:::card` — that a small parser turns into clean markup at build time. Tag consistency used to rely on me remembering what I'd already created; now a build check rejects any post with a category or tag outside my allowlist. Sitemaps, pagination, and canonical URLs — things that used to mean plugins or manual cleanup — are just functions.

Everything I used to fight the CMS to do, I now write once in code and apply across every post. That's the part I'd really hate to give up.

The day-to-day workflow is simpler too. There's no admin panel to log into and no web form fields to mis-click — I edit a Markdown file in Zed, run the export, and push the output. The whole project moves cleanly between my Mac mini and my Linux laptop, and I could build it straight on the VPS if I ever needed to. Putting it in a private Git remote solves portability even better: if I'm away from my main desk and need to fix a typo or publish an update, I can pull, build, and deploy from anywhere.

Markdown itself was a pleasant surprise. It cares about indentation and blank lines a bit like Tailwind cares about utility order, but there isn't much syntax to keep in your head, and the source files stay readable as plain text even before a build runs. That holds up well until a page needs genuinely complex layout or interactivity. Eventually, flat Markdown gives way to reusable components, structured data files, or a database behind Node if a site outgrows static content — none of which is a reason to complicate things today.

<!-- pagebreak -->

### Build-time work is local work

There is one minor performance-related perk worth mentioning. With a static export, the heavy lifting — parsing Markdown, running syntax highlighting, generating the sitemap — happens on my machine at build time instead of on the VPS per request. Nginx goes back to doing the one thing it's best at: serving files off disk.

Still, I want to be realistic about how much difference that makes. The old site was already fast because the theme was lean and Cloudflare sat in front of it. Shifting CPU work to my local machine is a nice bit of hygiene, not a speedup any visitor is going to notice. If speed were the only reason, I wouldn't have bothered.

### The job-board reason

Then there's the practical career angle I almost left out: local web-development job listings. Plenty of them ask for React, Next.js, and TypeScript — three tools I hadn't spent real time with, mostly because I'd assumed the ramp-up would be steep. It's a lot like how Docker looks when you're already comfortable with jails and Incus, right up until you actually sit down and use it.

Rebuilding the site gave me a real look at how the stack fits together — its conventions, its strictness, and what the build pipeline expects. It's not deep mastery yet, just solid working familiarity, which puts me way ahead of where I started.

From what I've seen so far, Node and React cover much of the same ground PHP did for me, and Tailwind feels like a natural evolution from the old Bootstrap days — just a more direct way of handling layout problems. I'll own the self-interest here: doing a migration partly to sharpen skills on a modern stack is completely fine, as long as I'm honest that the infrastructure case stands on its own.

### When this becomes a Node.js app

A static export is the right stopping point for this site, and I don't see that changing anytime soon. Still, the line where that changes is clear: this becomes a Node.js app the moment the site needs server-side behavior that can't be prebuilt — user accounts, moderated comments, or anything writing state per request.

Crossing that line wouldn't require starting over. The same Next.js project can run as a Node.js server behind Nginx, with Nginx reverse-proxying to it the exact same way it used to talk to PHP-FPM. All the Markdown content stays untouched; only the serving layer changes. Knowing that escape hatch exists without re-architecting the content model makes the static choice an easy one.

Even then, I'd be cautious about adding another resident process. The VPS stays comfortable at roughly a gigabyte of available RAM — a bit more now that I retired the Squid outbound proxy that used to handle PHP's external traffic — and a persistent Node worker has to earn its footprint alongside PHP-FPM and MariaDB.

<!-- pagebreak -->

### How it actually got built

Visually, the new site is almost a direct clone of the old Bludit layout. Rather than starting a design from scratch, I stripped my existing Bludit theme down to its bare structure and CSS, leaving behind Bootstrap, Prism.js, and all the Bludit template logic. That kept the look and feel identical while cutting out the complexity of wiring custom features into Bludit's kernel.

In Bludit 3.x, getting things right meant reading the core source directly, because the public documentation had gone stale and hadn't kept pace with the branch. Part of why that's unsurprising is right there in the repository: the commit history includes changes authored by Claude, and pull requests merged from Claude branches. I don't mean that as a knock on the maintainer — a small project using AI to ship more than it could manage alone is a reasonable trade — but it's a clean example of the failure mode this site keeps circling. When a tool authors the changes, nobody is forced to internalize them, and the documentation is the first thing to drift. The code ships; the explanation of the code doesn't.

Moving to Next.js let me replace those CMS workarounds with straightforward components and build-time Shiki highlighting.

Most of my time on this migration wasn't spent writing TypeScript from memory — I don't have that muscle yet. It went into defining the constraints (flat Markdown, strict tag validation, static export, zero runtime bloat), using an AI assistant to get past unfamiliar React and Next.js boilerplate, and verifying the build output. That's the same [human-in-the-loop workflow](/where-i-let-ai-help-and-where-i-dont/) I've written about elsewhere on the site: working in an unfamiliar stack doesn't require writing every line solo, as long as you understand what the code is doing and test it before you ship it. If I didn't bother to verify and learn how the thing works, then I might as well have stayed where I was.

### Who this is for

I don't want to pitch static exports as the universal right answer. It works here because the site is mostly text, single-author, and has no user accounts. The second you're building for someone else's workflow, the math changes.

If I'm hosting a client site and they want to log into a browser dashboard to update pages, I'm still reaching for a CMS. I don't hand out shell or SFTP access on shared servers, and "edit a Markdown file and run a build script" isn't a workflow I can hand off to a non-technical client. Bludit would still fit that niche if it had active upstream security releases; WordPress, for all its sprawl, at least ships patches quickly, and that release cadence matters in the real world.

WordPress still runs several client sites on this exact VPS today, and it stays for good reasons: people who want browser-based editing, photo galleries, and ready-made layouts. None of that applies to a personal technical blog, which is why kbeezie.com moved and those sites didn't.

There's no single best stack. Most real infrastructure work comes down to picking the set of trade-offs you're actually willing to maintain — not whatever looks cleanest on a benchmark chart.

### The hat I keep putting on

Most of the decisions that shaped this migration weren't code decisions. They were trade-off calls: what to run, what to drop, and when an unfamiliar route was worth the learning curve. No amount of code saves you from those. You either make them honestly or you wake up maintaining something you should have stopped maintaining years ago.

That's the part of the work I've come to enjoy more than the typing. "Software architect" is as good a label as any for it, but the label matters less than the habit: define the constraints, weigh the least worst combination, and be able to explain why.

That's the real reason kbeezie.com is static now. Not because static is faster — it isn't — but because for this site, right now, it's the least worst combination I could find.
