---
title: "A Read-Only AI Audit Loop for the Command Line"
date: "2026-11-19 00:13:42"
summary: "An AI code-audit loop for the command line: a small bash function around llm that stays read-only, checks syntax before the model sees a file, refuses credential-bearing paths, and leaves the deciding to you."
category: "discussion"
tags: [ai,cli,development]
audit:
    summary: "This guide documents a read-only AI code-audit loop built on the llm command-line tool: two bash functions that pipe files into a model, run syntax checks as advisory input rather than gates, refuse credential-bearing paths, attach verified framework references by context detection, and return findings rather than rewrites. The article is primarily about the safety boundary — what the functions do not do — rather than the model itself."
    lastAudit: "November 2026"
    meta:
    - label: "Environment"
      value: "Debian Trixie (13)"
    - label: "Python"
      value: "3.12"
    - label: "llm"
      value: "0.35+"
    compatibility: "The functions require bash and llm; the read-only pattern works on any llm release, while the tools discussion applies to llm 0.26+. Model names are placeholders — substitute whatever `llm models` reports for your provider. The advisory preflight covers PHP, shell, and Python; other file types pass through unchecked. The Bludit context detection depends on a reference file at `${HOME}/.config/ai-audit/refs/bludit.md` and should be extended only for ecosystems where the model's training data is demonstrably unreliable. Tested on Debian Trixie with Python 3.12."
    updates:
    - date: "2026-11-10"
      text: "Initial publication — CLI AI audit loop with llm installation, the ai_audit and ai_audit_dir functions (secret guard, advisory syntax preflight, Bludit context detection, FLAG/DO NOT FLAG prompt contract, glow fallback), unprivileged-by-default and agentic-separation safety guidance, and a findings-vs-rewrite tradeoff. Cross-linked to the Bludit developer reference, the Bludit production stability audit, and the PHP defense-in-depth guide."
---

When I'm working through a plugin or a config file and want a quick second set of eyes, I want that check in the same pipe as everything else — no browser tab, no paste buffer, no copying half a file into a chat window. So I wrote a small bash function around <a href="https://llm.datasette.io" target="_blank" rel="noopener">llm</a>, Simon Willison's command-line tool for language models, and it has become an optional first pass before I commit anything I'm not sure about.

The function is deliberately read-only. It pipes a file into a model, asks for findings, and prints them to the terminal. It does not run tools, does not write files, and does not get a shell. The model suggests; I decide. That boundary is the entire point, and a good portion of this article is about protecting it.

**What you need**

* `llm` installed (pipx recommended) and a model provider key configured
* `glow` for rendered markdown output — optional, the script falls back to plain text without it
* Comfort with a shell — this lives in `~/.bashrc`, not a dashboard
* The judgment to say no to the model's output, which is the only part no tool can do for you

The scripts below are a starting point, not a product. They carry my specifics — DeepSeek model names, a Bludit context detector, a particular FLAG / DO NOT FLAG contract — because that's what I actually run. If your stack differs, you'll want to edit those parts, and the context detection in particular is meant to be extended: nothing stops you from adding a catch for WordPress or a homegrown framework and attaching a reference file that corrects whatever the model gets wrong about it. None of this is difficult bash, but it does assume you're comfortable reading a shell function and changing what it matches before you lean on it. Offered in that spirit: useful, and also specific.

---

### Installing llm

`pipx` keeps llm and its dependencies out of your system Python — worth doing on a server where PHP-FPM and other services already have opinions about Python versions.

```bash
pipx install llm

# Store the key in llm's own keyring (not in a script, not in shell history)
llm keys set deepseek

# Confirm the model names your install actually exposes
llm models
```

`pip install llm` and `brew install llm` both work. The Homebrew build pins Python 3.12, which can complicate plugins that depend on PyTorch — irrelevant for the read-only functions below, but worth knowing if you later install heavier plugins. The functions never reference an API key. llm reads the key from its own store or the provider's environment variable, which keeps credentials out of your `.bashrc` and out of your shell history. Install `glow` from your package manager or its releases page if you want rendered output.

---

### The ai_audit function

Drop this in `~/.bashrc` and reload with `source ~/.bashrc`:

```bash
# ==============================================
# AI Audit — targeted code review via llm
# ==============================================

AI_AUDIT_REFS="${HOME}/.config/ai-audit/refs"

# ------ Single-file audit: bugs, security, targeted tasks ------
ai_audit() {
    local model="deepseek-v4-pro"
    if [ "$1" = "-f" ]; then
        model="deepseek-v4-flash"
        shift
    fi

    local file="$1"; shift || true
    if [ ! -f "$file" ]; then
        echo "Usage: ai_audit [-f] <file> [specific instructions]"
        echo ""
        echo "Examples:"
        echo "  ai_audit ./login.php"
        echo "  ai_audit ./form.php \"Can an unauthenticated user inject anything?\""
        echo "  ai_audit -f ./style.css \"Minify this and output the result\""
        echo "  ai_audit ./functions.php \"Which functions are unused?\""
        return 1
    fi

    # Refuse files that commonly hold secrets. Name matching is coarse —
    # it catches the files you'll actually reach for, not every case.
    case "$file" in
        *wp-config.php*|*.env|*.key|*.pem|*.p12|*id_rsa*|*id_ed25519*|*id_ecdsa*)
            echo "Refusing: credential-bearing file." >&2
            return 1 ;;
    esac

    # Local syntax check — advisory, not a gate. The output joins the
    # prompt so the model can diagnose a parse failure instead of being
    # blocked by it. Files with no checker pass through unchecked.
    local syntax_note=""
    case "${file##*.}" in
        php)     syntax_note=$(php -l "$file" 2>&1) ;;
        sh|bash) syntax_note=$(bash -n "$file" 2>&1) ;;
        py)      syntax_note=$(python3 -m py_compile "$file" 2>&1) ;;
    esac

    # --- Context detection ---
    local context=""
    local content_sample
    content_sample=$(head -100 "$file" 2>/dev/null)
    local filename_lower
    filename_lower=$(basename "$file" | tr '[:upper:]' '[:lower:]')
    local filepath_lower
    filepath_lower=$(realpath "$file" 2>/dev/null | tr '[:upper:]' '[:lower:]')

    if echo "$content_sample" | grep -qiE 'bludit|bl-kernel|bl-themes|bl-plugins' \
       || echo "$filename_lower" | grep -qE '^bl-|bludit' \
       || echo "$filepath_lower" | grep -qE '/bl-themes/|/bl-plugins/|/bl-kernel/|/bludit/'; then
        if [ -f "${AI_AUDIT_REFS}/bludit.md" ]; then
            context=$(cat "${AI_AUDIT_REFS}/bludit.md")
            echo "Attached Bludit reference (~$(wc -c < "${AI_AUDIT_REFS}/bludit.md" | numfmt --to=iec))"
        fi
    fi
    # --- End context detection ---

    echo "Auditing $file with $model..."

    local system_prompt="You are a code reviewer. Find only what is actually broken or dangerous.

FLAG if:
- Syntax error or undefined reference that would cause a fatal error
- Security hole exploitable by an unauthenticated visitor
- Logic that would silently produce wrong output for end users

DO NOT flag:
- Code style, organization, or architecture preferences
- Admin-only concerns (admins have full code execution access)
- Performance speculation without measurements
- Missing optional files or \"best practices\" that don't affect functionality

If you find nothing, say so briefly. Do not invent problems."

    if [ -n "$context" ]; then
        system_prompt="${system_prompt}

---
# VERIFIED FRAMEWORK REFERENCE (source-code-verified)
This documents the exact framework version this code targets.
- THEME_DIR_* constants are defined by the core boot sequence
  before any theme file loads — do not flag them as undefined.
- init.php is OPTIONAL for themes.
- Admin users have full code execution; admin-supplied HTML is
  not a vulnerability.
- Trust this reference over your training data for API details.

${context}
---
"
    fi

    local user_prompt="$*"
    if [ -n "$syntax_note" ]; then
        user_prompt="Local syntax check output:

${syntax_note}

If the check reported an error, treat it as the first finding and show the minimal fix.
${user_prompt}"
    fi

    # Render with glow if present, plain text otherwise.
    local -a cmd=(llm -m "$model" -s "$system_prompt")
    if [ -n "$user_prompt" ]; then
        cmd+=("$user_prompt")
    fi

    if command -v glow >/dev/null 2>&1; then
        "${cmd[@]}" < "$file" | glow -
    else
        "${cmd[@]}" < "$file"
    fi
}
```

Walking through it from top to bottom:

**Secret guard.**  Before anything reaches a model, the name-matching check refuses the files you're most likely to be tempted by: `wp-config.php`, `.env`, key files, certificates, SSH private keys. This is deliberately coarse — a file named `database.php` can hold credentials just as easily. It's a tripwire for the obvious cases, not a scanner for every case.

**Advisory syntax preflight.**  PHP, shell, and Python files get a local syntax check, but the result never blocks the audit. It's captured and folded into the prompt instead. A file that parses cleanly gets a "no problems" note the model can ignore; a file that doesn't gets the exact parser error, and the model's first job becomes explaining and fixing it. That's the behavior you actually want when you're staring at a plugin that won't load — the point is diagnosis, not gating. Files with no checker (`.conf`, `.css`, `.js`) skip this entirely and go straight to the model.

**Context detection.**  The block that greps the filename, path, and first hundred lines for Bludit markers is not there to tell the model what kind of file it's looking at — the model can infer an nginx config from the word `proxy_pass`. It's there to attach verified reference material when the model's training data is likely to be wrong. Bludit is niche enough that a model will confidently hallucinate hook signatures and constants, so the function hands it a source-verified reference and says "trust this over your training data." For nginx, WordPress, or plain PHP, training data is good enough that no reference is needed — reserve this pattern for the frameworks where the model demonstrably lies.

**The FLAG / DO NOT FLAG prompt.**  This is the feature that makes the tool usable. Most AI code review fails because the model treats it as an opportunity to perform — style opinions, architecture lectures, best-practice sermons about files it hasn't seen. The prompt forbids all of that and narrows the model to three concrete failure classes: fatal errors, unauthenticated-exploitable security holes, and silently wrong output. "If you find nothing, say so briefly" is the line that turns this from a suggestion engine into an audit.

**glow fallback.**  The final block renders markdown with `glow` if it's installed and falls back to plain text if it isn't. Piping unconditionally to a missing command would swallow the entire audit.

<!-- pagebreak -->

### The ai_audit_dir function

For a whole theme or plugin, the single-file loop isn't enough. This companion gathers every relevant file in a directory, concatenates them with `### FILE:` markers, and lets you ask a specific question across the set — or run a constrained critical-issues sweep if you don't have one:

```bash
# ------ Directory audit: gather files, answer a specific question ------
ai_audit_dir() {
    local model="deepseek-v4-pro"
    if [ "$1" = "-f" ]; then
        model="deepseek-v4-flash"
        shift
    fi

    local dir="$1"; shift || true

    if [ ! -d "$dir" ]; then
        echo "Usage: ai_audit_dir [-f] <directory> [specific question]"
        echo ""
        echo "Examples:"
        echo "  ai_audit_dir ./bl-themes/mytheme \"Are there any files that reference a function or class that doesn't exist in this theme or Bludit core?\""
        echo "  ai_audit_dir ./src \"Find any path where unvalidated user input reaches a SQL query or filesystem operation.\""
        echo "  ai_audit_dir -f ./my-plugin \"Summarize what this plugin does and how its files connect.\""
        return 1
    fi

    local tmpfile
    tmpfile=$(mktemp /tmp/ai_audit_dir.XXXXXX)

    echo "Gathering files from $dir ..."

    while IFS= read -r -d '' file; do
        echo "" >> "$tmpfile"
        echo "### FILE: ${file#$dir/}" >> "$tmpfile"
        echo '```' >> "$tmpfile"
        cat "$file" >> "$tmpfile"
        echo "" >> "$tmpfile"
        echo '```' >> "$tmpfile"
    done < <(find "$dir" -type f \
        \( -name '*.php' -o -name '*.css' -o -name '*.html' -o -name '*.js' \
        -o -name '*.conf' -o -name '*.ini' -o -name '*.yml' -o -name '*.yaml' \
        -o -name '*.json' -o -name '*.txt' -o -name '*.md' \) \
        -print0 2>/dev/null)

    local file_count
    file_count=$(grep -c "^### FILE:" "$tmpfile")

    echo "Found $file_count files ($(wc -l < "$tmpfile") lines total)."

    if [ "$file_count" -eq 0 ]; then
        echo "No matching files found."
        rm -f "$tmpfile"
        return 1
    fi

    if [ "$file_count" -gt 20 ]; then
        echo "Warning: $file_count files — that's a lot. Ctrl+C within 3s to abort."
        sleep 3
    fi

    echo ""

    # --- Context detection — same Bludit heuristic as ai_audit ---
    local context=""
    local dirname_lower
    dirname_lower=$(basename "$(realpath "$dir" 2>/dev/null || echo "$dir")" | tr '[:upper:]' '[:lower:]')
    local fullpath_lower
    fullpath_lower=$(realpath "$dir" 2>/dev/null | tr '[:upper:]' '[:lower:]')
    local content_sample
    content_sample=$(head -200 "$tmpfile" 2>/dev/null)

    if echo "$content_sample" | grep -qiE 'bludit|bl-kernel|bl-themes|bl-plugins' \
       || echo "$dirname_lower" | grep -qE '^bl-|bludit' \
       || echo "$fullpath_lower" | grep -qE '/bl-themes/|/bl-plugins/|/bl-kernel/|/bludit/'; then
        if [ -f "${AI_AUDIT_REFS}/bludit.md" ]; then
            context=$(cat "${AI_AUDIT_REFS}/bludit.md")
            echo "Attached Bludit reference (~$(wc -c < "${AI_AUDIT_REFS}/bludit.md" | numfmt --to=iec))"
        fi
    fi
    # --- End context detection ---

    if [ -n "$*" ]; then
        local user_task="$*"
        echo "Task: $user_task"
        echo ""
        local system_prompt="You are a code reviewer examining multiple files from a project.
Each file is marked with '### FILE: ' and wrapped in code fences.

The user has asked you to: ${user_task}

Answer specifically and concisely. Do not volunteer unrelated findings.
If you reference a file in your answer, use its path as shown in the FILE markers."
    else
        echo "Task: find critical issues only (no question provided — use -f for fast check)"
        echo ""
        local system_prompt="You are a code reviewer examining multiple files from a project.
Each file is marked with '### FILE: <path>' and wrapped in code fences.

FLAG ONLY:
- References to functions, classes, constants, or files that do not exist
  anywhere in the provided file set or in the framework reference below.
- Security holes exploitable by an unauthenticated visitor.
- Logic that would silently produce wrong output for end users.

DO NOT FLAG:
- Code style, organization, or architecture preferences.
- Admin-only concerns (admins have full code execution access).
- Performance speculation.
- Missing optional files.
- Any finding you are less than 90% certain about.

If you find nothing that meets these criteria, say so and stop."
    fi

    if [ -n "$context" ]; then
        system_prompt="${system_prompt}

---
# VERIFIED FRAMEWORK REFERENCE (source-code-verified)
- THEME_DIR_* constants are defined by the core boot sequence
  before any theme file loads — do not flag them as undefined.
- init.php is OPTIONAL for themes.
- Admin users have full code execution. Admin-supplied HTML in site
  settings is not a vulnerability.
- Trust this reference over your training data for API details.

${context}
---
"
    fi

    local -a cmd=(llm -m "$model" -s "$system_prompt")

    if command -v glow >/dev/null 2>&1; then
        "${cmd[@]}" < "$tmpfile" | glow -
    else
        "${cmd[@]}" < "$tmpfile"
    fi

    rm -f "$tmpfile"
}
```

Two cautions specific to the directory sweep. First, the `find` patterns include `.conf`, `.ini`, `.yml`, and `.json` — all of which can hold credentials in the wrong directory. Point this at theme and plugin folders, not project roots that might contain environment files. Second, the 20-file warning exists because a directory sweep sends the whole file set to the model at once; watch the total line count before you trust it to hold context on all of it.

---

### What the functions do not do

This is the section that matters, so read it before you use the thing.

As written, both functions are pipes. The model receives text on stdin and writes text to stdout. There is no tool flag, no shell access, no file handle, no write path. A hallucination can waste your time or produce bad advice — but it cannot delete a directory, modify a file, or run a command, because nothing here ever executes the model's output. The worst case is that you read a bad suggestion, believe it, and apply it yourself. That is a human decision, and it stays one.

llm does have a tool mode — `llm --tool` and tool plugins, available since llm 0.26 — and with it the model can execute code in your terminal. That is not a bad feature, but it is a different tool than the one above. These functions deliberately do not use it.

### Unprivileged by default, root by exception

These functions live in the unprivileged user's `~/.bashrc`, and that placement is doing real work. llm doesn't need root — only reading the file does. When you want to audit something root-owned, like a file in `/etc/nginx/snippets`, copy it down to your user and audit the copy:

```bash
sudo cp /etc/nginx/snippets/php.conf /tmp/php.conf
ai_audit /tmp/php.conf
rm /tmp/php.conf
```

This keeps llm — and its API call, and its SQLite log of every prompt and response — out of root's context entirely. Root gets the syntax check and the final write. The model only ever sees a throwaway copy.

**Keep the agentic version out of production.**  If you later decide you want llm's tool mode — the version that can actually make changes — confine it to a development environment. A sandbox, a container, a staging box, anything without a public IP and without production data. Tools change the failure mode from "bad advice" to "bad action," and the history of agentic coding tools since 2025 has been a steady reminder that models can be steered into running things you didn't intend. This is the line worth being stubborn about: the read-only functions can run anywhere; the tool-enabled version runs where a mistake is an afternoon, not an outage.

---

### Findings first, rewrites second

Both prompts ask for findings, not full rewrites. That's a deliberate default.

A rewrite is convenient — you get a corrected file back — but it's also the riskiest thing a model can produce. It may "fix" things that weren't broken, modernize syntax you didn't ask it to touch, or drop a comment that carried context you'll need six months from now. You then diff the whole file to find out what changed, which is more work than reviewing a findings list. If you prefer rewrites for small files, change the prompt — the `-f` examples in the usage text already point in that direction. Just know it's a trade, not a free upgrade: you're trading review time before the model runs for review time after.

---

### Where this fits

These functions are the CLI cousin of the workflow in the [Bludit 3.22.0 developer reference](/bludit-3-22-0-developer-reference) — that article builds a verified reference set and feeds it to a model with a canary test; this one wraps a model in a read-only pipe and attaches the same references by context detection. Both rest on the same rule: the model is a fast collaborator, not an authority.

The standard these functions are reaching for is set by the [Bludit production stability audit](/bludit-pro-3-22-0-production-patches) — a real source review that turned up eight findings a model would have needed serious steering to catch. That's the bar: the function flags, you verify, and the audit is the proof that verification still matters.

And the broader context is worth naming once. The same force that makes a model useful for code review is the one that let researchers find [PHP2Shell](/php-defense-in-depth-after-php2shell) — AI is a force multiplier in both directions. A read-only audit loop is the defensive version of that multiplier. The difference is that yours stays under human control.

---

### The one non-negotiable

Everything above is tooling. The part that cannot be skipped is the human in the loop — the same discipline documented in the [Bludit 3.22.0 developer reference](/bludit-3-22-0-developer-reference): the model suggests, you decide. These functions are built to force that arrangement — read-only, findings-first, no write path — but a script can only hold a boundary you actually believe in. The moment you let a model's output reach a server without reading it is the moment you've stopped auditing and started delegating, and delegated judgment is how a clever-sounding mistake becomes a production outage.

The loop is short and it never changes: run the audit, read every finding, decide what applies, verify against the running system, apply the change yourself. The model shortens the first step. The rest is still yours, and it's the rest that keeps you a sysadmin rather than a spectator.
