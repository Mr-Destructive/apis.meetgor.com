package ui

import (
	"bytes"
	"strings"
	"testing"
	"time"
)

func TestParseCount(t *testing.T) {
	for in, want := range map[string]int64{"1M": 1_000_000, "100k": 100_000, "2.5m": 2_500_000, "1500": 1500, "1_000": 1000, "1B": 1_000_000_000} {
		got, err := ParseCount(in)
		if err != nil || got != want {
			t.Errorf("ParseCount(%q) = %d, %v; want %d", in, got, err, want)
		}
	}
	for _, bad := range []string{"", "lots", "-5", "1MM"} {
		if _, err := ParseCount(bad); err == nil {
			t.Errorf("ParseCount(%q) accepted", bad)
		}
	}
}

func TestCount(t *testing.T) {
	for in, want := range map[int64]string{1_000_000: "1M", 128_000: "128k", 262_144: "262.1k", 1_500_000: "1.5M", 999: "999"} {
		if got := Count(in); got != want {
			t.Errorf("Count(%d) = %q, want %q", in, got, want)
		}
	}
}

func TestMoney(t *testing.T) {
	for in, want := range map[float64]string{0: "$0", 3.5: "$3.50", 0.0035: "$0.003500", 12.345: "$12.35"} {
		if got := Money(in); got != want {
			t.Errorf("Money(%v) = %q, want %q", in, got, want)
		}
	}
}

func TestParseKM(t *testing.T) {
	if v, err := ParseKM("50km"); err != nil || v != 50 {
		t.Errorf("50km = %v, %v", v, err)
	}
	if v, err := ParseKM("2.5"); err != nil || v != 2.5 {
		t.Errorf("2.5 = %v, %v", v, err)
	}
	if _, err := ParseKM("far"); err == nil {
		t.Error("accepted far")
	}
}

func TestTablePipedIsTabSeparatedWithoutHeader(t *testing.T) {
	var b bytes.Buffer
	o := &Output{W: &b}
	o.Table([]string{"A", "B"}, [][]string{{"x", "y z"}, {"1", "two\nlines\there"}})
	if b.String() != "x\ty z\n1\ttwo lines here\n" {
		t.Errorf("got %q", b.String())
	}
}

func TestTableTTYAlignsAndTruncates(t *testing.T) {
	var b bytes.Buffer
	o := &Output{W: &b, TTY: true}
	o.Table([]string{"SLUG", "TITLE"}, [][]string{{"a", strings.Repeat("x", 80)}, {"longer-slug", "t"}})
	lines := strings.Split(strings.TrimRight(b.String(), "\n"), "\n")
	if len(lines) != 3 || !strings.HasPrefix(lines[0], "SLUG         TITLE") {
		t.Fatalf("got %q", b.String())
	}
	if !strings.HasSuffix(lines[1], "…") || len([]rune(strings.TrimSpace(lines[1][13:]))) != 60 {
		t.Errorf("not truncated to 60: %q", lines[1])
	}
}

func TestColorOnlyWhenEnabled(t *testing.T) {
	o := &Output{}
	if o.Bold("x") != "x" {
		t.Error("painted without color")
	}
	o.Color = true
	if o.Bold("x") != "\x1b[1mx\x1b[0m" {
		t.Error("not painted")
	}
}

func TestColorEnabledHonoursNoColor(t *testing.T) {
	t.Setenv("TERM", "xterm")
	t.Setenv("NO_COLOR", "")
	if ColorEnabled("auto", true) {
		t.Error("NO_COLOR set but color enabled")
	}
	if !ColorEnabled("always", false) || ColorEnabled("never", true) {
		t.Error("explicit modes ignored")
	}
}

func TestDate(t *testing.T) {
	ts := time.Date(2026, 6, 22, 23, 0, 0, 0, time.FixedZone("x", -3600))
	if Date(&ts) != "2026-06-23" || Date(nil) != "-" {
		t.Error(Date(&ts))
	}
}

func TestJSONOutput(t *testing.T) {
	var b bytes.Buffer
	o := &Output{W: &b, JSON: true}
	called := false
	o.Print(map[string]string{"url": "https://x?a=1&b=2"}, func() { called = true })
	if called || !strings.Contains(b.String(), `"https://x?a=1&b=2"`) {
		t.Errorf("got %q called=%v", b.String(), called)
	}
}

func TestPerMillionRoundsFloatNoise(t *testing.T) {
	for in, want := range map[float64]string{0.09999999999999999: "$0.1", 2.5: "$2.5", 0.000035: "$0.000035", 10: "$10"} {
		v := in
		if got := PerMillion(&v); got != want {
			t.Errorf("PerMillion(%v) = %q, want %q", in, got, want)
		}
	}
}
