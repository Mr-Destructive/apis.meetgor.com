package ui

import (
	"io"
	"unicode/utf8"
)

// SafeWriter strips terminal control sequences from text that came from the
// API or its upstream feeds (titles, callsigns, problem details), so a
// crafted string cannot set the clipboard (OSC 52), retitle the window,
// plant hyperlinks, move the cursor or overwrite earlier lines.
//
// It drops every C0 control except tab and newline, DEL, and every C1
// control (U+0080 to U+009F), and it drops ESC unless it starts one of the
// few SGR color codes this package emits. Invalid UTF-8 becomes U+FFFD, so
// raw 8-bit C1 bytes cannot slip through either. With ESC removed, the rest
// of a hostile sequence prints as visible text.
type SafeWriter struct {
	w io.Writer
}

// NewSafeWriter wraps w.
func NewSafeWriter(w io.Writer) *SafeWriter {
	if s, ok := w.(*SafeWriter); ok {
		return s
	}
	return &SafeWriter{w: w}
}

var allowedSGR = []string{bold, dim, green, red, cyan, reset}

// Clean returns s with control sequences removed, as SafeWriter writes it.
func Clean(s string) string {
	out := make([]byte, 0, len(s))
	for i := 0; i < len(s); {
		c := s[i]
		if c == 0x1b {
			kept := false
			for _, code := range allowedSGR {
				if len(s)-i >= len(code) && s[i:i+len(code)] == code {
					out = append(out, code...)
					i += len(code)
					kept = true
					break
				}
			}
			if !kept {
				i++
			}
			continue
		}
		if c < utf8.RuneSelf {
			if c >= 0x20 && c != 0x7f || c == '\n' || c == '\t' {
				out = append(out, c)
			}
			i++
			continue
		}
		r, size := utf8.DecodeRuneInString(s[i:])
		switch {
		case r == utf8.RuneError && size == 1:
			out = utf8.AppendRune(out, utf8.RuneError)
		case r >= 0x80 && r <= 0x9f:
			// C1 control: drop
		default:
			out = append(out, s[i:i+size]...)
		}
		i += size
	}
	return string(out)
}

// Write writes the cleaned text and reports all of p as written.
func (s *SafeWriter) Write(p []byte) (int, error) {
	if _, err := io.WriteString(s.w, Clean(string(p))); err != nil {
		return 0, err
	}
	return len(p), nil
}
