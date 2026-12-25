# Agents run this before each of their Bash commands, through BASH_ENV. Nobody can type into those, so one that
# waits for input, such as "cat > file" with its text forgotten, would only lose minutes. Now it ends at once.
# Only the command itself: scripts and what it starts in turn may be fed through a pipe.
case $- in *c*) if [ -z "$ANEST_NO_INPUT" ]; then export ANEST_NO_INPUT=1; exec < /dev/null; fi ;; esac
if [ -n "$ANEST_OWN_BASH_ENV" ] && [ -f "$ANEST_OWN_BASH_ENV" ]; then . "$ANEST_OWN_BASH_ENV"; fi
