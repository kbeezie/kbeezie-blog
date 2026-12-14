---
date: "2026-05-13"
updated: "2026-12-14"
summary: "Karl Blessing — photographer, sysadmin, and the person who runs this server. What kbeezie.com is, what it runs on, and why everything here is tested on real infrastructure first."
tags: []
position: 20
---

I'm Karl Blessing — photographer, sysadmin, and the person who built the server this site runs on. kbeezie.com is where I document what I've learned about Nginx, PHP-FPM, fail2ban, and keeping a server online without losing sleep. Too much server documentation lives at the extremes — beginner tutorials that hand you a config block with no explanation, or expert-level scripts that assume you already know why they work. I try to fill the gap between them. Every article here explains not just what to do, but what the configuration is actually doing and why it's worth your time.

**What I do when I'm not staring at access logs**

I'm a photographer and videographer. [karlblessing.com](https://karlblessing.com) is my portfolio — client work, event coverage, product photography, and the occasional short film. I've exhibited at the UICA and Kendall College of Art and Design, placed in the Michigan Press Association awards, and my work has appeared in GRCC's Display Magazine more times than I kept track of. I also have an [IMDB page](https://www.imdb.com/name/nm8987988/) which still surprises me.

I collect and restore fountain pens. [pbin.be](https://pbin.be) is my pen gallery — before-and-after shots of pens I've repaired, their histories, and the occasional deep dive into a nib that deserved better than a landfill. Fountain pens and photography feed each other: vintage pens make excellent subjects, and good photography captures the craftsmanship. I help moderate [/r/fountain_pens](https://reddit.com/r/fountain_pens), where I share what I've learned about restoration and try to keep history out of the hands of gold scrappers. There's something satisfying about taking a 100-year-old Wahl fountain pen, turning it back into a daily writer, and hopefully giving it another century of life.

**How I got here**

I've been building websites since the early 2000s — full-stack development when that just meant you knew PHP, MySQL, and how to configure Apache without breaking it. I hold associate degrees in Photography and in Web & Graphic Design from Grand Rapids Community College. I've worked as a software engineer, an e-commerce developer, a photography professor's assistant, and most recently as an e-commerce photographer cataloging donated products for online sales.

The through-line across all of it is that I build things, document what I learn, and publish the parts that might help someone else. That's what this site is.

**This site**

kbeezie.com runs on a Debian VPS behind Cloudflare, served as a static site. I write the articles as Markdown, and a Next.js build compiles them to flat HTML that Nginx serves directly — no CMS, no database, and no PHP in this site's request path. The [Leaving Bludit](/leaving-bludit-a-static-site-isnt-faster/) essay covers why I made that move and what it cost. The [Security Series](/security-series) is the best place to start if you're locking down a server, and [Start Here](/start-here/) covers everything else.

The box itself still runs PHP-FPM and MariaDB for the WordPress and Bludit sites I host for others, but kbeezie.com does not. That's the part that matters to me: the content is mine, it's portable, and nothing between a reader and an article is executable.

The site has been through a few engines over the years — WordPress, Nibbleblog, back to WordPress, then Bludit, and now this static build. The through-line never changed: everything published here is something I run myself. No theoretical configurations. No untested advice. If it's on this site, it ran on my server first.
