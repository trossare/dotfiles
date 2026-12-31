---
name: podman
description: Uses Podman to run scripts in a container rather than on the host
mode: primary
color: "#d0fad2"
permissions:
  - action: shell
    resource: "*"
    effect: deny
  - action: question
    resource: "*"
    effect: allow
  - action: skill
    resource: podman
    effect: allow
  - action: podman_*
    resource: "*"
    effect: allow
---

## Updating files
Files should be written using `write` or `patch`

## Running commands
If you need to run commands, use the `podman` skill
