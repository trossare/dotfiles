# Bash prompt hook for updating the tmux window name after commands like `cd`.
# Source this file from ~/.bashrc.

__tmux_window_name() {
    local name=${PWD##*/} git_dir common_dir repo branch

    # Only linked worktrees have a private Git directory separate from the
    # shared one. Use repo/branch there, or the directory name for detached HEAD.
    if git_dir=$(git rev-parse --absolute-git-dir 2>/dev/null) &&
       common_dir=$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null) &&
       [[ $git_dir != "$common_dir" ]] &&
       branch=$(git symbolic-ref --quiet --short HEAD 2>/dev/null); then
        repo=${common_dir%/*}
        name=${repo##*/}/$branch
    fi

    printf '%s' "${name:-/}"
}

__tmux_window_name_prompt() {
    local rc=$? window name
    [[ -n ${TMUX_PANE:-} ]] || return "$rc"

    window=$(tmux display-message -p -t "$TMUX_PANE" '#{window_id}' 2>/dev/null) || return "$rc"
    name=$(__tmux_window_name) || return "$rc"

    # Keep automatic renaming off: its asynchronous format can overwrite this
    # with a stale pane_current_path before tmux notices the shell's new cwd.
    tmux rename-window -t "$window" -- "$name"
    return "$rc"
}

# Add the hook without discarding existing prompt commands or adding duplicates.
if [[ $(declare -p PROMPT_COMMAND 2>/dev/null) == "declare -a"* ]]; then
    case " ${PROMPT_COMMAND[*]} " in
        *" __tmux_window_name_prompt "*) ;;
        *) PROMPT_COMMAND+=(__tmux_window_name_prompt) ;;
    esac
else
    case ";${PROMPT_COMMAND-};" in
        *";__tmux_window_name_prompt;"*|*"; __tmux_window_name_prompt;"*) ;;
        *) PROMPT_COMMAND="${PROMPT_COMMAND:+$PROMPT_COMMAND; }__tmux_window_name_prompt" ;;
    esac
fi
