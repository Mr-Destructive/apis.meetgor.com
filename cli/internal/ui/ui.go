// Package ui renders command output: aligned tables on a terminal,
// tab-separated rows when piped, and JSON on request.
package ui

import (
	"encoding/json"
	"fmt"
	"io"
	"os"
	"strconv"
	"strings"
	"text/tabwriter"
	"time"
	"unicode/utf8"
)

// Output carries the rendering choices for one run.
type Output struct {
	W     io.Writer
	JSON  bool
	TTY   bool
	Color bool
}

// IsTerminal reports whether f is a character device.
func IsTerminal(f *os.File) bool {
	st, err := f.Stat()
	return err == nil && st.Mode()&os.ModeCharDevice != 0
}

// ColorEnabled applies NO_COLOR (any value disables) and a mode of auto,
// always or never.
func ColorEnabled(mode string, tty bool) bool {
	switch mode {
	case "always":
		return true
	case "never":
		return false
	}
	if _, ok := os.LookupEnv("NO_COLOR"); ok {
		return false
	}
	return tty && os.Getenv("TERM") != "dumb"
}

const (
	bold  = "\x1b[1m"
	dim   = "\x1b[2m"
	green = "\x1b[32m"
	red   = "\x1b[31m"
	cyan  = "\x1b[36m"
	reset = "\x1b[0m"
)

func (o *Output) paint(code, s string) string {
	if !o.Color || s == "" {
		return s
	}
	return code + s + reset
}

func (o *Output) Bold(s string) string  { return o.paint(bold, s) }
func (o *Output) Dim(s string) string   { return o.paint(dim, s) }
func (o *Output) Green(s string) string { return o.paint(green, s) }
func (o *Output) Red(s string) string   { return o.paint(red, s) }
func (o *Output) Cyan(s string) string  { return o.paint(cyan, s) }

// Print writes JSON when --json is set and calls human otherwise.
func (o *Output) Print(v any, human func()) error {
	if o.JSON {
		return o.WriteJSON(v)
	}
	human()
	return nil
}

func (o *Output) WriteJSON(v any) error {
	enc := json.NewEncoder(o.W)
	enc.SetIndent("", "  ")
	enc.SetEscapeHTML(false)
	return enc.Encode(v)
}

func (o *Output) Printf(format string, a ...any) {
	fmt.Fprintf(o.W, format, a...)
}

// Table writes rows. On a terminal it aligns columns under a bold header
// and truncates long cells; otherwise it writes tab-separated rows without
// a header so the output pipes cleanly into cut, awk or sort.
func (o *Output) Table(header []string, rows [][]string) {
	if !o.TTY {
		for _, r := range rows {
			cells := make([]string, len(r))
			for i, c := range r {
				cells[i] = strings.Join(strings.Fields(c), " ") // keep one row per line
			}
			fmt.Fprintln(o.W, strings.Join(cells, "\t"))
		}
		return
	}
	// Align first, then paint the header: escape codes would skew tabwriter's widths.
	var buf strings.Builder
	tw := tabwriter.NewWriter(&buf, 0, 0, 2, ' ', 0)
	fmt.Fprintln(tw, strings.Join(header, "\t"))
	for _, r := range rows {
		cells := make([]string, len(r))
		for i, c := range r {
			cells[i] = Truncate(c, 60)
		}
		fmt.Fprintln(tw, strings.Join(cells, "\t"))
	}
	tw.Flush()
	head, body, _ := strings.Cut(buf.String(), "\n")
	fmt.Fprintf(o.W, "%s\n%s", o.Bold(strings.TrimRight(head, " ")), body)
}

// Truncate shortens s to n runes with an ellipsis.
func Truncate(s string, n int) string {
	s = strings.Join(strings.Fields(s), " ")
	if utf8.RuneCountInString(s) <= n {
		return s
	}
	r := []rune(s)
	return string(r[:n-1]) + "…"
}

// Date formats t as 2006-01-02, or "-" for nil.
func Date(t *time.Time) string {
	if t == nil {
		return "-"
	}
	return t.UTC().Format("2006-01-02")
}

// Money formats a USD amount with enough precision for tiny costs.
func Money(v float64) string {
	switch {
	case v == 0:
		return "$0"
	case v < 0.01:
		return "$" + strconv.FormatFloat(v, 'f', 6, 64)
	default:
		return "$" + strconv.FormatFloat(v, 'f', 2, 64)
	}
}

// PerMillion formats a nullable price.
func PerMillion(v *float64) string {
	if v == nil {
		return "-"
	}
	// Round away float noise (0.09999999999999999) but keep sub-cent prices.
	r, _ := strconv.ParseFloat(strconv.FormatFloat(*v, 'g', 10, 64), 64)
	return "$" + strconv.FormatFloat(r, 'f', -1, 64)
}

// Count formats large integers as 1.2M, 128k.
func Count(n int64) string {
	switch {
	case n >= 1_000_000 && n%1_000_000 == 0:
		return fmt.Sprintf("%dM", n/1_000_000)
	case n >= 1_000_000:
		return strconv.FormatFloat(float64(n)/1e6, 'f', 1, 64) + "M"
	case n >= 1_000 && n%1_000 == 0:
		return fmt.Sprintf("%dk", n/1_000)
	case n >= 1_000:
		return strconv.FormatFloat(float64(n)/1e3, 'f', 1, 64) + "k"
	}
	return strconv.FormatInt(n, 10)
}

// ParseCount reads token counts like 1M, 100k, 2.5m or 1500.
func ParseCount(s string) (int64, error) {
	s = strings.TrimSpace(strings.ReplaceAll(s, "_", ""))
	mult := 1.0
	if s != "" {
		switch s[len(s)-1] {
		case 'k', 'K':
			mult, s = 1e3, s[:len(s)-1]
		case 'm', 'M':
			mult, s = 1e6, s[:len(s)-1]
		case 'b', 'B':
			mult, s = 1e9, s[:len(s)-1]
		}
	}
	f, err := strconv.ParseFloat(s, 64)
	if err != nil || f < 0 {
		return 0, fmt.Errorf("%q is not a token count like 1M, 100k or 1500", s)
	}
	return int64(f*mult + 0.5), nil
}

// ParseKM reads distances like 50km, 50 or 2.5km.
func ParseKM(s string) (float64, error) {
	t := strings.TrimSuffix(strings.ToLower(strings.TrimSpace(s)), "km")
	f, err := strconv.ParseFloat(strings.TrimSpace(t), 64)
	if err != nil || f <= 0 {
		return 0, fmt.Errorf("%q is not a distance like 50km", s)
	}
	return f, nil
}

// Opt formats a nullable value with a fallback.
func Opt[T any](p *T, format func(T) string) string {
	if p == nil {
		return "-"
	}
	return format(*p)
}
