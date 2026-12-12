package main

import (
	"context"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"

	"github.com/Mr-Destructive/apis.meetgor.com/cli/client"
	"github.com/Mr-Destructive/apis.meetgor.com/cli/internal/play"
	"github.com/Mr-Destructive/apis.meetgor.com/cli/internal/ui"
)

func commands() *command {
	root := &command{
		name: "mg",
		long: `mg is a terminal client for apis.meetgor.com: Meet Gor's blog, links,
newsletter, LLM pricing, flight positions, AI model timeline, document
toolkit, and games you can play here.`,
	}
	root.sub = []*command{
		{name: "index", short: "List API groups", flags: noFlags(cmdIndex)},
		{name: "profile", short: "Show the profile", flags: noFlags(cmdProfile)},
		{name: "socials", short: "List social accounts", flags: noFlags(cmdSocials)},
		{name: "blogroll", short: "List the blogroll", flags: cmdBlogroll},
		{name: "blogs", short: "Blog posts", sub: []*command{
			{name: "ls", short: "List posts, newest first", flags: cmdPostsList("blogs")},
			{name: "search", args: "<words|->", short: "Search posts (QUERY)", flags: cmdPostsSearch("blogs")},
			{name: "get", args: "<slug>", short: "Show one post", flags: cmdBlogGet},
		}},
		{name: "links", short: "Link posts", sub: []*command{
			{name: "ls", short: "List links, newest first", flags: cmdPostsList("links")},
			{name: "search", args: "<words|->", short: "Search links (QUERY)", flags: cmdPostsSearch("links")},
		}},
		{name: "newsletter", short: "Newsletter archive", sub: []*command{
			{name: "ls", short: "List issues, newest first", flags: cmdNewsletterList},
			{name: "get", args: "<slug>", short: "Show one issue", flags: cmdNewsletterGet},
			{name: "stats", short: "Archive size and dates", flags: noFlags(cmdNewsletterStats)},
		}},
		{name: "tokenomics", short: "LLM pricing", sub: []*command{
			{name: "models", short: "List models with prices", flags: cmdTokenModels},
			{name: "cheapest", short: "Rank models by cost for a workload", flags: cmdCheapest},
			{name: "compare", args: "<model> <model>... | -", short: "Compare a workload across models", flags: cmdCompare},
			{name: "estimate", args: "<model>", short: "Cost of a workload on one model", flags: cmdEstimate},
		}},
		{name: "flights", short: "Live aircraft positions", sub: []*command{
			{name: "query", short: "Find aircraft (QUERY)", flags: cmdFlights},
			{name: "airports", short: "Airports that --near understands", flags: cmdAirports},
		}},
		{name: "llamaline", short: "AI model timeline", sub: []*command{
			{name: "timeline", short: "Events, newest first", flags: cmdTimeline},
			{name: "models", short: "List models", flags: cmdLlamaModels},
		}},
		{name: "doclet", short: "Document toolkit", sub: []*command{
			{name: "inspect", args: "<file|->", short: "Upload a file and show its metadata", flags: cmdInspect},
			{name: "capabilities", short: "Supported actions", flags: noFlags(cmdCapabilities)},
		}},
		{name: "play", args: "<game>", short: "Play a game in the terminal", long: playLong, flags: cmdPlay},
		{name: "games", short: "List games", flags: noFlags(cmdGames)},
		{name: "quiz", args: "[topic]", short: "Take a quiz (no topic lists topics)", flags: noFlags(cmdQuiz)},
		{name: "completion", args: "bash|zsh|fish", short: "Print a shell completion script", flags: noFlags(cmdCompletion)},
		{name: "version", short: "Print the version", flags: noFlags(func(_ context.Context, a *app, _ []string) error {
			a.out.Printf("mg %s\n", version)
			return nil
		})},
	}
	root.sub = append(root.sub, &command{name: "__complete", flags: noFlags(func(_ context.Context, a *app, args []string) error {
		complete(a.out.W, root, args)
		return nil
	})})
	return root
}

func noFlags(run action) func(*flag.FlagSet) action {
	return func(*flag.FlagSet) action { return run }
}

func want(args []string, n int, what string) error {
	if len(args) != n {
		return usagef("expected %s", what)
	}
	return nil
}

// stdinOr returns arg, or all of stdin when arg is "-".
func stdinOr(a *app, arg string) (string, error) {
	if arg != "-" {
		return arg, nil
	}
	b, err := io.ReadAll(a.stdin)
	return strings.TrimSpace(string(b)), err
}

func splitList(s string) []string {
	var out []string
	for _, p := range strings.Split(s, ",") {
		if p = strings.TrimSpace(p); p != "" {
			out = append(out, p)
		}
	}
	return out
}

// pages prints a hint when more results exist.
func more(a *app, p client.Page, shown int) {
	if a.out.JSON || !a.out.TTY {
		return
	}
	if p.NextCursor != nil {
		a.out.Printf("%s\n", a.out.Dim(fmt.Sprintf("%d of %d; next page: --cursor %s", shown, p.Total, *p.NextCursor)))
	}
}

// ─── Index and profile ───────────────────────────────────────────────────────

func cmdIndex(ctx context.Context, a *app, _ []string) error {
	idx, err := a.c.Index(ctx)
	if err != nil {
		return err
	}
	return a.out.Print(idx, func() {
		rows := [][]string{}
		for _, g := range idx.Groups {
			rows = append(rows, []string{g.ID, g.Href, g.Description})
		}
		a.out.Table([]string{"GROUP", "PATH", "DESCRIPTION"}, rows)
	})
}

func cmdProfile(ctx context.Context, a *app, _ []string) error {
	p, err := a.c.Profile(ctx)
	if err != nil {
		return err
	}
	return a.out.Print(p, func() {
		a.out.Printf("%s %s\n%s\n", a.out.Bold(p.Name), a.out.Dim(p.Handle), p.Website)
	})
}

func cmdSocials(ctx context.Context, a *app, _ []string) error {
	l, err := a.c.Socials(ctx)
	if err != nil {
		return err
	}
	return a.out.Print(l, func() {
		rows := [][]string{}
		for _, s := range l.Data {
			rows = append(rows, []string{s.Name, s.Handle, s.URL})
		}
		a.out.Table([]string{"NAME", "HANDLE", "URL"}, rows)
	})
}

func cmdBlogroll(fs *flag.FlagSet) action {
	q := fs.String("q", "", "filter by text")
	return func(ctx context.Context, a *app, _ []string) error {
		l, err := a.c.Blogroll(ctx, *q)
		if err != nil {
			return err
		}
		return a.out.Print(l, func() {
			rows := [][]string{}
			for _, b := range l.Data {
				rows = append(rows, []string{b.Name, b.SiteURL, b.Note})
			}
			a.out.Table([]string{"NAME", "SITE", "NOTE"}, rows)
		})
	}
}

// ─── Blogs, links, newsletter ────────────────────────────────────────────────

type postFlags struct {
	limit              int
	cursor, from, to   string
	sort, tag, section string
}

func (p *postFlags) register(fs *flag.FlagSet, kind string) {
	fs.IntVar(&p.limit, "limit", 20, "number of results (max 100)")
	fs.StringVar(&p.cursor, "cursor", "", "page cursor from a previous result")
	fs.StringVar(&p.from, "from", "", "published on or after (2026-01-31)")
	fs.StringVar(&p.to, "to", "", "published on or before")
	fs.StringVar(&p.sort, "sort", "", "published_at, title; prefix - for descending")
	if kind == "blogs" {
		fs.StringVar(&p.tag, "tag", "", "comma-separated tags")
		fs.StringVar(&p.section, "section", "", "posts, links, thoughts, other")
	}
}

func (p *postFlags) filter() client.PostFilter {
	return client.PostFilter{Limit: p.limit, Cursor: p.cursor, From: p.from, To: p.to, Sort: p.sort, Tags: splitList(p.tag), Section: p.section}
}

func printPosts(a *app, l *client.List[client.Post]) error {
	return a.out.Print(l, func() {
		rows := [][]string{}
		for _, p := range l.Data {
			rows = append(rows, []string{ui.Date(p.PublishedAt), p.Slug, p.Title})
		}
		a.out.Table([]string{"DATE", "SLUG", "TITLE"}, rows)
		more(a, l.Page, len(l.Data))
	})
}

func cmdPostsList(kind string) func(*flag.FlagSet) action {
	return func(fs *flag.FlagSet) action {
		var p postFlags
		p.register(fs, kind)
		return func(ctx context.Context, a *app, args []string) error {
			if err := want(args, 0, "no arguments"); err != nil {
				return err
			}
			if kind == "links" {
				l, err := a.c.Links(ctx, p.filter())
				if err != nil {
					return err
				}
				return printPosts(a, l)
			}
			l, err := a.c.Blogs(ctx, p.filter())
			if err != nil {
				return err
			}
			return printPosts(a, l)
		}
	}
}

func cmdPostsSearch(kind string) func(*flag.FlagSet) action {
	return func(fs *flag.FlagSet) action {
		var p postFlags
		p.register(fs, kind)
		anyTerm := fs.Bool("any", false, "match any word instead of all")
		in := fs.String("in", "", "fields to search: title,summary,content (default title,summary)")
		return func(ctx context.Context, a *app, args []string) error {
			if len(args) == 0 {
				return usagef("expected search words, or - to read them from stdin")
			}
			q, err := stdinOr(a, strings.Join(args, " "))
			if err != nil {
				return err
			}
			f := p.filter()
			f.Q = q
			f.In = splitList(*in)
			if *anyTerm {
				f.Match = "any"
			}
			var l *client.List[client.Post]
			if kind == "links" {
				l, err = a.c.SearchLinks(ctx, f)
			} else {
				l, err = a.c.SearchBlogs(ctx, f)
			}
			if err != nil {
				return err
			}
			return printPosts(a, l)
		}
	}
}

func cmdBlogGet(fs *flag.FlagSet) action {
	return func(ctx context.Context, a *app, args []string) error {
		if err := want(args, 1, "a post slug"); err != nil {
			return err
		}
		p, err := a.c.Blog(ctx, args[0])
		if err != nil {
			return err
		}
		return a.out.Print(p, func() {
			a.out.Printf("%s\n%s  %s\n\n%s\n", a.out.Bold(p.Title), ui.Date(p.PublishedAt), p.URL, p.Summary)
		})
	}
}

func cmdNewsletterList(fs *flag.FlagSet) action {
	limit := fs.Int("limit", 20, "number of results (max 100)")
	cursor := fs.String("cursor", "", "page cursor from a previous result")
	q := fs.String("q", "", "search titles and summaries")
	return func(ctx context.Context, a *app, args []string) error {
		l, err := a.c.Newsletter(ctx, client.NewsletterFilter{Q: *q, Limit: *limit, Cursor: *cursor})
		if err != nil {
			return err
		}
		return a.out.Print(l, func() {
			rows := [][]string{}
			for _, i := range l.Data {
				rows = append(rows, []string{ui.Date(i.PublishedAt), i.Slug, i.Title})
			}
			a.out.Table([]string{"DATE", "SLUG", "TITLE"}, rows)
			more(a, l.Page, len(l.Data))
		})
	}
}

func cmdNewsletterGet(fs *flag.FlagSet) action {
	return func(ctx context.Context, a *app, args []string) error {
		if err := want(args, 1, "an issue slug"); err != nil {
			return err
		}
		i, err := a.c.NewsletterIssue(ctx, args[0])
		if err != nil {
			return err
		}
		return a.out.Print(i, func() {
			a.out.Printf("%s\n%s  %s\n\n%s\n", a.out.Bold(i.Title), ui.Date(i.PublishedAt), i.URL, i.Summary)
		})
	}
}

func cmdNewsletterStats(ctx context.Context, a *app, _ []string) error {
	s, err := a.c.NewsletterStats(ctx)
	if err != nil {
		return err
	}
	return a.out.Print(s, func() {
		a.out.Printf("%d issues, %s to %s\n", s.Total, ui.Date(s.EarliestAt), ui.Date(s.LatestAt))
	})
}

// ─── Tokenomics ──────────────────────────────────────────────────────────────

type usageFlags struct{ in, out, cacheRead string }

func (u *usageFlags) register(fs *flag.FlagSet, in, out string) {
	fs.StringVar(&u.in, "in", in, "input tokens, like 1M or 250k")
	fs.StringVar(&u.out, "out", out, "output tokens")
	fs.StringVar(&u.cacheRead, "cache-read", "", "cached input tokens")
}

func (u *usageFlags) usage() (client.Usage, error) {
	var r client.Usage
	var err error
	if r.InputTokens, err = ui.ParseCount(u.in); err != nil {
		return r, usagef("--in: %v", err)
	}
	if r.OutputTokens, err = ui.ParseCount(u.out); err != nil {
		return r, usagef("--out: %v", err)
	}
	if u.cacheRead != "" {
		if r.CacheReadTokens, err = ui.ParseCount(u.cacheRead); err != nil {
			return r, usagef("--cache-read: %v", err)
		}
	}
	return r, nil
}

func cmdTokenModels(fs *flag.FlagSet) action {
	provider := fs.String("provider", "", "comma-separated provider ids")
	q := fs.String("q", "", "search names")
	sort := fs.String("sort", "", "name, provider, input_price, output_price, context_window; prefix - for descending")
	limit := fs.Int("limit", 20, "number of results (max 100)")
	cursor := fs.String("cursor", "", "page cursor")
	return func(ctx context.Context, a *app, _ []string) error {
		l, err := a.c.PricedModels(ctx, client.ModelFilter{Providers: splitList(*provider), Q: *q, Sort: *sort, Limit: *limit, Cursor: *cursor})
		if err != nil {
			return err
		}
		return a.out.Print(l, func() {
			rows := [][]string{}
			for _, m := range l.Data {
				rows = append(rows, []string{m.ID, m.ProviderID, ui.PerMillion(m.Pricing.InputPer1M), ui.PerMillion(m.Pricing.OutputPer1M), ui.Count(int64(m.ContextWindow))})
			}
			a.out.Table([]string{"MODEL", "PROVIDER", "IN/1M", "OUT/1M", "CONTEXT"}, rows)
			more(a, l.Page, len(l.Data))
		})
	}
}

func cmdCheapest(fs *flag.FlagSet) action {
	var u usageFlags
	u.register(fs, "1M", "100k")
	provider := fs.String("provider", "", "comma-separated provider ids")
	minContext := fs.String("min-context", "", "minimum context window, like 128k")
	modality := fs.String("modality", "", "text, image, audio, video, file, pdf")
	limit := fs.Int("limit", 10, "number of results (max 100)")
	return func(ctx context.Context, a *app, _ []string) error {
		usage, err := u.usage()
		if err != nil {
			return err
		}
		f := client.CheapestFilter{Usage: usage, Providers: splitList(*provider), Modality: *modality, Limit: *limit}
		if *minContext != "" {
			if f.MinContext, err = ui.ParseCount(*minContext); err != nil {
				return usagef("--min-context: %v", err)
			}
		}
		l, err := a.c.Cheapest(ctx, f)
		if err != nil {
			return err
		}
		return a.out.Print(l, func() {
			if a.out.TTY {
				a.out.Printf("%s\n", a.out.Dim(fmt.Sprintf("%s in, %s out, of %d priced models", ui.Count(usage.InputTokens), ui.Count(usage.OutputTokens), l.Page.Total)))
			}
			rows := [][]string{}
			for i, e := range l.Data {
				rows = append(rows, []string{strconv.Itoa(i + 1), e.ModelID, e.ProviderID, ui.Money(e.TotalCost), ui.Count(int64(e.ContextWindow))})
			}
			a.out.Table([]string{"#", "MODEL", "PROVIDER", "COST", "CONTEXT"}, rows)
		})
	}
}

func cmdCompare(fs *flag.FlagSet) action {
	var u usageFlags
	u.register(fs, "1M", "100k")
	return func(ctx context.Context, a *app, args []string) error {
		if len(args) == 1 && args[0] == "-" {
			s, err := stdinOr(a, "-")
			if err != nil {
				return err
			}
			args = strings.Fields(strings.ReplaceAll(s, ",", " "))
		}
		if len(args) < 2 {
			return usagef("expected at least two model ids (or - to read them from stdin)")
		}
		usage, err := u.usage()
		if err != nil {
			return err
		}
		cmp, err := a.c.Compare(ctx, args, usage)
		if err != nil {
			return err
		}
		return a.out.Print(cmp, func() {
			rows := [][]string{}
			for _, e := range cmp.Estimates {
				parts := []string{}
				for _, b := range e.Breakdown {
					parts = append(parts, fmt.Sprintf("%s %s", b.Component, ui.Money(b.Cost)))
				}
				name := e.ModelID
				if e.ModelID == cmp.CheapestModelID {
					name = a.out.Green(name)
				}
				rows = append(rows, []string{name, e.ProviderID, ui.Money(e.TotalCost), strings.Join(parts, ", ")})
			}
			a.out.Table([]string{"MODEL", "PROVIDER", "TOTAL", "BREAKDOWN"}, rows)
			for _, id := range cmp.NotFound {
				fmt.Fprintf(a.err, "mg: no model %q\n", id)
			}
			for _, id := range cmp.Unpriced {
				fmt.Fprintf(a.err, "mg: %q has no fixed price\n", id)
			}
		})
	}
}

func cmdEstimate(fs *flag.FlagSet) action {
	var u usageFlags
	u.register(fs, "1M", "100k")
	return func(ctx context.Context, a *app, args []string) error {
		if err := want(args, 1, "a model id"); err != nil {
			return err
		}
		usage, err := u.usage()
		if err != nil {
			return err
		}
		e, err := a.c.Estimate(ctx, args[0], usage)
		if err != nil {
			return err
		}
		return a.out.Print(e, func() {
			rows := [][]string{}
			for _, b := range e.Breakdown {
				rows = append(rows, []string{b.Component, ui.Count(b.Tokens), ui.Money(b.PricePer1M), ui.Money(b.Cost)})
			}
			a.out.Table([]string{"PART", "TOKENS", "PER 1M", "COST"}, rows)
			if a.out.TTY {
				a.out.Printf("%s %s\n", a.out.Bold("total"), ui.Money(e.TotalCost))
			}
		})
	}
}

// ─── Flights ─────────────────────────────────────────────────────────────────

func cmdFlights(fs *flag.FlagSet) action {
	near := fs.String("near", "", "airport code (BOM, VABB) or lat,lon")
	radius := fs.String("radius", "50km", "radius around --near")
	bbox := fs.String("bbox", "", "south,west,north,east")
	airline := fs.String("airline", "", "airline name contains")
	callsign := fs.String("callsign", "", "callsign contains")
	airborne := fs.Bool("airborne", false, "only aircraft in the air")
	ground := fs.Bool("on-ground", false, "only aircraft on the ground")
	minAlt := fs.Float64("min-altitude", 0, "minimum altitude in metres")
	sort := fs.String("sort", "", "altitude_m, velocity_ms, distance_km, callsign; prefix - for descending")
	limit := fs.Int("limit", 20, "number of results (max 500)")
	return func(ctx context.Context, a *app, _ []string) error {
		q := client.PositionQuery{Near: *near, BBox: *bbox, Airline: *airline, Callsign: *callsign, Sort: *sort, Limit: *limit}
		if *near != "" {
			km, err := ui.ParseKM(*radius)
			if err != nil {
				return usagef("--radius: %v", err)
			}
			q.RadiusKM = km
		}
		if *airborne && *ground {
			return usagef("--airborne and --on-ground exclude each other")
		}
		if *airborne || *ground {
			v := *ground
			q.OnGround = &v
		}
		if *minAlt > 0 {
			q.Altitude = &client.Range{Min: minAlt}
		}
		l, _, err := a.c.Positions(ctx, q)
		if err != nil {
			return err
		}
		return a.out.Print(l, func() {
			rows := [][]string{}
			for _, p := range l.Data {
				rows = append(rows, []string{
					p.Callsign,
					ui.Opt(p.Airline, func(s string) string { return s }),
					ui.Opt(p.AltitudeM, func(v float64) string { return strconv.Itoa(int(v)) + " m" }),
					ui.Opt(p.VelocityMS, func(v float64) string { return strconv.Itoa(int(v*3.6)) + " km/h" }),
					ui.Opt(p.DistanceKM, func(v float64) string { return strconv.FormatFloat(v, 'f', 1, 64) + " km" }),
					ui.Opt(p.Airport, func(s string) string { return s }),
				})
			}
			a.out.Table([]string{"CALLSIGN", "AIRLINE", "ALTITUDE", "SPEED", "DISTANCE", "AIRPORT"}, rows)
			if a.out.TTY && l.Snapshot.GeneratedAt != nil {
				a.out.Printf("%s\n", a.out.Dim(fmt.Sprintf("%d matching; snapshot %s", l.Page.Total, l.Snapshot.GeneratedAt.UTC().Format("2006-01-02 15:04 MST"))))
			}
		})
	}
}

func cmdAirports(fs *flag.FlagSet) action {
	q := fs.String("q", "", "filter by code, name or city")
	return func(ctx context.Context, a *app, _ []string) error {
		l, err := a.c.Airports(ctx, *q)
		if err != nil {
			return err
		}
		return a.out.Print(l, func() {
			rows := [][]string{}
			for _, p := range l.Data {
				rows = append(rows, []string{p.IATA, p.ICAO, p.City, p.Name})
			}
			a.out.Table([]string{"IATA", "ICAO", "CITY", "NAME"}, rows)
		})
	}
}

// ─── Llamaline ───────────────────────────────────────────────────────────────

func cmdTimeline(fs *flag.FlagSet) action {
	provider := fs.String("provider", "", "comma-separated provider ids")
	model := fs.String("model", "", "comma-separated model ids")
	typ := fs.String("type", "", "comma-separated event types, like model_released")
	from := fs.String("from", "", "on or after (2024-01-01)")
	to := fs.String("to", "", "on or before")
	limit := fs.Int("limit", 20, "number of results (max 100)")
	return func(ctx context.Context, a *app, _ []string) error {
		l, err := a.c.Timeline(ctx, client.TimelineFilter{Providers: splitList(*provider), Models: splitList(*model), Types: splitList(*typ), From: *from, To: *to, Limit: *limit})
		if err != nil {
			return err
		}
		return a.out.Print(l, func() {
			rows := [][]string{}
			for _, e := range l.Data {
				rows = append(rows, []string{e.OccurredOn, ui.Opt(e.ProviderID, func(s string) string { return s }), e.Type, e.Title})
			}
			a.out.Table([]string{"DATE", "PROVIDER", "TYPE", "EVENT"}, rows)
			more(a, l.Page, len(l.Data))
		})
	}
}

func cmdLlamaModels(fs *flag.FlagSet) action {
	provider := fs.String("provider", "", "comma-separated provider ids")
	q := fs.String("q", "", "search")
	limit := fs.Int("limit", 20, "number of results (max 100)")
	return func(ctx context.Context, a *app, _ []string) error {
		l, err := a.c.LlamalineModels(ctx, splitList(*provider), *q, *limit)
		if err != nil {
			return err
		}
		return a.out.Print(l, func() {
			rows := [][]string{}
			for _, m := range l.Data {
				rows = append(rows, []string{m.ReleasedOn, m.ID, m.ProviderID, m.Type})
			}
			a.out.Table([]string{"RELEASED", "MODEL", "PROVIDER", "TYPE"}, rows)
		})
	}
}

// ─── Doclet ──────────────────────────────────────────────────────────────────

func cmdInspect(fs *flag.FlagSet) action {
	name := fs.String("name", "", "file name to send when reading stdin (sets the type)")
	return func(ctx context.Context, a *app, args []string) error {
		if err := want(args, 1, "a file path, or - for stdin"); err != nil {
			return err
		}
		r := a.stdin
		fname := *name
		if args[0] != "-" {
			f, err := os.Open(args[0])
			if err != nil {
				return err
			}
			defer f.Close()
			r = f
			if fname == "" {
				fname = filepath.Base(args[0])
			}
		}
		if fname == "" {
			fname = "stdin"
		}
		in, err := a.c.Inspect(ctx, fname, r)
		if err != nil {
			return err
		}
		return a.out.Print(in, func() {
			rows := [][]string{
				{"name", in.File.Name},
				{"type", in.File.MimeType},
				{"kind", in.Kind},
				{"size", strconv.FormatInt(in.File.Size, 10) + " bytes"},
			}
			keys := make([]string, 0, len(in.Metadata))
			for k := range in.Metadata {
				keys = append(keys, k)
			}
			sort.Strings(keys)
			for _, k := range keys {
				rows = append(rows, []string{k, fmt.Sprint(in.Metadata[k])})
			}
			rows = append(rows, []string{"actions", strings.Join(in.SupportedActions, ", ")})
			a.out.Table([]string{"FIELD", "VALUE"}, rows)
		})
	}
}

func cmdCapabilities(ctx context.Context, a *app, _ []string) error {
	c, err := a.c.DocletCapabilities(ctx)
	if err != nil {
		return err
	}
	return a.out.Print(c, func() {
		rows := [][]string{}
		for _, x := range c.Actions {
			ok := "yes"
			if !x.Supported {
				ok = "no"
			}
			rows = append(rows, []string{x.Action, ok, strings.Join(x.Kinds, ","), x.Description})
		}
		a.out.Table([]string{"ACTION", "READY", "KINDS", "DESCRIPTION"}, rows)
	})
}

// ─── Games and quiz ──────────────────────────────────────────────────────────

const playLong = `Play a game against the computer. The server keeps the session, so
a game survives a closed terminal: resume it with --resume <id>.

Games: tic-tac-toe, chess, rock-paper-scissors, handy-cricket, virtual-fight.

Input is one move per line, so moves can also be piped in:
  printf '5\n1\n9\n' | mg play tic-tac-toe`

func cmdPlay(fs *flag.FlagSet) action {
	resume := fs.String("resume", "", "resume a session by id")
	opponent := fs.String("opponent", "", "computer or human (tic-tac-toe, chess)")
	mark := fs.String("mark", "", "X or O (tic-tac-toe)")
	color := fs.String("as", "", "white or black (chess)")
	bestOf := fs.Int("best-of", 0, "rounds, 1, 3, 5 or 7 (rock-paper-scissors)")
	overs := fs.Int("overs", 0, "overs per innings (handy-cricket)")
	wickets := fs.Int("wickets", 0, "wickets per innings (handy-cricket)")
	character := fs.String("character", "", "fighter id (virtual-fight)")
	return func(ctx context.Context, a *app, args []string) error {
		if len(args) != 1 {
			return usagef("expected a game: %s", strings.Join(play.Games(), ", "))
		}
		opts := map[string]any{}
		for k, v := range map[string]string{"opponent": *opponent, "mark": *mark, "color": *color, "character": *character} {
			if v != "" {
				opts[k] = v
			}
		}
		for k, v := range map[string]int{"best_of": *bestOf, "overs": *overs, "wickets": *wickets} {
			if v != 0 {
				opts[k] = v
			}
		}
		s, err := play.Play(ctx, a.c, play.Term{In: a.in, Out: a.out}, args[0], opts, *resume)
		if a.out.JSON && s != nil {
			a.out.WriteJSON(s)
		}
		return err
	}
}

func cmdGames(ctx context.Context, a *app, _ []string) error {
	l, err := a.c.Games(ctx)
	if err != nil {
		return err
	}
	return a.out.Print(l, func() {
		rows := [][]string{}
		for _, g := range l.Data {
			rows = append(rows, []string{g.ID, g.Description})
		}
		a.out.Table([]string{"GAME", "DESCRIPTION"}, rows)
	})
}

func cmdQuiz(ctx context.Context, a *app, args []string) error {
	if len(args) == 0 {
		l, err := a.c.QuizTopics(ctx)
		if err != nil {
			return err
		}
		return a.out.Print(l, func() {
			rows := [][]string{}
			for _, t := range l.Data {
				rows = append(rows, []string{t.ID, strconv.Itoa(t.QuestionCount), t.Description})
			}
			a.out.Table([]string{"TOPIC", "QUESTIONS", "DESCRIPTION"}, rows)
		})
	}
	score, err := play.Quiz(ctx, a.c, play.Term{In: a.in, Out: a.out}, args[0])
	if a.out.JSON && score != nil {
		a.out.WriteJSON(score)
	}
	return err
}

func cmdCompletion(_ context.Context, a *app, args []string) error {
	if err := want(args, 1, "a shell: bash, zsh or fish"); err != nil {
		return err
	}
	s, err := completionScript(args[0])
	if err != nil {
		return err
	}
	a.out.Printf("%s", s)
	return nil
}
