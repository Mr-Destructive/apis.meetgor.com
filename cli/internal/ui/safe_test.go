package ui

import (
	"bytes"
	"testing"
)

func TestCleanStripsTerminalControls(t *testing.T) {
	for in, want := range map[string]string{
		"title\x1b]52;c;cm0gLXJmIH4=\x07":         "title]52;c;cm0gLXJmIH4=",         // OSC 52 clipboard write
		"\x1b]0;pwned\x1b\\ok":                    "]0;pwned\\ok",                    // window title
		"\x1b]8;;https://evil.example\x1b\\click": "]8;;https://evil.example\\click", // hyperlink
		"safe\x1b[2J\x1b[Hgone":                   "safe[2J[Hgone",                   // clear screen, cursor home
		"real\rfake":                              "realfake",
		"bell\x07 back\x08 del\x7f":               "bell back del",
		"c1 csi \u009b31m osc \u009d0;x":          "c1 csi 31m osc 0;x",
		"raw \x9b byte":                           "raw � byte",
		"keep\ttabs\nand lines, ünïcode ✈":        "keep\ttabs\nand lines, ünïcode ✈",
		bold + "header" + reset:                   bold + "header" + reset,
	} {
		if got := Clean(in); got != want {
			t.Errorf("Clean(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestTableOutputIsCleaned(t *testing.T) {
	var buf bytes.Buffer
	o := &Output{W: NewSafeWriter(&buf), TTY: true, Color: true}
	o.Table([]string{"TITLE"}, [][]string{{"Post\x1b]52;c;ZXZpbA==\x07"}})
	if bytes.Contains(buf.Bytes(), []byte("\x1b]")) || bytes.ContainsRune(buf.Bytes(), 0x07) {
		t.Fatalf("control sequence reached the terminal: %q", buf.String())
	}
	if !bytes.Contains(buf.Bytes(), []byte(bold+"TITLE"+reset)) {
		t.Fatalf("own colors were stripped: %q", buf.String())
	}
}
