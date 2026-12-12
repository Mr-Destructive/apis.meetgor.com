package client

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func server(t *testing.T, h http.HandlerFunc) *Client {
	t.Helper()
	ts := httptest.NewServer(h)
	t.Cleanup(ts.Close)
	return New(ts.URL)
}

func TestQuerySendsMethodBodyAndContentType(t *testing.T) {
	c := server(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "QUERY" {
			t.Errorf("method = %s, want QUERY", r.Method)
		}
		if ct := r.Header.Get("Content-Type"); ct != "application/json" {
			t.Errorf("content-type = %q", ct)
		}
		var body map[string]any
		json.NewDecoder(r.Body).Decode(&body)
		if body["models"].([]any)[1] != "b" || body["input_tokens"].(float64) != 1000 {
			t.Errorf("body = %v", body)
		}
		w.Header().Set("Content-Location", "/v1/tokenomics/compare?models=a%2Cb")
		io.WriteString(w, `{"usage":{"input_tokens":1000,"output_tokens":10,"batch":false},"currency":"USD","estimates":[{"model_id":"b","total_cost":0.5}],"cheapest_model_id":"b","most_expensive_model_id":"a","not_found":[],"unpriced":[]}`)
	})
	cmp, err := c.Compare(context.Background(), []string{"a", "b"}, Usage{InputTokens: 1000, OutputTokens: 10})
	if err != nil {
		t.Fatal(err)
	}
	if cmp.CheapestModelID != "b" || cmp.Estimates[0].TotalCost != 0.5 {
		t.Errorf("decoded %+v", cmp)
	}
}

func TestQueryReturnsContentLocation(t *testing.T) {
	c := server(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Location", "/v1/flights/positions?near=BOM")
		io.WriteString(w, `{"data":[],"page":{"limit":50,"total":0,"next_cursor":null},"snapshot":{}}`)
	})
	_, loc, err := c.Positions(context.Background(), PositionQuery{Near: "BOM"})
	if err != nil || loc != "/v1/flights/positions?near=BOM" {
		t.Fatalf("loc = %q, err = %v", loc, err)
	}
}

func TestProblemDecoding(t *testing.T) {
	c := server(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/problem+json")
		w.WriteHeader(422)
		io.WriteString(w, `{"type":"https://apis.meetgor.com/problems/invalid-parameters","title":"Invalid Parameters","status":422,"detail":"limit: must be <= 100","request_id":"r1","errors":[{"name":"limit","reason":"must be <= 100"}]}`)
	})
	_, err := c.Blogs(context.Background(), PostFilter{Limit: 500})
	var p *Problem
	if !asProblem(err, &p) {
		t.Fatalf("err = %v, want *Problem", err)
	}
	if p.Status != 422 || p.Slug() != "invalid-parameters" || p.Errors[0].Name != "limit" || p.RequestID != "r1" {
		t.Errorf("problem = %+v", p)
	}
	if !IsProblem(err, "invalid-parameters") {
		t.Error("IsProblem")
	}
}

func TestNonJSONErrorBody(t *testing.T) {
	c := server(t, func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "upstream exploded", http.StatusBadGateway)
	})
	err := c.Get(context.Background(), "/v1", nil, nil)
	var p *Problem
	if !asProblem(err, &p) || p.Status != 502 || !strings.Contains(p.Detail, "exploded") {
		t.Fatalf("err = %#v", err)
	}
}

func TestGetEncodesFilters(t *testing.T) {
	c := server(t, func(w http.ResponseWriter, r *http.Request) {
		got := r.URL.Query()
		if got.Get("tag") != "go,sqlite" || got.Get("limit") != "5" || got.Has("cursor") {
			t.Errorf("query = %v", got)
		}
		io.WriteString(w, `{"data":[{"slug":"a","published_at":"2026-06-22T00:00:00.000Z"}],"page":{"limit":5,"total":1,"next_cursor":null}}`)
	})
	l, err := c.Blogs(context.Background(), PostFilter{Tags: []string{"go", "sqlite"}, Limit: 5})
	if err != nil {
		t.Fatal(err)
	}
	if l.Data[0].PublishedAt.Year() != 2026 || l.Page.NextCursor != nil {
		t.Errorf("list = %+v", l)
	}
}

func TestMoveSendsIfMatchAndKeepsETag(t *testing.T) {
	c := server(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/games/chess/sessions/s1/moves" || r.Method != http.MethodPost {
			t.Errorf("%s %s", r.Method, r.URL.Path)
		}
		if r.Header.Get("If-Match") != `"s1-v1"` {
			t.Errorf("if-match = %q", r.Header.Get("If-Match"))
		}
		w.Header().Set("ETag", `"s1-v2"`)
		io.WriteString(w, `{"id":"s1","game":"chess","status":"in_progress","version":2,"state":{"fen":"x"},"result":null,"last_events":["you play white e2e4"]}`)
	})
	s, err := c.Move(context.Background(), "chess", "s1", map[string]any{"move": "e2e4"}, `"s1-v1"`)
	if err != nil {
		t.Fatal(err)
	}
	if s.ETag != `"s1-v2"` || s.Version != 2 || s.Finished() || string(s.State) != `{"fen":"x"}` {
		t.Errorf("session = %+v", s)
	}
}

func TestInspectUploadsMultipart(t *testing.T) {
	c := server(t, func(w http.ResponseWriter, r *http.Request) {
		f, h, err := r.FormFile("file")
		if err != nil {
			t.Fatal(err)
		}
		b, _ := io.ReadAll(f)
		if h.Filename != "notes.md" || string(b) != "# hi" || h.Header.Get("Content-Type") != "text/markdown; charset=utf-8" {
			t.Errorf("file %s (%s) = %q", h.Filename, h.Header.Get("Content-Type"), b)
		}
		io.WriteString(w, `{"file":{"name":"notes.md","mime_type":"text/markdown","size":4,"extension":"md"},"kind":"markdown","metadata":{"line_count":1},"supported_actions":["inspect"]}`)
	})
	in, err := c.Inspect(context.Background(), "notes.md", strings.NewReader("# hi"))
	if err != nil {
		t.Fatal(err)
	}
	if in.Kind != "markdown" || in.Metadata["line_count"].(float64) != 1 {
		t.Errorf("inspection = %+v", in)
	}
}

func TestScoreQuizUsesStringKeys(t *testing.T) {
	c := server(t, func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		if r.Method != "QUERY" || string(b) != `{"answers":{"1":0,"2":3}}` {
			t.Errorf("%s %s", r.Method, b)
		}
		io.WriteString(w, `{"topic":"science","score":1,"total":2,"percentage":50,"results":[]}`)
	})
	s, err := c.ScoreQuiz(context.Background(), "science", map[int]int{1: 0, 2: 3})
	if err != nil || s.Percentage != 50 {
		t.Fatalf("%+v %v", s, err)
	}
}

func asProblem(err error, p **Problem) bool {
	pp, ok := err.(*Problem)
	*p = pp
	return ok
}
