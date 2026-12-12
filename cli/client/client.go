// Package client is a typed Go client for the apis.meetgor.com v1 API.
//
// Every method maps to one documented operation. Errors from the API come
// back as *Problem (RFC 9457); transport failures are returned as-is.
package client

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// DefaultBaseURL is the production API.
const DefaultBaseURL = "https://apis.meetgor.com"

// MethodQuery is the HTTP QUERY method (RFC 10008). net/http sends any
// method token, so it needs no special transport support.
const MethodQuery = "QUERY"

// Client talks to the API. The zero value is not usable; call New.
type Client struct {
	BaseURL   string
	HTTP      *http.Client
	UserAgent string
}

// New returns a client for baseURL (DefaultBaseURL when empty).
func New(baseURL string) *Client {
	if baseURL == "" {
		baseURL = DefaultBaseURL
	}
	return &Client{
		BaseURL:   strings.TrimRight(baseURL, "/"),
		HTTP:      &http.Client{Timeout: 30 * time.Second},
		UserAgent: "mg (+https://github.com/Mr-Destructive/apis.meetgor.com)",
	}
}

// Problem is an RFC 9457 problem details response.
type Problem struct {
	Type      string       `json:"type"`
	Title     string       `json:"title"`
	Status    int          `json:"status"`
	Detail    string       `json:"detail"`
	Instance  string       `json:"instance,omitempty"`
	RequestID string       `json:"request_id,omitempty"`
	Errors    []FieldError `json:"errors,omitempty"`
}

// FieldError names one invalid parameter.
type FieldError struct {
	Name   string `json:"name"`
	Reason string `json:"reason"`
}

func (p *Problem) Error() string {
	if p.Detail != "" {
		return fmt.Sprintf("%s: %s", p.Title, p.Detail)
	}
	return p.Title
}

// Slug is the last segment of the problem type URI, like "not-found".
func (p *Problem) Slug() string {
	return p.Type[strings.LastIndex(p.Type, "/")+1:]
}

// IsProblem reports whether err is a *Problem with the given slug.
func IsProblem(err error, slug string) bool {
	var p *Problem
	return errors.As(err, &p) && p.Slug() == slug
}

// Page is the pagination block of every collection response.
type Page struct {
	Limit      int     `json:"limit"`
	Total      int     `json:"total"`
	NextCursor *string `json:"next_cursor"`
}

// List is a page of a collection.
type List[T any] struct {
	Data []T  `json:"data"`
	Page Page `json:"page"`
}

// Response holds response metadata that some callers need.
type Response struct {
	Status          int
	ETag            string
	Location        string
	ContentLocation string
}

// request describes one API call.
type request struct {
	method  string
	path    string
	query   url.Values
	body    any    // JSON-encoded unless it is an io.Reader
	ctype   string // for io.Reader bodies
	headers http.Header
}

func (c *Client) do(ctx context.Context, r request, out any) (*Response, error) {
	u := c.BaseURL + r.path
	if len(r.query) > 0 {
		u += "?" + r.query.Encode()
	}
	var body io.Reader
	ctype := r.ctype
	switch b := r.body.(type) {
	case nil:
	case io.Reader:
		body = b
	default:
		buf, err := json.Marshal(b)
		if err != nil {
			return nil, err
		}
		body = bytes.NewReader(buf)
		ctype = "application/json"
	}
	req, err := http.NewRequestWithContext(ctx, r.method, u, body)
	if err != nil {
		return nil, err
	}
	for k, v := range r.headers {
		req.Header[k] = v
	}
	if ctype != "" {
		req.Header.Set("Content-Type", ctype)
	}
	req.Header.Set("Accept", "application/json, application/problem+json")
	req.Header.Set("User-Agent", c.UserAgent)

	res, err := c.HTTP.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	data, err := io.ReadAll(res.Body)
	if err != nil {
		return nil, err
	}
	meta := &Response{
		Status:          res.StatusCode,
		ETag:            res.Header.Get("ETag"),
		Location:        res.Header.Get("Location"),
		ContentLocation: res.Header.Get("Content-Location"),
	}
	if res.StatusCode >= 400 {
		p := &Problem{Status: res.StatusCode, Title: http.StatusText(res.StatusCode)}
		if len(data) > 0 && json.Unmarshal(data, p) != nil {
			p.Detail = strings.TrimSpace(string(data))
		}
		if p.Type == "" {
			p.Type = "about:blank"
		}
		return meta, p
	}
	if out != nil && len(data) > 0 {
		if raw, ok := out.(*json.RawMessage); ok {
			*raw = append((*raw)[:0], data...)
		} else if err := json.Unmarshal(data, out); err != nil {
			return meta, fmt.Errorf("decode %s %s: %w", r.method, r.path, err)
		}
	}
	return meta, nil
}

// Get fetches path with query parameters into out.
func (c *Client) Get(ctx context.Context, path string, q url.Values, out any) error {
	_, err := c.do(ctx, request{method: http.MethodGet, path: path, query: q}, out)
	return err
}

// Query sends a QUERY request with a JSON body into out. It returns the
// Content-Location the server reports: a GET URL for the same result.
func (c *Client) Query(ctx context.Context, path string, body any, out any) (string, error) {
	meta, err := c.do(ctx, request{method: MethodQuery, path: path, body: body}, out)
	if meta == nil {
		return "", err
	}
	return meta.ContentLocation, err
}

// Post sends a JSON body with POST into out.
func (c *Client) Post(ctx context.Context, path string, body any, out any) (*Response, error) {
	return c.do(ctx, request{method: http.MethodPost, path: path, body: body}, out)
}

// params builds url.Values, skipping zero values.
type params url.Values

func (p params) set(k, v string) {
	if v != "" {
		url.Values(p).Set(k, v)
	}
}

func (p params) int(k string, v int) {
	if v != 0 {
		url.Values(p).Set(k, fmt.Sprint(v))
	}
}

func (p params) list(k string, v []string) {
	if len(v) > 0 {
		url.Values(p).Set(k, strings.Join(v, ","))
	}
}

func esc(s string) string { return url.PathEscape(s) }
