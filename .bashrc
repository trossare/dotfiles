#
# ~/.bashrc
#

# If not running interactively, don't do anything
[[ $- != *i* ]] && return

for i in "$HOME/.bashrc.d"/*.sh; do
  if [ -r "$i" ]; then
    # shellcheck source=/dev/null
    . "$i"
  fi
done
unset i
