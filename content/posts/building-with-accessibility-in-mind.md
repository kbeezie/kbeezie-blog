---
title: "Building With Accessibility in Mind (Even When You're Not an Expert)"
date: "2026-05-25 15:12:50"
summary: "I'm deaf, not blind. But resources like captions — or the lack of them — got me thinking about accessibility that shaped every heading, table, font choice, and link on this site. No WCAG checklists, just perspective and routine."
category: "discussion"
tags: [accessibility]
audit:
    summary: "This article is a personal reflection on accessibility practices — not a compliance guide. It documents the reasoning behind structural decisions made across this site during the May 2026 content audit."
    lastAudit: "November 2026"
    meta:
    - label: "Environment"
      value: "Debian Trixie (13)"
    - label: "Bludit"
      value: "Pro 3.22.0 (BrownBear Build)"
    - label: "PHP-FPM"
      value: "8.5.12"
    scope: "This article draws on concepts from [Section 508 accessible typography guidelines](https://www.section508.gov/develop/fonts-typography/) and the broader principle that structural HTML benefits all users — not just those using assistive technology."
    updates:
    - date: "2026-05-22"
      text: "Initial publication. Documents the accessibility rationale behind the May 2026 site-wide audit: table-to-card-grid migration, callout box contrast adjustments, system font stack, descriptive link text conventions, and the heading hierarchy that underlies the site's structure. Framed through the lens of deafness and caption dependency — a single missing feature as a metaphor for exclusion."
---

I'm deaf. Not blind. But captions got me thinking something about accessibility that transferred straight into how I build websites: when content isn't designed with you in mind, you don't struggle with it — you leave.

Captions are one of the reasons I can watch a technical tutorial, follow a photography vlog, or understand what's happening in a video someone sent me. Without them, the content doesn't exist or is frustrating to watch. It's not that I can't always find ways around it, it just sours the experience for me.

That experience — being locked out of something because of missing accessibility or language options — is what I think about when I'm writing content. I'm not an accessibility consultant. I don't audit sites for WCAG compliance. But I do know what it feels like to be excluded by an interface, and that shapes some of my decision making when I build websites.

---

### Headings Aren't Decoration

When I first started building websites, I thought heading levels were about font size. `<h1>` is big, `<h2>` is smaller, `<h3>` is smaller still. Pick the one that looks right.

That's wrong, and it matters more than almost anything else on the page.

Screen readers build an outline from heading levels. A user can jump from heading to heading, skipping over paragraphs they don't need, the same way a sighted reader scans for the next section break. If your page goes `<h1>` → `<h3>` → `<h2>` → `<h4>` because that's what looked balanced in the CSS, a screen reader user gets a broken map. The outline makes no sense. I sometimes get this wrong when building, but I try to go back to it when I remember. 

On this site, the rule is simple: the page title is the only `<h2>`. Every section heading is `<h3>`. Sub-sections under that would be `<h4>` — I haven't needed them yet, but the path is clear. Emphasis like **Prerequisites**  or **Disclaimer**  stays as `<p><strong>` — it's a label, not a heading, and putting it in the document outline pollutes it with noise.

This costs nothing to implement. It's just routine. Once you decide on a heading structure, you stick to it.

---

### Tables: They're Fine Until They're Not

A `<table>` with five columns looks great on a 27-inch monitor. On a phone held in portrait, it's either pinched to illegibility or scrolls horizontally — and screen readers have to narrate every cell in row-major order, which turns a quick-reference table into a minutes-long recitation.

On this site, I've been moving away from tables toward card grids. A two-column CSS grid that stacks into a single column on narrow screens. Each card has a title, a short description, and — critically — the information is self-contained. A screen reader announces a card, reads its content, and moves on. There's no "column 3 of 5" context to lose.

The jail rationale table in the [fail2ban guide](/fail2ban-nftables-blacklists) used to be five columns: jail name, signal, threshold, ban duration, and an explanation. On mobile it was a disaster. Now it's four cards in a grid, each one a self-contained summary of one jail. The reader gets the same information in any viewport, in any reading mode, without context collapse.

Tables still have their place. The incremental banning formula table — three columns, short values — works fine in a table. But if you find yourself writing a table with paragraphs in the cells, those paragraphs want to be cards.

---

### Fonts: Readability Over Style

I used to choose fonts the way I chose wallpaper — pick what looks good and move on. But typeface choice affects whether someone can read your content at all.

Sans-serif fonts — the ones without the little decorative strokes at the ends of letters — are generally more readable on screens than serif fonts. The [Section 508 guidelines on accessible typography](https://www.section508.gov/develop/fonts-typography/) recommend sans-serif for body text, with a minimum of 12pt (16px) for body copy. Serif fonts aren't banned, but they introduce visual complexity that disproportionately affects readers with dyslexia, those prone to visual fatigue, or anyone navigating cognitive overload.

This site uses a system font stack — whatever sans-serif font the visitor's operating system provides as the default. On macOS that's San Francisco, on Windows it's Segoe UI, on Linux it's whatever the distribution ships. System fonts have two advantages: they're already tuned by the OS vendor for on-screen readability, and they require zero downloads. No web font files to load, no flash of unstyled text, no layout shift when the custom font finally arrives.

If you do need a custom font — a specific brand typeface, or something with a distinctive character that a system font can't match — services like Google Fonts and Font Squirrel let you filter by category ("sans-serif"), and some offer a "legibility" or "accessible" tag. Those filters exist for a reason. A decorative serif headline font might look great in your design mockup and be unreadable at 14px on a lower end display. Filter first, preview second. And if one typeface doesn't hold up at every screen size, CSS @media queries let you swap weights or adjust sizing per breakpoint — so a font that works for headlines on desktop doesn't have to strain at 14px on a phone.

One more thing about custom fonts: if you're loading them from a CDN rather than hosting the `.woff2` files locally, set a solid fallback stack. CDNs can be erratic. They can blip more often than your server does across a mesh of networks. When they do, anyone visiting your site sees whatever you put in `font-family` after your custom font name. If you wrote `font-family: "Fancy Display", serif;` and the CDN blips, every visitor gets a serif fallback — which on most systems means Times New Roman. A system font stack as your fallback means a CDN outage is invisible to the reader. The text looks slightly different, but it's still legible sans-serif, and most people won't notice the difference.

Beyond the typeface itself, line height matters more than most people think. The Section 508 guidelines recommend a line height of at least 1.5× the font size. Tighter line spacing forces the eye to work harder tracking from the end of one line to the start of the next — for someone who loses their place easily, that effort compounds with every paragraph until they stop reading entirely. A little extra breathing room between lines costs nothing in terms of page weight and makes a measurable difference in readability.

---

### Color: Contrast Is the Bare Minimum

I'm not colorblind. I have an Associate's in Fine Arts — I've spent a few years in darkrooms and behind viewfinders thinking about contrast, subject isolation, changes in light, and how the eye moves through a composition. But none of that training taught me to think about color as an access issue. It taught me to think about color as a tool for directing attention. It turns out those two things overlap more than you'd expect.

In photography, if your subject doesn't separate from the background, the image doesn't usually read. There are times you deliberately blend them — a portrait fading into shadow, the reveal of an object half-hidden — and that works because you're in control of the moment. The viewer leans in. On a web page, nobody leans in. They scroll. Low-contrast body copy doesn't get read — not because the reader is lazy, but because their eye has to work harder to isolate the shapes of the letters from the background behind them. It is similar to the mental fatigue I can get from reading lips all day — my brain has to work overtime to catch most of it. When interpreting visual details requires that same constant concentration, the mental effort never really pauses. It’s a level of exhaustion others might only feel after six uninterrupted hours staring at a terminal.

The callout boxes on this site used to have bright orange borders on warm orange-tinted backgrounds. They stood out. They also looked like warning alerts, which they weren't. Changing them to a muted steel-blue border on a near-white background did two things: it stopped screaming "emergency" at every reader, and the darker border against the lighter background improved contrast — the same principle as separating a portrait from a busy backdrop, just applied to a CSS hex code.

The principle is simple: if the only way to distinguish two pieces of information is by color, you've lost some of your readers. An error message that turns red without also adding an icon or a bold label is invisible to someone with red-green color blindness. A link that's only distinguishable from body text by a subtle color shift might as well not exist for someone who doesn't perceive that shift.

On a text-heavy site like this one, I get most of this for free. There are no infographics, no dashboards, no color-coded status indicators. But the callout boxes, the code blocks, the inline links — those small decisions compound.

---

### Links Should Survive Being Read Out Loud

Screen readers can extract all the links on a page and present them as a list. If your link text is "click here" or "read more," that list is useless. The reader hears "click here, click here, read more, click here" with no context for where any of them go.

The fix is trivial: write link text that describes the destination. "The fail2ban with nftables guide" instead of "click here for the fail2ban guide." It reads naturally in context and survives extraction. It's also better for sighted readers skimming the page, which is everyone.

<!-- pagebreak -->

### What I Don't Do (Yet)

I use ARIA sparingly and only where the purpose is unambiguous. An `aria-label="Page navigation"` on a nav element tells a screen reader what that block is for — it's a signpost, not a complex interaction. That's the kind of ARIA worth using: the simple, well-understood labels that browsers and screen readers have supported consistently for years.

What I avoid are ARIA roles and states that override native HTML semantics. If I mark up a `` and then add `role="tab"`, `aria-selected`, and `aria-controls` to make it behave like a tab panel, I've now taken on the responsibility of managing keyboard focus, state announcements, and panel visibility — all things the browser would have handled for free with a simpler approach. A misconfigured `aria-expanded` that never updates is worse than no ARIA at all, because it actively lies to the user about what's happening on the page.

For a content-focused site with no custom widgets, standard HTML elements with proper heading hierarchy and descriptive link text cover most of what complex ARIA would add. If I introduce interactive components later, I'll learn the relevant ARIA patterns properly before shipping them. Until then, simplicity is the more accessible choice.

---

### The Real Takeaway

You don't need to be an accessibility expert to build something that doesn't exclude people. You need to care about the experience of someone who isn't you, and you need to make the low-effort decisions correctly: heading levels, link text, contrast, font choice, structural HTML. Most of it is routine, not expertise.

The caption gap taught me that a single missing feature can make content useless. I can't fix every accessibility problem on the web, but I can make sure my own site doesn't shut the door on someone the way a missing caption shuts it on me.

---

### Accessibility Checkers Are Already in Your Workflow

Most of the performance tools I regularly use also check for accessibility issues.

[PageSpeed Insights](https://pagespeed.web.dev/) runs Lighthouse under the hood and gives you an accessibility score alongside your Core Web Vitals. The breakdown flags specific issues: contrast failures, missing labels, heading order problems. If you're already testing performance, the accessibility check costs you nothing extra.

For a quicker look, Chrome's DevTools has a Lighthouse tab built in — no extension needed. Run an accessibility audit against a local development build before it ever hits production. It won't catch everything (automated tools can't tell you if your alt text is useful, only whether it exists), but it catches the structural problems: heading hierarchy, link text, contrast ratios, form labels.

If you want a dedicated accessibility checker, [WAVE](https://wave.webaim.org/) from WebAIM runs as a browser extension and overlays results directly on the page — errors, alerts, and structural outlines in context rather than in a separate report. [axe DevTools](https://www.deque.com/axe/devtools/) from Deque is the industry standard for automated accessibility testing and integrates into both browser DevTools and CI/CD pipelines if you're maintaining a larger project.

None of these replace testing with an actual screen reader. But they catch some of the obvious pitfalls — the stuff you'd fix if you knew it was broken — and that alone puts you ahead of most sites on the web.

---

### Going Further

I'm deaf, but I'm not fluent in ASL. My experience is one data point, not the whole spectrum. For deaf and hard-of-hearing readers who do use ASL as a primary language, sites like [DPAN](https://dpan.tv/) (the Deaf Professional Arts Network) publish content created and communicated entirely in ASL — no captions to chase, no lip-reading fatigue, just native language content. That's a different kind of access than the one I need, but it matters just as much.

If you're looking for a deeper dive into the standards and guidelines that shape accessible web content, here's where to start:

* [WCAG 2.2 Quick Reference](https://www.w3.org/WAI/WCAG22/quickref/) — the current Web Content Accessibility Guidelines, filterable by level (A, AA, AAA) and by component (text, images, forms, etc.). Not light reading, but it's the standard most accessibility laws reference.
* [Section 508 Accessible Typography](https://www.section508.gov/develop/fonts-typography/) — referenced earlier in the fonts section. Part of the broader Section 508 standards that apply to US federal agencies and any organization that does business with them.
* [WAI Making Audio and Video Media Accessible](https://www.w3.org/WAI/media/av/) — covers captions, transcripts, audio descriptions, and sign language alternatives. If you publish video or audio content, this is where the caption conversation starts.
* [WebAIM](https://webaim.org/) — a nonprofit at Utah State University that publishes practical, readable guides on accessibility testing, screen reader usage, and contrast checking. Their [contrast checker](https://webaim.org/resources/contrastchecker/) is a quick way to test color combinations without installing anything.

None of these are prerequisites for caring about accessibility. They're where you go when you want to move from "I think this helps" to "I know this meets a standard." The routine comes first. The reference material backs it up.
