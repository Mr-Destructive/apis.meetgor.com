// Command mg is a terminal client for apis.meetgor.com.
//
// mg mirrors the API groups: blogs, links, newsletter, socials, tokenomics,
// flights, llamaline, doclet, and playable games and quizzes. Run mg help.
package main

import (
	"bufio"
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"os"
	"os/signal"
	"sort"
	"strings"
	"time"

	"github.com/Mr-Destructive/apis.meetgor.com/cli/client"
	"github.com/Mr-Destructive/apis.meetgor.com/cli/internal/play"
	"github.com/Mr-Destructive/apis.meetgor.com/cli/internal/ui"
)

var version = "dev"

// Exit codes.
const (
	exitOK          = 0
	exitError       = 1 // API rejected the request, or anything else
	exitUsage       = 2 // bad flags or arguments
	exitNotFound    = 3 // 404
	exitUnavailable = 4 // 5xx, network failure, or a dead data source
)

type usageError struct{ msg string }

func (e usageError) Error() string { return e.msg }

func usagef(format string, a ...any) error { return usageError{fmt.Sprintf(format, a...)} }

// app is what every command runs with.
type app struct {
	c     *client.Client
	out   *ui.Output
	stdin io.Reader
	in    *bufio.Scanner // line reader over stdin, for games
	err   io.Writer
}

// globals are accepted before or after the command name.
type globals struct {
	json    bool
	apiURL  string
	color   string
	noColor bool
	timeout time.Duration
}

func (g *globals) register(fs *flag.FlagSet) {
	fs.BoolVar(&g.json, "json", g.json, "print JSON instead of tables")
	fs.StringVar(&g.apiURL, "api-url", g.apiURL, "API base URL (env MG_API_URL)")
	fs.StringVar(&g.color, "color", g.color, "color output: auto, always or never")
	fs.BoolVar(&g.noColor, "no-color", g.noColor, "same as --color never (env NO_COLOR)")
	fs.DurationVar(&g.timeout, "timeout", g.timeout, "request timeout")
}

func main() {
	os.Exit(run(os.Args[1:], os.Stdin, os.Stdout, os.Stderr))
}

func run(args []string, stdin io.Reader, stdout, stderr io.Writer) int {
	tty := false
	if f, ok := stdout.(*os.File); ok {
		tty = ui.IsTerminal(f)
	}
	// Everything printed can carry server or feed text; strip terminal
	// control sequences from both streams.
	stdout, stderr = ui.NewSafeWriter(stdout), ui.NewSafeWriter(stderr)

	cfg, cfgErr := loadConfig()
	g := &globals{apiURL: client.DefaultBaseURL, color: "auto", timeout: 30 * time.Second}
	if cfg.APIURL != "" {
		g.apiURL = cfg.APIURL
	}
	if cfg.Color != "" {
		g.color = cfg.Color
	}
	if cfg.Timeout > 0 {
		g.timeout = cfg.Timeout
	}
	if v := os.Getenv("MG_API_URL"); v != "" {
		g.apiURL = v
	}

	root := commands()
	cmd, rest, err := resolve(root, args, g, stdout)
	if errors.Is(err, flag.ErrHelp) {
		return exitOK
	}
	if err != nil {
		fmt.Fprintf(stderr, "mg: %v\n", err)
		return exitUsage
	}
	if cfgErr != nil {
		fmt.Fprintf(stderr, "mg: config: %v\n", cfgErr)
	}

	mode := g.color
	if g.noColor {
		mode = "never"
	}
	out := &ui.Output{W: stdout, JSON: g.json, TTY: tty, Color: ui.ColorEnabled(mode, tty)}
	c := client.New(g.apiURL)
	c.HTTP.Timeout = g.timeout
	c.UserAgent = "mg/" + version
	a := &app{c: c, out: out, stdin: stdin, in: bufio.NewScanner(stdin), err: stderr}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()
	return report(stderr, cmd.run(ctx, a, rest))
}

// report prints err and maps it to an exit code.
func report(stderr io.Writer, err error) int {
	if err == nil || errors.Is(err, play.ErrQuit) {
		return exitOK
	}
	var ue usageError
	if errors.As(err, &ue) {
		fmt.Fprintf(stderr, "mg: %s\nRun mg help for usage.\n", ue.msg)
		return exitUsage
	}
	var p *client.Problem
	if errors.As(err, &p) {
		fmt.Fprintf(stderr, "mg: %s\n", p.Error())
		for _, e := range p.Errors {
			fmt.Fprintf(stderr, "  %s: %s\n", e.Name, e.Reason)
		}
		if p.RequestID != "" {
			fmt.Fprintf(stderr, "  request id %s\n", p.RequestID)
		}
		switch {
		case p.Status == 404:
			return exitNotFound
		case p.Status >= 500:
			return exitUnavailable
		}
		return exitError
	}
	fmt.Fprintf(stderr, "mg: %v\n", err)
	var ne net.Error
	var oe *net.OpError
	if errors.As(err, &ne) || errors.As(err, &oe) || errors.Is(err, context.DeadlineExceeded) {
		return exitUnavailable
	}
	return exitError
}

// ─── Command tree ────────────────────────────────────────────────────────────

type command struct {
	name  string
	args  string // shown in usage, like "<slug>"
	short string
	long  string
	sub   []*command
	// flags registers the command's flags and returns its action.
	flags func(fs *flag.FlagSet) action
	run   action // set by resolve
}

type action func(ctx context.Context, a *app, args []string) error

func (c *command) find(name string) *command {
	for _, s := range c.sub {
		if s.name == name {
			return s
		}
	}
	return nil
}

// resolve walks args to a leaf command and parses its flags. Flags may
// come before, between or after positional arguments.
func resolve(root *command, args []string, g *globals, help io.Writer) (*command, []string, error) {
	path := []*command{root}
	cur := root
	i := 0
	// Leading global flags.
	pre := flag.NewFlagSet("mg", flag.ContinueOnError)
	pre.SetOutput(io.Discard)
	g.register(pre)
	var lead []string
	for i < len(args) && strings.HasPrefix(args[i], "-") && args[i] != "-" {
		lead = append(lead, args[i])
		if !strings.Contains(args[i], "=") && i+1 < len(args) && takesValue(pre, args[i]) {
			i++
			lead = append(lead, args[i])
		}
		i++
	}
	if err := pre.Parse(lead); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			printHelp(help, root, path)
		}
		return nil, nil, err
	}
	for i < len(args) && len(cur.sub) > 0 {
		next := cur.find(args[i])
		if next == nil {
			if args[i] == "help" {
				target, _, _ := walk(root, args[i+1:])
				printHelp(help, target[len(target)-1], target)
				return nil, nil, flag.ErrHelp
			}
			break
		}
		cur = next
		path = append(path, cur)
		i++
	}
	if cur.flags == nil {
		if i < len(args) {
			return nil, nil, fmt.Errorf("unknown command %q for %s; see %s", args[i], fullName(path), strings.TrimSpace("mg help "+strings.TrimSpace(strings.TrimPrefix(fullName(path), "mg"))))
		}
		printHelp(help, cur, path)
		return nil, nil, flag.ErrHelp
	}

	fs := flag.NewFlagSet(fullName(path), flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	cur.run = cur.flags(fs)
	g.register(fs)
	var positional []string
	rest := args[i:]
	for {
		if err := fs.Parse(rest); err != nil {
			if errors.Is(err, flag.ErrHelp) {
				printHelp(help, cur, path)
			}
			return nil, nil, err
		}
		rest = fs.Args()
		if len(rest) == 0 {
			break
		}
		positional = append(positional, rest[0])
		rest = rest[1:]
	}
	return cur, positional, nil
}

func takesValue(fs *flag.FlagSet, arg string) bool {
	f := fs.Lookup(strings.TrimLeft(arg, "-"))
	if f == nil {
		return false
	}
	if b, ok := f.Value.(interface{ IsBoolFlag() bool }); ok && b.IsBoolFlag() {
		return false
	}
	return true
}

// walk follows command names in args as far as they go.
func walk(root *command, args []string) ([]*command, []string, int) {
	path := []*command{root}
	cur := root
	i := 0
	for i < len(args) {
		next := cur.find(args[i])
		if next == nil {
			break
		}
		cur = next
		path = append(path, cur)
		i++
	}
	return path, args[i:], i
}

func fullName(path []*command) string {
	names := make([]string, len(path))
	for i, c := range path {
		names[i] = c.name
	}
	return strings.Join(names, " ")
}

func printHelp(w io.Writer, c *command, path []*command) {
	name := fullName(path)
	if c.long != "" {
		fmt.Fprintf(w, "%s\n\n", strings.TrimSpace(c.long))
	} else if c.short != "" {
		fmt.Fprintf(w, "%s\n\n", c.short)
	}
	if len(c.sub) > 0 {
		fmt.Fprintf(w, "Usage:\n  %s <command> [flags]\n\nCommands:\n", name)
		subs := append([]*command(nil), c.sub...)
		sort.Slice(subs, func(i, j int) bool { return subs[i].name < subs[j].name })
		for _, s := range subs {
			if strings.HasPrefix(s.name, "__") {
				continue
			}
			fmt.Fprintf(w, "  %-12s %s\n", s.name, s.short)
		}
	} else {
		fmt.Fprintf(w, "Usage:\n  %s\n", strings.Join(strings.Fields(name+" "+c.args+" [flags]"), " "))
		fs := flag.NewFlagSet(name, flag.ContinueOnError)
		c.flags(fs)
		if hasFlags(fs) {
			fmt.Fprintf(w, "\nFlags:\n")
			fs.SetOutput(w)
			fs.PrintDefaults()
		}
	}
	fmt.Fprint(w, `
Global flags:
  --json             print JSON instead of tables
  --api-url URL      API base URL (env MG_API_URL, default https://apis.meetgor.com)
  --color MODE       auto, always or never (NO_COLOR disables)
  --timeout DUR      request timeout (default 30s)
`)
	if len(path) == 1 {
		fmt.Fprintf(w, `
Config: %s (api_url, color, timeout as key = value lines)

Exit codes: 0 ok, 1 error, 2 usage, 3 not found, 4 unavailable (5xx, network, dead source)
`, configPath())
	}
}

func hasFlags(fs *flag.FlagSet) bool {
	n := 0
	fs.VisitAll(func(*flag.Flag) { n++ })
	return n > 0
}
