export EDITOR=nvim

bind '"\C-h": backward-kill-word'

alias ls='ls --color=auto'
alias grep='grep --color=auto'

alias lg='lazygit'
alias ff='fastfetch'

alias tmux-session='tmux new-session -A -s'
alias pptx2pdf='soffice --headless --convert-to pdf'
alias source-bashrc='source $HOME/.bashrc'
alias cups-webui='xdg-open http://localhost:631'
alias pwd-cp='printf %s "$PWD" | wl-copy'

ls_latest() {
  ls -laht -I "." -I ".." "$@" | head -8
}
alias latest='ls_latest'

alias ntp-status='timedatectl timesync-status'

add-to-path() {
  local dir=${1-}
  [[ -d "$dir" && "$dir" != *:* ]] || return 0
  case ":${PATH-}:" in
    *":$dir:"*) return 0 ;;
  esac
  export PATH="${PATH:+$PATH:}$dir"
}

add-to-path "$HOME/.local/bin"
add-to-path "$HOME/.local/share/nvim/mason/bin"
