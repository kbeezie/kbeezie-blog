---
title: "Disposable Data, Anchored Reputation"
date: "2026-12-14"
discussion: 2
summary: "If your site or server were breached tonight, what would the fallout actually be — and which earlier decisions decide whether it's boring or catastrophic?"
category: "discussion"
tags: [security, hardening]
audit:
    lastAudit: "December 2026"
    summary: "This is a risk-posture essay, not a hardening guide. It walks a six-rung ladder of breach outcomes — from a defaced static site to a compromised identity layer — and asks at each rung what an earlier decision determined about the blast radius. The through-line is that data is disposable by design and reputation is the one asset that isn't."
    scope: "The essay covers web-facing sites and servers only. It states practices as personal policy rather than universal rules, and cross-links the hardening, backup, and migration articles that carry the how-to."
    updates:
    - date: "2026-12-14"
      text: "Initial publication — breach-fallout thought exercise covering the six-rung ladder, silent compromise, the backup-as-attack-surface inversion, and the trust argument that ties back to the SSL-first policy."
---

### It's 2am and the site is wrong

Most of what gets written about server hardening answers one question: how do I not get breached. That's the right first question. There's a second one underneath it that usually goes unasked, and it's the one that decides how bad a breach actually is — if this box were compromised tonight, what does the fallout look like?

Not the exploit. The aftermath. Who notices, what's gone, what survives, how long until the site is boring again.

Two ideas carry the rest of this:

**Blast radius** is the set of things a single compromise touches. The data is the part people expect. The trust is the part they only notice afterwards.

**Disposable versus anchored.** Data is disposable by design — configs, content, databases, an entire VPS can be rebuilt from backup. Reputation is anchored: the domain, the mail, the reader's trust. Those have to survive any single failure, because you can't re-provision them.

One scope note: this is about web-facing sites and servers. Not your laptop, not your work machine. And the mindset going in matters — a VPS is not an extension of your home machine. It's a target sitting in public view with a fixed address, even if there's an edge server in front of it.

### The ladder

Six rungs, each worse than the last. The point isn't to rank disasters. It's that at every rung, the fallout was decided *before* the breach, by a choice that had already been made.

:::info
**The thing to sit with**

For each rung, ask: what would this cost me, what would I have to tell someone, and which of my own decisions is the reason it's this bad — or this dull?
:::

---

### Rung 1 — A static site, defaced

Someone gets in and changes a page.

The fallout is visible, embarrassing, and contained. There's no application to abuse and no database to leak, because there's nothing there but files.

**The way in is usually the account you gave access to.** A static site being compromised usually means the SSH, SFTP, or FTP account was compromised — which happens on a server where each site has its own user for file transfer, or worse, a generic FTP server shared across several. That makes this rung parallel to the account compromise down at Rung 3: if it wasn't a shell or file-transfer account, then the webserver engine itself is what got attacked.

**Static site does not mean static host.** A static site on hosting that still executes PHP is a static site that can stop being one — get write access to the web root and you can drop an `index.php` where `index.html` used to be. On kbeezie.com that path is closed: the nginx config for this domain denies requests for PHP outright and serves files only. That's a configuration choice, not a property of static hosting.

**Recovery:** if the site lives in a git repo, restore the last good commit and redeploy. Not every static site is in one — plenty of one-page sites never will be — and that's where backups carry you instead.

Here's how [my backup script](/automated-off-site-backups-rclone/) splits it:

```text
--daily    configs, home directories, databases — no www
--weekly   above + www code, no uploads
--monthly  above + www full, with uploads
```

For a static export that rebuilds from git, that split is reasonable — the web root is reproducible from the repository, so it doesn't need its own daily copy. The advice changes for a flat-file site. When the files in the web root are the database, leaving `www` out of the daily backup is a mistake: the thing you can't regenerate is the thing you didn't back up. For flat-file, pull the cadence a tier tighter — weekly becomes daily, monthly becomes weekly. And if the site updates regularly, the monthly-only snapshot is a week stale before you notice.

The one part the cadence gets right regardless: `rsync --delete` against a snapshot removes anything that doesn't match the source, which is the same result git gives you by a different route.

**Detection is not always obvious.** You'd like to think a defacement announces itself on the homepage. It doesn't have to. An inserted script tag can deliver tracking, drop an affiliate cookie (the Amazon/ebay kind), or run client-side malware — and the page looks fine to you when you open it. A defacement is only the loud version. A silent injection in a page that looks unchanged burns trust the same way.

**The earlier decision:** no writable application layer, and a webserver configuration that refuses to execute anything.

**The trust part:** a defacement restored within the hour and explained reads as competence. One that lingers reads as the other thing. And a silent injection that kept serving affiliate cookies for a month reads worse than either.

---

### Rung 2 — The same surface, on a CMS

Same defacement, but now the site is WordPress or Bludit: a login, a session handler, a database, a plugin surface.

Two things change. **The blast radius gains a hidden layer.** An application can be manipulated in ways that don't show on the homepage — a webshell dropped in a plugin directory, a redirect bolted onto one article, spam written into the database. The page looks right and something underneath is wrong. And if you weren't the sole developer of that CMS, the injected code is harder still to find: you wouldn't know which of the many libraries and assets was the compromised one.

**And the data is no longer only yours.** User accounts, drafts, content that belongs to other people. The moment PII (_Personally identifiable information_) is in the blast radius, the recovery question gets a second clause: not just "is the site restored" but "what was taken, and do I owe someone a notification about it."

If that notification goes out, assume the passwords are gone with the data. They're hashed in the database, but a hash isn't a secret in the way a password is — it's a puzzle with the answer already committed. Tell people to change them, and tell them not to reuse them anywhere else. That's the reason password re-use is bad practice in the first place, and a breach is the moment it stops being abstract.

The restore story is the same. The review afterwards is heavier.

**The earlier decision:** what the CMS held in the first place — and whether the accounts had 2FA.

<!-- pagebreak -->

### Rung 3 — An account on the box

Not the site — a user. Two different things live under this rung, and they have different ceilings.

**An application account.** Somebody's WordPress login. Maybe the password was phished through a page that looked exactly like the real login, maybe it was reused from a breach somewhere else, and maybe there was no 2FA on the account to begin with. I have watched this happen on my own box: the account was compromised, and the attacker created more administrator accounts — several, because they kept failing at whatever they were trying. What they could not do was anything that reached the filesystem. That ceiling isn't WP-CLI — it's file ownership. The tree sits as `theuser:www-data`, and nginx and PHP-FPM run as `www-data`, not as me. Nothing in the web root is group-writable except the uploads directory. So an admin account can edit posts and pages, because those are database rows, and it can drop media into uploads, where it sits and gets served. It cannot install a plugin or write a file anywhere else in the tree, because the process doing the writing is `www-data` and the directory it would be writing to doesn't grant it the bit. WP-CLI gets around this only because I run it from a shell as the user who owns the files — and the cron jobs that use it run as that same user, not as the web server.


That ceiling is a property of the earlier decision, not luck. It also isn't absolute: it holds against application-level abuse of an account, not against engine-level memory corruption in the interpreter itself. No permission model inside a CMS stops that — which is what [PHP2Shell](/php-defense-in-depth-after-php2shell/) was about.

**A shell user.** The unprivileged account you log in with — the one that has sudo, but where sudo asks for the password. Compromise that and the rules change: it can read and modify every file it owns, replace site code, change what gets served, and its story doesn't stop at one site.

What a shell-user compromise can reach depends on how it got in. If the vector was a stolen SSH key, the attacker has a way in and no password — sudo still asks, and the environment stays unprivileged. If the vector was the password itself — leaked, reused, or guessed because SSH still accepts password authentication — then the same secret that opened the login opens `sudo`. One password, two doors. The ceiling that looked like "unprivileged" turns out to be root, and the only thing that kept it shut was [turning password authentication off](/hardening-ssh/) before anyone got the password.

That's the argument for key-only SSH put in a way that has teeth: it isn't hygiene, it's the separation of two secrets. The key gets you in. It doesn't get you up.

If the account does get compromised, the fix isn't surgical — kill the user, reset the userspace, restore from backup. And pay attention to two things while doing it: the database dumps, and the time of compromise, so the snapshot you restore predates it.

**The earlier decision:** pool and user isolation. If every site shares one engine and one user, a breached account reaches everything. If they're isolated, it reaches one.

### Rung 4 — Root on the box

The entire VPS.

Now everything hosted is suspect and everything on the machine is untrusted — including its own logs, and including its own backups if the attacker had the access to touch them.

**Find the how before you restore.** A snapshot predates the attack, so restoring it puts you back at the moment before — which is only useful if you know what got you there. Was it a compromised password? Then check that the email on record is one you still control, change the credentials, turn on 2FA. Was it a vulnerable plugin or theme? Then purge it, because otherwise you'll restore straight back into the same hole. This is the detective work, and it can get uncomfortable: you may have to ask an editor, a client, or a customer about their password habits and their ability to tell a real login page from a fake one. The uncomfortable conversation is cheaper than doing this twice.

**Recovery is a rebuild, not a restore.** Provision fresh, redeploy from a backup you've looked at, then check the configuration you're restoring rather than assuming it's clean.

There is a shortcut, and it's worth knowing it exists. Providers like Linode sell whole-box backups on a paid retention window. — a paid retention window on whole-box images. If the virtual machine itself is compromised, restoring a snapshot from a few days back gets you a working box in minutes rather than an afternoon of rebuild. The catch is that it's all-or-nothing: the snapshot restores the whole machine or none of it, so you can't pull back one clean config out of an otherwise dirty image. It's the fast lane out of Rung 4, not a substitute for the selective backup you keep yourself.

Which is where the retention design earns its keep. The daily backups carry `/etc`, `/root`, `/usr/local`, `/var` minus the fluff, and `dpkg.list` — the config and package state that's slowest to reconstruct. Three days of those sit on the server; thirty days of everything live on the home server and in the cloud. The box can lose its own copies and the restore still exists elsewhere.

**The earlier decision:** whether the box was worth taking. That's the data-minimization payoff — if the server only ever held public content, a root compromise is expensive in time and cheap in trust. If it held private data, it's the other way around.

---

### The quiet compromise

Everything above assumes you find out. A parasite doesn't want that.

A burglar wants out. A parasite wants to stay — compromised, undetected, spending your resources: compute (a miner), bandwidth (a mail relay or an open proxy), or storage, a phishing page or a malware payload sitting on your disk and served from your domain.

That last one costs more than the resources it takes. It **rents your trust**. The victim sees your domain on their screen, not the attacker's, and the blame lands on you for a crime you didn't commit and may never have noticed.

The layer in front of your box is where you'd hear about it — with limits worth being honest about. Cloudflare's Free plan doesn't scan your origin's files: there's no malware scanner for your disk at that tier, and the malicious-uploads detection that would do it is an enterprise add-on. What the free plan gives you is signal, and only some of it is on by default. The managed ruleset is on by default and blocks a lot of the exploit traffic that would cause a compromise in the first place — that's prevention, not detection. Client-side security (formerly Page Shield) will inventory every script your pages load once you switch script monitoring on; on the free tier it's monitoring only — no malicious-script classification, no alerts, no connection or cookie monitoring — so you get the list and you spot the odd one yourself. Security Insights checks the account configuration periodically and flags what's misconfigured. None of it reads the file sitting on your disk, so treat it as a smoke alarm, not a scan.

The CSAM scanning tool is available on free zones at no cost and is off by default — you have to turn it on. It's the one to enable the moment you're letting anyone else upload media to your server. It hashes images as they enter Cloudflare's cache and compares them against known-abuse lists; on a match it blocks the URL and emails the address you verified. Two things to keep straight: it inspects what Cloudflare's cache serves, not your origin's disk, and enabling it means accepting that tool's own terms. Check what your provider actually offers, and turn it on before the day it matters.

**Uploads are an architectural decision, not a feature.** The moment a server accepts files from someone else, it accepts whatever they upload. Anonymous uploads — no account, no verification, anyone — aren't worth it on a box you're responsible for: the risk is theirs and the blame is yours. A known account is a different question; someone you actually deal with, like a domain owner who needs to publish content, needs somewhere to put it. But even then, the obligation doesn't transfer. Files on your server are your responsibility to check, and if something illegal lands there, your domain is what serves it. Decide where uploads can go, who can put them there, and how often you look — before you enable it, not after.

**How you'd notice — and the honest limit:** Monit catches the greedy one. A miner that pins the CPU, a mail flood that saturates the interface, disk growth that doesn't match anything you added — those surface against thresholds. The patient one is behavioral, not resource-shaped: a file that only does anything when a specific URL is requested, a cron that runs weekly, something that waits. Health monitoring doesn't catch that, because the health is fine. 

How visible any of that is depends on the box. On a small VPS — a couple of gigabytes, no control panel to bury it in — a resource spike shows up in the provider's own graph before you ever log in, and a miner is loud. On a server that's already busy, the same spike disappears into the baseline, and finding what's eating it becomes its own investigation. Small and boring has that going for it: you notice.

What catches the patient one is change detection — which is the other thing a static site is good for. Every file in that webroot has a known origin, so anything else is an anomaly in a tree that should be reproducible from a build. `git status`, an `rsync -n --delete` against a known-good source, or a file-integrity checker will all show the file that doesn't belong. On a CMS, the same file looks like every other modified file.

**The earlier decision:** going static shrank not just the attack surface but the hiding space.

---

### The backup is a second copy of the attack surface

Worth stating plainly, because backups get treated as pure upside.

A backup is a second copy of everything the server knew, sitting somewhere quieter, patched less often, and reached by the same credentials. Two questions follow, and most operators never ask either:

- **What am I actually copying?** If the server holds nothing sensitive, a clean backup is the whole story rather than a second incident.
- **Where does the copy sit?** A home server over Tailscale and an encrypted cloud drive are both still somebody else's disk. Encryption helps if the disk is taken — it doesn't help if the credentials that unlock it are what got taken.

That second one is the trap: a database backup contains every hashed password the site ever held, plus whatever PII sat in the user table. A backup is only as private as the place you put it, and "private cloud storage" means "a cloud server," which may not be much safer than the home server it mirrors. Keep sensitive material off the box exactly *because* the box has two quiet copies of itself — you can't back up what was never there. That habit is invisible to readers until the day it's the entire story.

<!-- pagebreak -->

### Rung 5 — The hosting account

Not the server; the login to the hosting provider. Phishing, a reused password, no 2FA, a convincing support chat.

The box isn't yours anymore. Every recovery path that assumed control of the provider is gone, and the backups you were counting on are reachable by whoever holds the account.

**Recovery isn't fixing a server — it's rebuilding an identity with the provider.** And if that recovery flow runs through your email, and the email is compromised too, the ladder reaches the floor.

There's an ugly middle step people forget: before you can rebuild anything, you have to get the compromised account or server *shut down*. That's a support queue, not a terminal — and it's worth spending the time on, because a box you've lost control of isn't just an outage, it's an asset with your name on it, doing whatever it's doing. A downed site is better than a site that's serving someone else's activity, or showing everyone that you were compromised. You'd rather be offline than be the story about how your domain hosted something awful.

**The earlier decision:** 2FA on the host account — and keeping the identity anchors somewhere the host can't reach them.

Keeping those pieces apart is personal policy, not a rule. Plenty of people consolidate deliberately and it's defensible — it's a trade-off either way. I split registrar, DNS, mail, and host against each other because I used to work around affiliate marketers, who treat all data and all hosting as disposable. They spin up another server, spin up another domain, and lose nothing that mattered to them. What they can't spin up is the trust they spent getting there.

So: Cloudflare holds domain registration and DNS for most of my domains — their at-cost registration requires using at least their free DNS, which is how those two ended up in the same company. One domain sits at a different registrar with Cloudflare as its DNS. Mail is Proton Mail with custom domain support. Hosting is Linode, which has been boring for a decade and a half. Boring is what I want.

**A note on Cloudflare, since it's the one consolidation:** the company is built on redundancy, and a multi-region failure there is a problem of a different scale than mine. Their redundancy protects *availability*, though, not my *control of the account*. If the account goes, everything Cloudflare holds goes with it — and a domain lost inside a compromised account is slow to get out. That's the gap the rest of the split is there to cover.

---

### Rung 6 — The identity layer

Not a server at all: the registrar, the DNS, or the mail.

Lose the mail and you lose the recovery link from the registrar — but that's one path, not the only one. If you turned on 2FA, the authenticator is still there. If you saved the recovery codes, they're there when the authenticator isn't. If the registrar has your phone number on file, you have a call or a text. And when all of that fails, there's the manual route: contact support, prove who you are with a government ID and whatever account details you can recall, and wait. Some registrars will do that. Some won't — and not everyone is willing to hand a scan of their ID to a support agent anyway. Nobody should be counting on that path.

Lose the registrar and you can't point the domain at the server you still control. Lose the DNS and the site exists but nothing reaches it. The pieces are independent until you need them, and they're only an anchor if you set them up before you needed them.

The registrar account doesn't even have to be *compromised* for this rung to go badly. It can just be left unlocked. A registrar transfer lock is a checkbox, and it's the difference between someone needing your login to move the domain and someone being able to start the transfer because the lock was never set. DNSSEC is another toggle — without it, DNS answers are only as trustworthy as the path they came over, and the pointer away from your real server can be overridden. Enable DNSSEC. Lock the domain. 

A transfer would be worse than a hijack, because getting it back from wherever it landed may be impossible. Out of the ruins, this is the rung that can take the name with it.

**Recovery here is not "how long."** It's "do I have enough independent proof to get it back at all" — and which of those paths was set up *before* you needed one decides whether this is a bad week or you lose the name.

**And this is the one asset on the whole ladder that isn't disposable.** Every other rung can be rebuilt from something. This one has to be proved.

---

### Trust gets attacked without you

One more failure mode that doesn't need your server at all.

Suppose this site were served over plain HTTP. A hostile network path — a compromised router, a disreputable ISP — can inject into the page in transit: ads, tracking, a malware prompt. The attacker gets the value, and **you get the blame**. The reader who saw an ad on the article doesn't have the frame to suspect the transit layer; the domain in their history is mine. It wasn't me — but that's not what it looks like.

So SSL-first isn't a policy about the reader's data, because a site that doesn't sell anything doesn't have much for a man-in-the-middle to take. It's about keeping the transport from being **polluted in my name**. That's why [the SSL page](/ssl-first/) is a policy rather than a preference.

---

### Verify, then verify again

Every rung above ends the same way, and it's the part that outlasts the repair: once the site is back, verifying that it's *actually* clean takes longer than the restoration did.

The restore is the quick part — a git revert, an rsync, a snapshot. The work is the audit after it: checking that nothing else on the box changed, that no other user's password was touched, that the config you restored wasn't the config that got you in, that the door you've just closed was the door that opened. The attacker had time in there. The restoration takes an afternoon; proving you got all of it takes the days after.

The two habits that make that possible are the ones you already built: documentation of what the box is supposed to look like, and backups old enough to predate the breach. What to verify is dictated by what you run — and if you wrote it down, you know what to look for.

---

### What this is actually about

None of this is about expecting the breach. If any of the six rungs were likely, the site would already look different.

It's the same reasoning as picking the [least worst combination for the stack](/leaving-bludit-a-static-site-isnt-faster/): you don't pick it because it's probable, you pick it because it's the one you can live with if the odds come up wrong. Servers can be replaced. A reader who thinks I served them malware can't be — and neither can a domain I can't prove is mine.

Every hardening choice on this site is quietly a reputation decision wearing infrastructure clothes.
