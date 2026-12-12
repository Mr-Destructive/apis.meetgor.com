package main

import (
	"bufio"
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// fakeAPI serves canned responses keyed by "METHOD path".
func fakeAPI(t *testing.T, routes map[string]func(w http.ResponseWriter, r *http.Request)) {
	t.Helper()
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h, ok := routes[r.Method+" "+r.URL.Path]
		if !ok {
			w.Header().Set("Content-Type", "application/problem+json")
			w.WriteHeader(404)
			io.WriteString(w, `{"type":"https://apis.meetgor.com/problems/not-found","title":"Not Found","status":404,"detail":"nothing at `+r.URL.Path+`"}`)
			return
		}
		h(w, r)
	}))
	t.Cleanup(ts.Close)
	t.Setenv("MG_API_URL", ts.URL)
	t.Setenv("XDG_CONFIG_HOME", t.TempDir())
}

func body(s string) func(http.ResponseWriter, *http.Request) {
	return func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, s) }
}

func mg(t *testing.T, stdin string, args ...string) (int, string, string) {
	t.Helper()
	var out, errb bytes.Buffer
	code := run(args, strings.NewReader(stdin), &out, &errb)
	return code, out.String(), errb.String()
}

func TestBlogsListPipedOutput(t *testing.T) {
	fakeAPI(t, map[string]func(http.ResponseWriter, *http.Request){
		"GET /v1/my/blogs": func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Query().Get("tag") != "go" {
				t.Errorf("query = %v", r.URL.Query())
			}
			io.WriteString(w, `{"data":[{"slug":"a","title":"A post","published_at":"2026-06-22T00:00:00.000Z"}],"page":{"limit":20,"total":1,"next_cursor":null}}`)
		},
	})
	code, out, _ := mg(t, "", "blogs", "ls", "--tag", "go")
	if code != 0 || out != "2026-06-22\ta\tA post\n" {
		t.Fatalf("code %d, out %q", code, out)
	}
}

func TestSearchReadsStdinAndUsesQuery(t *testing.T) {
	fakeAPI(t, map[string]func(http.ResponseWriter, *http.Request){
		"QUERY /v1/my/blogs": func(w http.ResponseWriter, r *http.Request) {
			var b map[string]any
			json.NewDecoder(r.Body).Decode(&b)
			if b["q"] != "sqlite go" || b["match"] != "any" {
				t.Errorf("body = %v", b)
			}
			io.WriteString(w, `{"data":[],"page":{"limit":20,"total":0,"next_cursor":null}}`)
		},
	})
	if code, _, errs := mg(t, "sqlite go\n", "blogs", "search", "-", "--any"); code != 0 {
		t.Fatalf("code %d: %s", code, errs)
	}
}

func TestJSONFlagAnywhere(t *testing.T) {
	fakeAPI(t, map[string]func(http.ResponseWriter, *http.Request){
		"GET /v1/my/newsletter/stats": body(`{"total":123,"earliest_at":"2024-07-27T00:00:00.000Z","latest_at":"2026-12-04T00:00:00.000Z"}`),
	})
	for _, args := range [][]string{{"--json", "newsletter", "stats"}, {"newsletter", "stats", "--json"}} {
		code, out, _ := mg(t, "", args...)
		var v map[string]any
		if code != 0 || json.Unmarshal([]byte(out), &v) != nil || v["total"].(float64) != 123 {
			t.Errorf("%v: code %d out %q", args, code, out)
		}
	}
}

func TestCompareModelsFromStdin(t *testing.T) {
	fakeAPI(t, map[string]func(http.ResponseWriter, *http.Request){
		"QUERY /v1/tokenomics/compare": func(w http.ResponseWriter, r *http.Request) {
			var b map[string]any
			json.NewDecoder(r.Body).Decode(&b)
			if len(b["models"].([]any)) != 3 || b["input_tokens"].(float64) != 2e6 || b["output_tokens"].(float64) != 5e4 {
				t.Errorf("body = %v", b)
			}
			io.WriteString(w, `{"usage":{"input_tokens":2000000,"output_tokens":50000,"batch":false},"currency":"USD","estimates":[{"model_id":"b","provider_id":"p","total_cost":1.5,"breakdown":[{"component":"input","tokens":2000000,"price_per_1m":0.5,"cost":1}]}],"cheapest_model_id":"b","most_expensive_model_id":"b","not_found":["c"],"unpriced":[]}`)
		},
	})
	code, out, errs := mg(t, "a\nb, c\n", "tokenomics", "compare", "-", "--in", "2M", "--out", "50k")
	if code != 0 || !strings.HasPrefix(out, "b\tp\t$1.50\tinput $1.00") || !strings.Contains(errs, `no model "c"`) {
		t.Fatalf("code %d out %q err %q", code, out, errs)
	}
}

func TestExitCodes(t *testing.T) {
	fakeAPI(t, map[string]func(http.ResponseWriter, *http.Request){
		"GET /v1/my/books": func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/problem+json")
			w.WriteHeader(503)
			io.WriteString(w, `{"type":"https://apis.meetgor.com/problems/source-unavailable","title":"Source Unavailable","status":503,"detail":"gone"}`)
		},
		"QUERY /v1/tokenomics/cheapest": func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/problem+json")
			w.WriteHeader(422)
			io.WriteString(w, `{"type":"https://apis.meetgor.com/problems/invalid-parameters","title":"Invalid Parameters","status":422,"detail":"x","errors":[{"name":"modality","reason":"must be one of: text"}]}`)
		},
	})
	cases := []struct {
		args []string
		code int
		err  string
	}{
		{[]string{"blogs", "get", "nope"}, exitNotFound, "Not Found"},
		{[]string{"blogs", "get"}, exitUsage, "expected a post slug"},
		{[]string{"tokenomics", "cheapest", "--in", "lots"}, exitUsage, "not a token count"},
		{[]string{"tokenomics", "cheapest", "--modality", "smell"}, exitError, "modality: must be one of"},
		{[]string{"nope"}, exitUsage, "unknown command"},
		{[]string{"blogs", "ls", "--bogus"}, exitUsage, "flag provided but not defined"},
	}
	for _, c := range cases {
		code, _, errs := mg(t, "", c.args...)
		if code != c.code || !strings.Contains(errs, c.err) {
			t.Errorf("%v: code %d (want %d), stderr %q", c.args, code, c.code, errs)
		}
	}
	// A dead data source and a dead network both map to "unavailable".
	if code, _, _ := mg(t, "", "--api-url", "http://127.0.0.1:1", "index"); code != exitUnavailable {
		t.Errorf("network error code %d", code)
	}
}

func TestBooksUnavailable(t *testing.T) {
	// books has no command: the API answers 503 and mg should not invent one.
	if c := commands().find("books"); c != nil {
		t.Error("books command exists for a dead source")
	}
}

func TestPlayTicTacToeFromPipedMoves(t *testing.T) {
	moves := 0
	session := func(board string, status string, result string, events string) string {
		return `{"id":"s1","game":"tic-tac-toe","status":"` + status + `","version":1,"state":{"board":` + board + `,"turn":"X","player_mark":"X","opponent":"computer"},"result":` + result + `,"summary":"","last_events":` + events + `}`
	}
	fakeAPI(t, map[string]func(http.ResponseWriter, *http.Request){
		"POST /v1/games/tic-tac-toe/sessions": func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("ETag", `"s1-v1"`)
			w.WriteHeader(201)
			io.WriteString(w, session(`[[null,null,null],[null,null,null],[null,null,null]]`, "in_progress", "null", "[]"))
		},
		"POST /v1/games/tic-tac-toe/sessions/s1/moves": func(w http.ResponseWriter, r *http.Request) {
			moves++
			var b map[string]int
			json.NewDecoder(r.Body).Decode(&b)
			if b["row"] != 1 || b["col"] != 1 || r.Header.Get("If-Match") != `"s1-v1"` {
				t.Errorf("move %v if-match %q", b, r.Header.Get("If-Match"))
			}
			io.WriteString(w, session(`[["O",null,null],[null,"X",null],[null,null,null]]`, "finished", `{"winner":"draw","summary":"Draw"}`, `["you play X","computer plays O"]`))
		},
	})
	code, out, errs := mg(t, "0\n5\n", "play", "tic-tac-toe")
	if code != 0 || moves != 1 {
		t.Fatalf("code %d moves %d err %s", code, moves, errs)
	}
	for _, want := range []string{"session s1", "type a cell number from 1 to 9", "· computer plays O", "O | 2 | 3", "Draw"} {
		if !strings.Contains(out, want) {
			t.Errorf("output lacks %q:\n%s", want, out)
		}
	}
}

func TestQuitPrintsResumeHint(t *testing.T) {
	fakeAPI(t, map[string]func(http.ResponseWriter, *http.Request){
		"GET /v1/games/chess/sessions/s9": body(`{"id":"s9","game":"chess","status":"in_progress","version":3,"state":{"board":[],"turn":"white"},"result":null,"last_events":[]}`),
	})
	code, out, _ := mg(t, "q\n", "play", "chess", "--resume", "s9")
	if code != 0 || !strings.Contains(out, "mg play chess --resume s9") {
		t.Fatalf("code %d out %q", code, out)
	}
}

func TestConfigFile(t *testing.T) {
	cfg, err := parseConfig(bufio.NewScanner(strings.NewReader("# local\napi_url = http://localhost:8787\ncolor = never\ntimeout = 5s\n")), "config")
	if err != nil || cfg.APIURL != "http://localhost:8787" || cfg.Color != "never" || cfg.Timeout.Seconds() != 5 {
		t.Fatalf("%+v %v", cfg, err)
	}
	if _, err := parseConfig(bufio.NewScanner(strings.NewReader("colour = red\n")), "config"); err == nil {
		t.Error("unknown key accepted")
	}
}

func TestConfigFromXDGAndEnvOverride(t *testing.T) {
	hits := map[string]int{}
	mk := func(name string) *httptest.Server {
		s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			hits[name]++
			io.WriteString(w, `{"name":"x","handle":"y","website":"z","links":{}}`)
		}))
		t.Cleanup(s.Close)
		return s
	}
	fromFile, fromEnv := mk("file"), mk("env")
	dir := t.TempDir()
	os.MkdirAll(filepath.Join(dir, "mg"), 0o755)
	os.WriteFile(filepath.Join(dir, "mg", "config"), []byte("api_url = "+fromFile.URL+"\n"), 0o644)
	t.Setenv("XDG_CONFIG_HOME", dir)
	t.Setenv("MG_API_URL", "")
	mg(t, "", "profile")
	t.Setenv("MG_API_URL", fromEnv.URL)
	mg(t, "", "profile")
	if hits["file"] != 1 || hits["env"] != 1 {
		t.Errorf("hits = %v", hits)
	}
}

func TestCompletion(t *testing.T) {
	var b bytes.Buffer
	complete(&b, commands(), []string{"tokenomics"})
	if got := b.String(); !strings.Contains(got, "cheapest\n") || !strings.Contains(got, "compare\n") {
		t.Errorf("got %q", got)
	}
	b.Reset()
	complete(&b, commands(), []string{"play"})
	if !strings.Contains(b.String(), "tic-tac-toe\n") || !strings.Contains(b.String(), "--resume") {
		t.Errorf("got %q", b.String())
	}
	for _, sh := range []string{"bash", "zsh", "fish"} {
		if code, out, _ := mg(t, "", "completion", sh); code != 0 || !strings.Contains(out, "__complete") {
			t.Errorf("%s: %d %q", sh, code, out)
		}
	}
}

func TestHelpExitsZero(t *testing.T) {
	for _, args := range [][]string{{}, {"help"}, {"--help"}, {"tokenomics", "cheapest", "-h"}, {"help", "flights", "query"}} {
		if code, _, errs := mg(t, "", args...); code != 0 {
			t.Errorf("%v: code %d %s", args, code, errs)
		}
	}
}

func TestServerTextCannotDriveTheTerminal(t *testing.T) {
	fakeAPI(t, map[string]func(http.ResponseWriter, *http.Request){
		"GET /v1/my/blogs": body(`{"data":[{"slug":"a","title":"A post\u001b]52;c;cm0gLXJmIH4=\u0007\u001b]0;pwned\u0007","published_at":"2026-06-22T00:00:00.000Z"}],"page":{"limit":20,"total":1,"next_cursor":null}}`),
		"GET /v1/my/profile": func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/problem+json")
			w.WriteHeader(500)
			io.WriteString(w, `{"type":"x","title":"Oops","status":500,"detail":"bad \u001b[2J\u001b]8;;https://evil.example\u0007link"}`)
		},
	})
	_, out, _ := mg(t, "", "blogs", "ls")
	_, _, errOut := mg(t, "", "profile")
	for name, s := range map[string]string{"stdout": out, "stderr": errOut} {
		if strings.ContainsAny(s, "\x1b\x07") {
			t.Errorf("%s carries control characters: %q", name, s)
		}
	}
	if !strings.Contains(out, "A post]52;c;") || !strings.Contains(errOut, "bad [2J]8;;https://evil.example") {
		t.Errorf("text around the sequences should still print: %q %q", out, errOut)
	}
}
