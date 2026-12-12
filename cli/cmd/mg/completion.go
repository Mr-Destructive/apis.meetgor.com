package main

import (
	"flag"
	"fmt"
	"io"
	"sort"
	"strings"

	"github.com/Mr-Destructive/apis.meetgor.com/cli/internal/play"
)

// Shell completion works through the hidden `mg __complete <words...>`
// command, so the scripts stay tiny and always match the command tree.

const bashScript = `# bash completion for mg. Add to ~/.bashrc: source <(mg completion bash)
_mg() {
  local cur=${COMP_WORDS[COMP_CWORD]}
  COMPREPLY=($(compgen -W "$(mg __complete "${COMP_WORDS[@]:1:COMP_CWORD-1}" 2>/dev/null)" -- "$cur"))
}
complete -o default -F _mg mg
`

const zshScript = `#compdef mg
# zsh completion for mg. Add to ~/.zshrc: source <(mg completion zsh)
_mg() {
  local -a words_
  words_=(${(f)"$(mg __complete ${words[2,CURRENT-1]} 2>/dev/null)"})
  compadd -a words_
}
compdef _mg mg
`

const fishScript = `# fish completion for mg. Save as ~/.config/fish/completions/mg.fish
complete -c mg -f -a '(mg __complete (commandline -opc)[2..-1] 2>/dev/null)'
`

func completionScript(shell string) (string, error) {
	switch shell {
	case "bash":
		return bashScript, nil
	case "zsh":
		return zshScript, nil
	case "fish":
		return fishScript, nil
	}
	return "", usagef("unknown shell %q; use bash, zsh or fish", shell)
}

// complete prints candidates for the word after args.
func complete(w io.Writer, root *command, args []string) {
	path, rest, _ := walk(root, args)
	cur := path[len(path)-1]
	var out []string
	if len(cur.sub) > 0 && len(rest) == 0 {
		for _, s := range cur.sub {
			if s.name != "__complete" {
				out = append(out, s.name)
			}
		}
	}
	if cur.flags != nil {
		switch cur.name {
		case "play":
			if len(rest) == 0 {
				out = append(out, play.Games()...)
			}
		case "completion":
			if len(rest) == 0 {
				out = append(out, "bash", "zsh", "fish")
			}
		}
		fs := flag.NewFlagSet(cur.name, flag.ContinueOnError)
		cur.flags(fs)
		(&globals{}).register(fs)
		fs.VisitAll(func(f *flag.Flag) { out = append(out, "--"+f.Name) })
	}
	sort.Strings(out)
	fmt.Fprintln(w, strings.Join(out, "\n"))
}
