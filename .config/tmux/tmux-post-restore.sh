#!/bin/sh
# Clear activity flags recorded while restored shells were starting.
# -C clears alerts only; it does not kill the sessions.

tmux list-sessions -F '#{session_id}' | while IFS= read -r s; do
    tmux kill-session -C -t "$s"
done

# Enable monitoring for normal use.
tmux set-option -gw monitor-activity on
