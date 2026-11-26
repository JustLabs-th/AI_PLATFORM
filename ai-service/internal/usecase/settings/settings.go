// Package settings holds the platform settings an administrator edits at runtime.
//
// Each setting is declared once in Definitions. A value is read from, in order: the database (set on
// the admin Settings page), the environment variable the service used before this feature existed,
// then the built-in default. A secret setting is sealed with AES-256-GCM before it is stored and is
// never returned to a caller: the admin API only reports that it is set and where it came from.
package settings

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"ai-service/internal/domain"
	"ai-service/internal/repository"
)

var (
	ErrUnknownSetting  = errors.New("unknown setting")
	ErrInvalidValue    = errors.New("invalid setting value")
	ErrSecretsDisabled = errors.New("secret settings are disabled: SETTINGS_ENCRYPTION_KEY is not configured")
)

// Kind tells the admin page which input to show and tells Set how to validate.
type Kind string

const (
	KindText    Kind = "text"
	KindURL     Kind = "url"
	KindSeconds Kind = "seconds"
	KindSecret  Kind = "secret"
)

const (
	LogicGeneratorBaseURL = "logic_generator.base_url"
	LogicGeneratorModel   = "logic_generator.model"
	LogicGeneratorAPIKey  = "logic_generator.api_key"
	LogicGeneratorTimeout = "logic_generator.timeout_seconds"
)

// Definition declares one setting.
type Definition struct {
	Key     string
	Group   string
	Label   string
	Help    string
	Kind    Kind
	Env     []string // environment variables read when the database has no value, in order
	Default string
}

func (d Definition) secret() bool { return d.Kind == KindSecret }

// Definitions is every setting an administrator can edit, in display order.
var Definitions = []Definition{
	{Key: LogicGeneratorBaseURL, Group: "Logic generator", Label: "Base URL", Kind: KindURL,
		Help: "OpenAI-compatible API root, for example https://ant-queen.digitalx.srt/v1. The host must resolve inside the ai-service container.",
		Env:  []string{"LOGIC_GENERATOR_BASE_URL", "OLLAMA_BASE_URL"}},
	{Key: LogicGeneratorModel, Group: "Logic generator", Label: "Model", Kind: KindText,
		Help: "Model alias the gateway allows this key to use, for example llama/qwen3.8-27b.",
		Env:  []string{"LOGIC_GENERATOR_MODEL", "OLLAMA_MODEL"}, Default: "qwen3.8-27b"},
	{Key: LogicGeneratorAPIKey, Group: "Logic generator", Label: "API key", Kind: KindSecret,
		Help: "Gateway API key. It is stored encrypted and is never shown again after saving.",
		Env:  []string{"LOGIC_GENERATOR_API_KEY"}},
	{Key: LogicGeneratorTimeout, Group: "Logic generator", Label: "Timeout (seconds)", Kind: KindSeconds,
		Help: "How long one generation request may take, 1 to 600.",
		Env:  []string{"LOGIC_GENERATOR_TIMEOUT_SECONDS"}, Default: "45"},
}

// Sealer encrypts and decrypts secret values. aad binds a sealed value to its key.
type Sealer interface {
	Seal(plaintext, aad []byte) ([]byte, error)
	Open(data, aad []byte) ([]byte, error)
}

const cacheTTL = 10 * time.Second

type UseCase struct {
	repo   repository.SettingsRepository
	sealer Sealer // nil when SETTINGS_ENCRYPTION_KEY is not set
	env    func(string) string
	now    func() time.Time

	mu       sync.Mutex
	loadedAt time.Time
	rows     map[string]domain.Setting
}

// New builds the use case. sealer may be nil: secret settings then cannot be saved, and a stored one
// is ignored in favour of the environment.
func New(repo repository.SettingsRepository, sealer Sealer, env func(string) string) *UseCase {
	return &UseCase{repo: repo, sealer: sealer, env: env, now: time.Now}
}

func definition(key string) (Definition, bool) {
	for _, d := range Definitions {
		if d.Key == key {
			return d, true
		}
	}
	return Definition{}, false
}

func (uc *UseCase) load(ctx context.Context) (map[string]domain.Setting, error) {
	uc.mu.Lock()
	defer uc.mu.Unlock()
	if uc.rows != nil && uc.now().Sub(uc.loadedAt) < cacheTTL {
		return uc.rows, nil
	}
	list, err := uc.repo.ListSettings(ctx)
	if err != nil {
		return nil, err
	}
	rows := make(map[string]domain.Setting, len(list))
	for _, row := range list {
		rows[row.Key] = row
	}
	uc.rows, uc.loadedAt = rows, uc.now()
	return rows, nil
}

func (uc *UseCase) invalidate() {
	uc.mu.Lock()
	uc.rows = nil
	uc.mu.Unlock()
}

// stored returns the database value of def, or ok=false when there is none or it cannot be read.
func (uc *UseCase) stored(rows map[string]domain.Setting, def Definition) (string, bool) {
	row, found := rows[def.Key]
	if !found {
		return "", false
	}
	if def.secret() {
		if uc.sealer == nil {
			return "", false
		}
		plain, err := uc.sealer.Open(row.Value, []byte(def.Key))
		if err != nil {
			log.Printf("settings: stored value of %s cannot be opened; using the environment", def.Key)
			return "", false
		}
		return string(plain), true
	}
	var value string
	if json.Unmarshal(row.Value, &value) != nil {
		return "", false
	}
	return value, true
}

func (uc *UseCase) fromEnv(def Definition) string {
	for _, name := range def.Env {
		if value := strings.TrimSpace(uc.env(name)); value != "" {
			return value
		}
	}
	return ""
}

// resolve returns the effective value and where it came from: "database", "environment", "default" or "".
func (uc *UseCase) resolve(rows map[string]domain.Setting, def Definition) (string, string) {
	if value, ok := uc.stored(rows, def); ok {
		return value, "database"
	}
	if value := uc.fromEnv(def); value != "" {
		return value, "environment"
	}
	if def.Default != "" {
		return def.Default, "default"
	}
	return "", ""
}

// Value returns the effective value of key, or "" when unset. A database read failure falls back to
// the environment so a database blip never blanks a setting the service depends on.
func (uc *UseCase) Value(ctx context.Context, key string) string {
	def, ok := definition(key)
	if !ok {
		return ""
	}
	rows, err := uc.load(ctx)
	if err != nil {
		log.Printf("settings: cannot read the database (%v); using the environment for %s", err, key)
		rows = nil
	}
	value, _ := uc.resolve(rows, def)
	return value
}

// View is what the admin API returns for one setting. Value is empty for a secret.
type View struct {
	Key        string     `json:"key"`
	Group      string     `json:"group"`
	Label      string     `json:"label"`
	Help       string     `json:"help"`
	Kind       Kind       `json:"kind"`
	Secret     bool       `json:"secret"`
	Configured bool       `json:"configured"`
	Value      string     `json:"value"`
	Source     string     `json:"source"`
	UpdatedBy  string     `json:"updated_by,omitempty"`
	UpdatedAt  *time.Time `json:"updated_at,omitempty"`
}

func (uc *UseCase) view(rows map[string]domain.Setting, def Definition) View {
	value, source := uc.resolve(rows, def)
	v := View{Key: def.Key, Group: def.Group, Label: def.Label, Help: def.Help, Kind: def.Kind,
		Secret: def.secret(), Configured: value != "", Source: source}
	if !def.secret() {
		v.Value = redactURLUser(def, value)
	}
	if row, ok := rows[def.Key]; ok && source == "database" {
		at := row.UpdatedAt
		v.UpdatedBy, v.UpdatedAt = row.UpdatedBy, &at
	}
	return v
}

// redactURLUser drops credentials embedded in a URL value that came from the environment.
func redactURLUser(def Definition, value string) string {
	if def.Kind != KindURL || value == "" {
		return value
	}
	parsed, err := url.Parse(value)
	if err != nil || parsed.User == nil {
		return value
	}
	parsed.User = nil
	return parsed.String()
}

func (uc *UseCase) List(ctx context.Context) ([]View, error) {
	uc.invalidate()
	rows, err := uc.load(ctx)
	if err != nil {
		return nil, err
	}
	views := make([]View, 0, len(Definitions))
	for _, def := range Definitions {
		views = append(views, uc.view(rows, def))
	}
	return views, nil
}

// Set stores value for key. The value is validated and, for a secret, sealed before it is stored.
func (uc *UseCase) Set(ctx context.Context, actor, key, value string) (View, error) {
	def, ok := definition(key)
	if !ok {
		return View{}, ErrUnknownSetting
	}
	value = strings.TrimSpace(value)
	if err := validate(def, value); err != nil {
		return View{}, err
	}
	rows, err := uc.loadFresh(ctx)
	if err != nil {
		return View{}, err
	}
	audit := domain.SettingAudit{Key: key, Actor: actor, Action: "set", Secret: def.secret()}
	var stored json.RawMessage
	if def.secret() {
		if uc.sealer == nil {
			return View{}, ErrSecretsDisabled
		}
		if stored, err = uc.sealer.Seal([]byte(value), []byte(key)); err != nil {
			return View{}, fmt.Errorf("seal setting: %w", err)
		}
	} else {
		before, _ := uc.resolve(rows, def)
		after := value
		audit.Before, audit.After = nilIfEmpty(before), &after
		if stored, err = json.Marshal(value); err != nil {
			return View{}, err
		}
	}
	if err := uc.repo.UpsertSetting(ctx, domain.Setting{Key: key, Value: stored, Secret: def.secret(), UpdatedBy: actor}, audit); err != nil {
		return View{}, err
	}
	uc.invalidate()
	return uc.viewOf(ctx, def)
}

// Clear removes the stored value so the environment or default applies again.
func (uc *UseCase) Clear(ctx context.Context, actor, key string) (View, error) {
	def, ok := definition(key)
	if !ok {
		return View{}, ErrUnknownSetting
	}
	rows, err := uc.loadFresh(ctx)
	if err != nil {
		return View{}, err
	}
	audit := domain.SettingAudit{Key: key, Actor: actor, Action: "clear", Secret: def.secret()}
	if !def.secret() {
		if before, ok := uc.stored(rows, def); ok {
			audit.Before = &before
		}
	}
	if err := uc.repo.DeleteSetting(ctx, audit); err != nil {
		return View{}, err
	}
	uc.invalidate()
	return uc.viewOf(ctx, def)
}

func (uc *UseCase) loadFresh(ctx context.Context) (map[string]domain.Setting, error) {
	uc.invalidate()
	return uc.load(ctx)
}

func (uc *UseCase) viewOf(ctx context.Context, def Definition) (View, error) {
	rows, err := uc.load(ctx)
	if err != nil {
		return View{}, err
	}
	return uc.view(rows, def), nil
}

func nilIfEmpty(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}

func validate(def Definition, value string) error {
	if value == "" {
		return fmt.Errorf("%w: a value is required (use Clear to remove it)", ErrInvalidValue)
	}
	for _, r := range value {
		if r < 0x20 || r == 0x7f {
			return fmt.Errorf("%w: control characters are not allowed", ErrInvalidValue)
		}
	}
	switch def.Kind {
	case KindURL:
		parsed, err := url.Parse(value)
		if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
			return fmt.Errorf("%w: enter an http(s) URL with a host", ErrInvalidValue)
		}
		if parsed.User != nil || parsed.RawQuery != "" || parsed.Fragment != "" {
			return fmt.Errorf("%w: the URL must not contain credentials, a query or a fragment", ErrInvalidValue)
		}
		if len(value) > 300 {
			return fmt.Errorf("%w: the URL is too long", ErrInvalidValue)
		}
	case KindSeconds:
		seconds, err := strconv.Atoi(value)
		if err != nil || seconds < 1 || seconds > 600 {
			return fmt.Errorf("%w: enter a whole number of seconds from 1 to 600", ErrInvalidValue)
		}
	case KindSecret:
		if len(value) > 512 || strings.ContainsAny(value, " \t") {
			return fmt.Errorf("%w: the key must be at most 512 characters and contain no spaces", ErrInvalidValue)
		}
	default:
		if len(value) > 200 {
			return fmt.Errorf("%w: at most 200 characters", ErrInvalidValue)
		}
	}
	return nil
}
