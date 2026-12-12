package client

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"mime"
	"mime/multipart"
	"net/http"
	"net/textproto"
	"net/url"
	"path/filepath"
	"strconv"
	"time"
)

// ─── Index ───────────────────────────────────────────────────────────────────

type Group struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Description string `json:"description"`
	Href        string `json:"href"`
	Docs        string `json:"docs"`
	OpenAPI     string `json:"openapi"`
}

type Index struct {
	Name        string            `json:"name"`
	Version     string            `json:"version"`
	Description string            `json:"description"`
	Groups      []Group           `json:"groups"`
	Links       map[string]string `json:"links"`
}

func (c *Client) Index(ctx context.Context) (*Index, error) {
	var out Index
	return &out, c.Get(ctx, "/v1", nil, &out)
}

// ─── My ──────────────────────────────────────────────────────────────────────

type Profile struct {
	Name    string            `json:"name"`
	Handle  string            `json:"handle"`
	Website string            `json:"website"`
	Links   map[string]string `json:"links"`
}

type Social struct {
	Name   string `json:"name"`
	Handle string `json:"handle"`
	URL    string `json:"url"`
}

type BlogrollEntry struct {
	Name      string `json:"name"`
	SiteURL   string `json:"site_url"`
	FeedURL   string `json:"feed_url"`
	SourceURL string `json:"source_url"`
	Note      string `json:"note"`
}

type Post struct {
	Slug        string     `json:"slug,omitempty"`
	Title       string     `json:"title,omitempty"`
	URL         string     `json:"url,omitempty"`
	Section     string     `json:"section,omitempty"`
	PublishedAt *time.Time `json:"published_at,omitempty"`
	Summary     string     `json:"summary,omitempty"`
	Tags        []string   `json:"tags,omitempty"`
	Content     string     `json:"content,omitempty"`
}

type Issue struct {
	Slug        string     `json:"slug"`
	Title       string     `json:"title"`
	URL         string     `json:"url"`
	PublishedAt *time.Time `json:"published_at"`
	Summary     string     `json:"summary"`
	Content     string     `json:"content,omitempty"`
}

type NewsletterStats struct {
	Total      int        `json:"total"`
	EarliestAt *time.Time `json:"earliest_at"`
	LatestAt   *time.Time `json:"latest_at"`
}

// PostFilter is shared by blogs and links. Section and Tags only apply to blogs.
type PostFilter struct {
	Q       string   `json:"q,omitempty"`
	Match   string   `json:"match,omitempty"` // all or any
	In      []string `json:"in,omitempty"`    // title, summary, content
	Section string   `json:"section,omitempty"`
	Tags    []string `json:"tag,omitempty"`
	From    string   `json:"from,omitempty"`
	To      string   `json:"to,omitempty"`
	Sort    string   `json:"sort,omitempty"`
	Fields  []string `json:"fields,omitempty"`
	Limit   int      `json:"limit,omitempty"`
	Cursor  string   `json:"cursor,omitempty"`
}

func (f PostFilter) values() url.Values {
	p := params{}
	p.set("q", f.Q)
	p.set("match", f.Match)
	p.list("in", f.In)
	p.set("section", f.Section)
	p.list("tag", f.Tags)
	p.set("from", f.From)
	p.set("to", f.To)
	p.set("sort", f.Sort)
	p.list("fields", f.Fields)
	p.int("limit", f.Limit)
	p.set("cursor", f.Cursor)
	return url.Values(p)
}

type NewsletterFilter struct {
	Q      string `json:"q,omitempty"`
	From   string `json:"from,omitempty"`
	To     string `json:"to,omitempty"`
	Sort   string `json:"sort,omitempty"`
	Limit  int    `json:"limit,omitempty"`
	Cursor string `json:"cursor,omitempty"`
}

func (c *Client) Profile(ctx context.Context) (*Profile, error) {
	var out Profile
	return &out, c.Get(ctx, "/v1/my/profile", nil, &out)
}

func (c *Client) Socials(ctx context.Context) (*List[Social], error) {
	var out List[Social]
	return &out, c.Get(ctx, "/v1/my/socials", url.Values{"limit": {"100"}}, &out)
}

func (c *Client) Blogroll(ctx context.Context, q string) (*List[BlogrollEntry], error) {
	var out List[BlogrollEntry]
	p := params{"limit": {"100"}}
	p.set("q", q)
	return &out, c.Get(ctx, "/v1/my/blogroll", url.Values(p), &out)
}

// Blogs lists posts with GET.
func (c *Client) Blogs(ctx context.Context, f PostFilter) (*List[Post], error) {
	var out List[Post]
	return &out, c.Get(ctx, "/v1/my/blogs", f.values(), &out)
}

// SearchBlogs sends the filter as a QUERY body.
func (c *Client) SearchBlogs(ctx context.Context, f PostFilter) (*List[Post], error) {
	var out List[Post]
	_, err := c.Query(ctx, "/v1/my/blogs", f, &out)
	return &out, err
}

func (c *Client) Blog(ctx context.Context, slug string) (*Post, error) {
	var out Post
	return &out, c.Get(ctx, "/v1/my/blogs/"+esc(slug), nil, &out)
}

func (c *Client) Links(ctx context.Context, f PostFilter) (*List[Post], error) {
	var out List[Post]
	return &out, c.Get(ctx, "/v1/my/links", f.values(), &out)
}

func (c *Client) SearchLinks(ctx context.Context, f PostFilter) (*List[Post], error) {
	var out List[Post]
	_, err := c.Query(ctx, "/v1/my/links", f, &out)
	return &out, err
}

func (c *Client) Newsletter(ctx context.Context, f NewsletterFilter) (*List[Issue], error) {
	p := params{}
	p.set("q", f.Q)
	p.set("from", f.From)
	p.set("to", f.To)
	p.set("sort", f.Sort)
	p.int("limit", f.Limit)
	p.set("cursor", f.Cursor)
	var out List[Issue]
	return &out, c.Get(ctx, "/v1/my/newsletter", url.Values(p), &out)
}

func (c *Client) NewsletterIssue(ctx context.Context, slug string) (*Issue, error) {
	var out Issue
	return &out, c.Get(ctx, "/v1/my/newsletter/"+esc(slug), nil, &out)
}

func (c *Client) NewsletterStats(ctx context.Context) (*NewsletterStats, error) {
	var out NewsletterStats
	return &out, c.Get(ctx, "/v1/my/newsletter/stats", nil, &out)
}

// ─── Games ───────────────────────────────────────────────────────────────────

type Game struct {
	ID          string            `json:"id"`
	Name        string            `json:"name"`
	Description string            `json:"description"`
	Links       map[string]string `json:"links"`
}

type FieldSpec struct {
	Name        string `json:"name"`
	Type        string `json:"type"`
	Values      []any  `json:"values,omitempty"`
	Minimum     *int   `json:"minimum,omitempty"`
	Maximum     *int   `json:"maximum,omitempty"`
	Default     any    `json:"default"`
	Description string `json:"description"`
}

type GameDetail struct {
	Game
	Rules          []string    `json:"rules"`
	SessionOptions []FieldSpec `json:"session_options"`
	MoveFields     []FieldSpec `json:"move_fields"`
}

type Result struct {
	Winner  *string `json:"winner"`
	Summary string  `json:"summary"`
}

type Session struct {
	ID         string            `json:"id"`
	Game       string            `json:"game"`
	Status     string            `json:"status"`
	Version    int               `json:"version"`
	CreatedAt  time.Time         `json:"created_at"`
	UpdatedAt  time.Time         `json:"updated_at"`
	ExpiresAt  time.Time         `json:"expires_at"`
	State      json.RawMessage   `json:"state"`
	Result     *Result           `json:"result"`
	Summary    string            `json:"summary"`
	LastEvents []string          `json:"last_events"`
	Links      map[string]string `json:"links"`

	// ETag of this version, for If-Match on the next move.
	ETag string `json:"-"`
}

// Finished reports whether the game is over.
func (s *Session) Finished() bool { return s.Status == "finished" }

func (c *Client) Games(ctx context.Context) (*List[Game], error) {
	var out List[Game]
	return &out, c.Get(ctx, "/v1/games/catalog", nil, &out)
}

func (c *Client) Game(ctx context.Context, game string) (*GameDetail, error) {
	var out GameDetail
	return &out, c.Get(ctx, "/v1/games/"+esc(game), nil, &out)
}

// CreateSession starts a game. opts are the game's session options.
func (c *Client) CreateSession(ctx context.Context, game string, opts map[string]any) (*Session, error) {
	if opts == nil {
		opts = map[string]any{}
	}
	var out Session
	meta, err := c.Post(ctx, "/v1/games/"+esc(game)+"/sessions", opts, &out)
	if meta != nil {
		out.ETag = meta.ETag
	}
	return &out, err
}

func (c *Client) Session(ctx context.Context, game, id string) (*Session, error) {
	var out Session
	meta, err := c.do(ctx, request{method: http.MethodGet, path: sessionPath(game, id)}, &out)
	if meta != nil {
		out.ETag = meta.ETag
	}
	return &out, err
}

// Move plays a move. With ifMatch set (a Session.ETag), a stale session
// fails with a precondition-failed problem instead of applying the move.
func (c *Client) Move(ctx context.Context, game, id string, move map[string]any, ifMatch string) (*Session, error) {
	h := http.Header{}
	if ifMatch != "" {
		h.Set("If-Match", ifMatch)
	}
	var out Session
	meta, err := c.do(ctx, request{method: http.MethodPost, path: sessionPath(game, id) + "/moves", body: move, headers: h}, &out)
	if meta != nil {
		out.ETag = meta.ETag
	}
	return &out, err
}

func (c *Client) DeleteSession(ctx context.Context, game, id string) error {
	_, err := c.do(ctx, request{method: http.MethodDelete, path: sessionPath(game, id)}, nil)
	return err
}

func sessionPath(game, id string) string {
	return "/v1/games/" + esc(game) + "/sessions/" + esc(id)
}

// ─── Quiz ────────────────────────────────────────────────────────────────────

type Topic struct {
	ID            string `json:"id"`
	Name          string `json:"name"`
	Description   string `json:"description"`
	QuestionCount int    `json:"question_count"`
}

type Question struct {
	ID       int      `json:"id"`
	Question string   `json:"question"`
	Options  []string `json:"options"`
}

type TopicDetail struct {
	Topic
	Questions []Question `json:"questions"`
}

type Score struct {
	Topic      string `json:"topic"`
	Score      int    `json:"score"`
	Total      int    `json:"total"`
	Percentage int    `json:"percentage"`
	Results    []struct {
		ID            int  `json:"id"`
		Given         *int `json:"given"`
		CorrectAnswer int  `json:"correct_answer"`
		Correct       bool `json:"correct"`
	} `json:"results"`
}

func (c *Client) QuizTopics(ctx context.Context) (*List[Topic], error) {
	var out List[Topic]
	return &out, c.Get(ctx, "/v1/quiz/topics", nil, &out)
}

func (c *Client) QuizTopic(ctx context.Context, topic string) (*TopicDetail, error) {
	var out TopicDetail
	return &out, c.Get(ctx, "/v1/quiz/topics/"+esc(topic), nil, &out)
}

// ScoreQuiz scores answers (question id to option index) with QUERY.
// Scoring stores nothing on the server.
func (c *Client) ScoreQuiz(ctx context.Context, topic string, answers map[int]int) (*Score, error) {
	body := map[string]map[string]int{"answers": {}}
	for k, v := range answers {
		body["answers"][strconv.Itoa(k)] = v
	}
	var out Score
	_, err := c.Query(ctx, "/v1/quiz/topics/"+esc(topic)+"/score", body, &out)
	return &out, err
}

// ─── Llamaline ───────────────────────────────────────────────────────────────

type TimelineEvent struct {
	ID          string            `json:"id"`
	Type        string            `json:"type"`
	OccurredOn  string            `json:"occurred_on"`
	Title       string            `json:"title"`
	Description string            `json:"description"`
	ProviderID  *string           `json:"provider_id"`
	ModelID     *string           `json:"model_id"`
	SourceURL   *string           `json:"source_url"`
	SourceType  *string           `json:"source_type"`
	Metadata    json.RawMessage   `json:"metadata"`
	Tags        []string          `json:"tags"`
	Links       map[string]string `json:"links"`
}

type LlamalineModel struct {
	ID             string            `json:"id"`
	Name           string            `json:"name"`
	Family         string            `json:"family"`
	ProviderID     string            `json:"provider_id"`
	Description    string            `json:"description"`
	Type           string            `json:"type"`
	ReleasedOn     string            `json:"released_on"`
	Status         string            `json:"status"`
	PredecessorIDs []string          `json:"predecessor_ids"`
	SuccessorIDs   []string          `json:"successor_ids"`
	Tags           []string          `json:"tags"`
	Links          map[string]string `json:"links"`
}

type TimelineFilter struct {
	Types     []string `json:"type,omitempty"`
	Providers []string `json:"provider,omitempty"`
	Models    []string `json:"model,omitempty"`
	From      string   `json:"from,omitempty"`
	To        string   `json:"to,omitempty"`
	Q         string   `json:"q,omitempty"`
	Sort      string   `json:"sort,omitempty"`
	Limit     int      `json:"limit,omitempty"`
	Cursor    string   `json:"cursor,omitempty"`
}

// Timeline queries events with QUERY (list filters travel as JSON arrays).
func (c *Client) Timeline(ctx context.Context, f TimelineFilter) (*List[TimelineEvent], error) {
	var out List[TimelineEvent]
	_, err := c.Query(ctx, "/v1/llamaline/timeline", f, &out)
	return &out, err
}

func (c *Client) LlamalineModels(ctx context.Context, providers []string, q string, limit int) (*List[LlamalineModel], error) {
	p := params{}
	p.list("provider", providers)
	p.set("q", q)
	p.int("limit", limit)
	var out List[LlamalineModel]
	return &out, c.Get(ctx, "/v1/llamaline/models", url.Values(p), &out)
}

// ─── Tokenomics ──────────────────────────────────────────────────────────────

type Pricing struct {
	InputPer1M       *float64 `json:"input_per_1m"`
	OutputPer1M      *float64 `json:"output_per_1m"`
	CacheReadPer1M   *float64 `json:"cache_read_per_1m"`
	CacheWritePer1M  *float64 `json:"cache_write_per_1m"`
	ReasoningPer1M   *float64 `json:"reasoning_per_1m"`
	BatchInputPer1M  *float64 `json:"batch_input_per_1m"`
	BatchOutputPer1M *float64 `json:"batch_output_per_1m"`
	AudioPer1M       *float64 `json:"audio_per_1m"`
	Image            *struct {
		PerTile          *float64 `json:"per_tile"`
		PerImage         *float64 `json:"per_image"`
		Per1MPixelTokens *float64 `json:"per_1m_pixel_tokens"`
	} `json:"image"`
	Currency    string  `json:"currency"`
	EffectiveOn *string `json:"effective_on"`
	Source      *string `json:"source"`
	Notes       *string `json:"notes"`
}

type PricedModel struct {
	ID              string `json:"id"`
	Name            string `json:"name"`
	ProviderID      string `json:"provider_id"`
	Family          string `json:"family"`
	Status          string `json:"status"`
	ContextWindow   int    `json:"context_window"`
	MaxOutputTokens int    `json:"max_output_tokens"`
	Modalities      struct {
		Input  []string `json:"input"`
		Output []string `json:"output"`
	} `json:"modalities"`
	Tags    []string          `json:"tags"`
	Pricing Pricing           `json:"pricing"`
	Links   map[string]string `json:"links"`
}

// Usage is a workload: token counts for one request or a batch of them.
type Usage struct {
	InputTokens      int64 `json:"input_tokens"`
	OutputTokens     int64 `json:"output_tokens"`
	CacheReadTokens  int64 `json:"cache_read_tokens,omitempty"`
	CacheWriteTokens int64 `json:"cache_write_tokens,omitempty"`
	ReasoningTokens  int64 `json:"reasoning_tokens,omitempty"`
	AudioTokens      int64 `json:"audio_tokens,omitempty"`
	Batch            bool  `json:"batch"`
}

type Estimate struct {
	ModelID    string  `json:"model_id"`
	ModelName  string  `json:"model_name"`
	ProviderID string  `json:"provider_id"`
	Currency   string  `json:"currency"`
	TotalCost  float64 `json:"total_cost"`
	Breakdown  []struct {
		Component  string  `json:"component"`
		Tokens     int64   `json:"tokens"`
		PricePer1M float64 `json:"price_per_1m"`
		Cost       float64 `json:"cost"`
	} `json:"breakdown"`
	// Set on cheapest results only.
	ContextWindow int               `json:"context_window,omitempty"`
	Links         map[string]string `json:"links,omitempty"`
	// Set on single estimates only.
	Usage *Usage `json:"usage,omitempty"`
}

type Comparison struct {
	Usage                Usage      `json:"usage"`
	Currency             string     `json:"currency"`
	Estimates            []Estimate `json:"estimates"`
	CheapestModelID      string     `json:"cheapest_model_id"`
	MostExpensiveModelID string     `json:"most_expensive_model_id"`
	NotFound             []string   `json:"not_found"`
	Unpriced             []string   `json:"unpriced"`
}

type CheapestFilter struct {
	Usage
	Providers  []string `json:"provider,omitempty"`
	Modality   string   `json:"modality,omitempty"`
	Status     string   `json:"status,omitempty"`
	MinContext int64    `json:"min_context,omitempty"`
	Limit      int      `json:"limit,omitempty"`
	Cursor     string   `json:"cursor,omitempty"`
}

// CheapestList is a ranked page plus the workload it was ranked for.
type CheapestList struct {
	List[Estimate]
	Usage Usage `json:"usage"`
}

type ModelFilter struct {
	Providers []string `json:"provider,omitempty"`
	Q         string   `json:"q,omitempty"`
	Sort      string   `json:"sort,omitempty"`
	Limit     int      `json:"limit,omitempty"`
	Cursor    string   `json:"cursor,omitempty"`
}

func (c *Client) PricedModels(ctx context.Context, f ModelFilter) (*List[PricedModel], error) {
	var out List[PricedModel]
	_, err := c.Query(ctx, "/v1/tokenomics/models", f, &out)
	return &out, err
}

func (c *Client) Estimate(ctx context.Context, model string, u Usage) (*Estimate, error) {
	body := struct {
		Model string `json:"model"`
		Usage
	}{model, u}
	var out Estimate
	_, err := c.Query(ctx, "/v1/tokenomics/estimate", body, &out)
	return &out, err
}

// Compare prices one workload across models. It uses QUERY: a safe
// calculation whose input is a list.
func (c *Client) Compare(ctx context.Context, models []string, u Usage) (*Comparison, error) {
	body := struct {
		Models []string `json:"models"`
		Usage
	}{models, u}
	var out Comparison
	_, err := c.Query(ctx, "/v1/tokenomics/compare", body, &out)
	return &out, err
}

func (c *Client) Cheapest(ctx context.Context, f CheapestFilter) (*CheapestList, error) {
	var out CheapestList
	_, err := c.Query(ctx, "/v1/tokenomics/cheapest", f, &out)
	return &out, err
}

// ─── Flights ─────────────────────────────────────────────────────────────────

type Position struct {
	ICAO24        string     `json:"icao24,omitempty"`
	Callsign      string     `json:"callsign,omitempty"`
	Airline       *string    `json:"airline,omitempty"`
	OriginCountry string     `json:"origin_country,omitempty"`
	Lat           *float64   `json:"lat,omitempty"`
	Lon           *float64   `json:"lon,omitempty"`
	AltitudeM     *float64   `json:"altitude_m,omitempty"`
	VelocityMS    *float64   `json:"velocity_ms,omitempty"`
	HeadingDeg    *float64   `json:"heading_deg,omitempty"`
	OnGround      *bool      `json:"on_ground,omitempty"`
	Airport       *string    `json:"airport,omitempty"`
	ObservedAt    *time.Time `json:"observed_at,omitempty"`
	DistanceKM    *float64   `json:"distance_km,omitempty"`
}

type Snapshot struct {
	GeneratedAt    *time.Time `json:"generated_at"`
	TotalFlights   *int       `json:"total_flights"`
	Airborne       *int       `json:"airborne"`
	OnGround       *int       `json:"on_ground"`
	UniqueAirlines *int       `json:"unique_airlines"`
	UniqueAirports *int       `json:"unique_airports"`
}

type PositionList struct {
	List[Position]
	Snapshot Snapshot `json:"snapshot"`
}

// Range bounds a numeric filter. Nil ends are open.
type Range struct {
	Min *float64 `json:"min,omitempty"`
	Max *float64 `json:"max,omitempty"`
}

type PositionQuery struct {
	Near     string   `json:"near,omitempty"` // airport code or "lat,lon"
	RadiusKM float64  `json:"radius_km,omitempty"`
	BBox     string   `json:"bbox,omitempty"` // "south,west,north,east"
	Airline  string   `json:"airline,omitempty"`
	Callsign string   `json:"callsign,omitempty"`
	Country  string   `json:"country,omitempty"`
	OnGround *bool    `json:"on_ground,omitempty"`
	Altitude *Range   `json:"altitude,omitempty"`
	Speed    *Range   `json:"speed,omitempty"`
	Q        string   `json:"q,omitempty"`
	Sort     string   `json:"sort,omitempty"`
	Fields   []string `json:"fields,omitempty"`
	Limit    int      `json:"limit,omitempty"`
	Cursor   string   `json:"cursor,omitempty"`
}

type Airport struct {
	IATA    string  `json:"iata"`
	ICAO    string  `json:"icao"`
	Name    string  `json:"name"`
	City    string  `json:"city"`
	Country string  `json:"country"`
	Lat     float64 `json:"lat"`
	Lon     float64 `json:"lon"`
}

// Positions sends the filter as QUERY and returns the result with the
// equivalent GET URL the server reported.
func (c *Client) Positions(ctx context.Context, q PositionQuery) (*PositionList, string, error) {
	var out PositionList
	loc, err := c.Query(ctx, "/v1/flights/positions", q, &out)
	return &out, loc, err
}

func (c *Client) Airports(ctx context.Context, q string, limit int) (*List[Airport], error) {
	if limit <= 0 {
		limit = 100
	}
	p := params{"limit": {strconv.Itoa(limit)}}
	p.set("q", q)
	var out List[Airport]
	return &out, c.Get(ctx, "/v1/flights/airports", url.Values(p), &out)
}

// ─── Doclet ──────────────────────────────────────────────────────────────────

type Inspection struct {
	File struct {
		Name      string `json:"name"`
		MimeType  string `json:"mime_type"`
		Size      int64  `json:"size"`
		Extension string `json:"extension"`
	} `json:"file"`
	Kind             string         `json:"kind"`
	Metadata         map[string]any `json:"metadata"`
	SupportedActions []string       `json:"supported_actions"`
}

type Capabilities struct {
	Actions []struct {
		Action      string   `json:"action"`
		Description string   `json:"description"`
		Kinds       []string `json:"kinds"`
		Supported   bool     `json:"supported"`
	} `json:"actions"`
	PageSizes      []string `json:"page_sizes"`
	MaxUploadBytes int64    `json:"max_upload_bytes"`
}

// Inspect uploads r as a file named name and returns its metadata.
func (c *Client) Inspect(ctx context.Context, name string, r io.Reader) (*Inspection, error) {
	var buf bytes.Buffer
	w := multipart.NewWriter(&buf)
	h := make(textproto.MIMEHeader)
	h.Set("Content-Disposition", fmt.Sprintf(`form-data; name="file"; filename=%q`, name))
	ctype := mime.TypeByExtension(filepath.Ext(name))
	if ctype == "" {
		ctype = "application/octet-stream"
	}
	h.Set("Content-Type", ctype)
	part, err := w.CreatePart(h)
	if err != nil {
		return nil, err
	}
	if _, err := io.Copy(part, r); err != nil {
		return nil, fmt.Errorf("read %s: %w", name, err)
	}
	if err := w.Close(); err != nil {
		return nil, err
	}
	var out Inspection
	_, err = c.do(ctx, request{method: http.MethodPost, path: "/v1/doclet/inspect", body: &buf, ctype: w.FormDataContentType()}, &out)
	return &out, err
}

func (c *Client) DocletCapabilities(ctx context.Context) (*Capabilities, error) {
	var out Capabilities
	return &out, c.Get(ctx, "/v1/doclet/capabilities", nil, &out)
}
