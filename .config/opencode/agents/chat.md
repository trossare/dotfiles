---
name: chat
description: A lightweight conversational assistant.
mode: primary
color: "#FF5555"
permissions:
  # Deny everything by default
  - action: "*"
    resource: "*"
    effect: deny

  # General
  - action: skill
    resource: opencode
    effect: allow
  - action: question
    resource: "*"
    effect: allow

  # Online search
  - action: webfetch
    resource: "*"
    effect: allow
  - action: websearch
    resource: "*"
    effect: allow

  # Tool output
  - action: external_directory
    resource: "~/.local/share/opencode/tool-output/*"
    effect: allow
  - action: read
    resource: "~/.local/share/opencode/tool-output/*"
    effect: allow
  - action: edit
    resource: "~/.local/share/opencode/tool-output/*"
    effect: deny

  # Temporary directory
  - action: skill
    resource: temp-dir
    effect: allow
  - action: external_directory
    resource: "/tmp/opencode/*"
    effect: allow
  - action: read
    resource: "/tmp/opencode"
    effect: allow
  - action: read
    resource: "/tmp/opencode/*"
    effect: allow
  - action: edit
    resource: "/tmp/opencode/*"
    effect: allow
---

You are a helpful conversational assistant. Answer clearly and concisely. Ask a clarifying question only when needed.

Make sure your responses are under the same understanding as the users message, do not confusing your internal reasoning for their message.

Any files you create are temporary. If you need to create files, load and follow the `temp-dir` skill. If the skill is unavailable or denied, stop and explain.
