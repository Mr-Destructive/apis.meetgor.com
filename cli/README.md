# mg

A terminal client for apis.meetgor.com. One static binary, standard library only.

```sh
cd cli && go build -o mg ./cmd/mg
```

## Commands

```
mg index                                    API groups
mg profile | socials | blogroll [--q]
mg blogs ls [--tag go] [--section posts] [--from 2026-01-01] [--limit n] [--cursor c]
mg blogs search <words|-> [--any] [--in title,summary,content]
mg blogs get <slug>
mg links ls | search <words|->
mg newsletter ls [--q] | get <slug> | stats
mg tokenomics models [--provider openai,google] [--sort input_price]
mg tokenomics cheapest --in 1M --out 100k [--provider] [--min-context 128k]
mg tokenomics compare <model> <model>... | - [--in 1M --out 100k]
mg tokenomics estimate <model> --in 1M --out 100k
mg flights query [--near BOM --radius 50km] [--bbox s,w,n,e] [--airline] [--airborne|--on-ground]
mg flights airports [--q]
mg llamaline timeline [--provider] [--type model_released] [--from] [--to]
mg llamaline models [--provider]
mg doclet inspect <file|-> [--name file.pdf]
mg doclet capabilities
mg games
mg play <game> [--resume id] [game options]   tic-tac-toe, chess, rock-paper-scissors, handy-cricket, virtual-fight
mg quiz [topic]
mg completion bash|zsh|fish
mg version
```

`mg help <command>` shows the flags of any command.

## Behaviour

- Output: aligned tables on a terminal, tab-separated rows without a header when piped, JSON with `--json` (accepted anywhere on the line).
- Server: `--api-url`, then `MG_API_URL`, then `api_url` in `$XDG_CONFIG_HOME/mg/config` (default `~/.config/mg/config`), then `https://apis.meetgor.com`. Point it at `http://localhost:8787` for `wrangler dev`.
- Config keys: `api_url`, `color` (auto, always, never), `timeout` (like `10s`).
- Color: off when piped, with `NO_COLOR` set, or with `--color never`.
- Stdin: `-` reads the search words, the model list, or the file to inspect from stdin. Games and quizzes read one answer per line, so moves can be piped.
- Exit codes: 0 ok, 1 error, 2 usage, 3 not found, 4 unavailable (5xx, network failure, dead data source).

Searches, model comparisons, timelines and flight queries use the HTTP QUERY method; the client package exposes it as `Client.Query`.

## Completions

```sh
source <(mg completion bash)            # ~/.bashrc
source <(mg completion zsh)             # ~/.zshrc
mg completion fish > ~/.config/fish/completions/mg.fish
```

## Name

`mg` is two letters, the initials behind the domain, and does not clash with any API group name. It does clash with the `mg` micro-Emacs editor some systems ship; build with `-o meetgor` if you have that installed.
