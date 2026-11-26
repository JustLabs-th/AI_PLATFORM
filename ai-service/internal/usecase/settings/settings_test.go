package settings

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"ai-service/internal/domain"
	"ai-service/pkg/secretbox"
)

type fakeRepo struct {
	rows    map[string]domain.Setting
	audits  []domain.SettingAudit
	listErr error
}

func newFakeRepo() *fakeRepo { return &fakeRepo{rows: map[string]domain.Setting{}} }

func (r *fakeRepo) ListSettings(context.Context) ([]domain.Setting, error) {
	if r.listErr != nil {
		return nil, r.listErr
	}
	out := make([]domain.Setting, 0, len(r.rows))
	for _, row := range r.rows {
		out = append(out, row)
	}
	return out, nil
}

func (r *fakeRepo) UpsertSetting(_ context.Context, s domain.Setting, a domain.SettingAudit) error {
	r.rows[s.Key] = s
	r.audits = append(r.audits, a)
	return nil
}

func (r *fakeRepo) DeleteSetting(_ context.Context, a domain.SettingAudit) error {
	delete(r.rows, a.Key)
	r.audits = append(r.audits, a)
	return nil
}

func testBox(t *testing.T, fill byte) *secretbox.Box {
	t.Helper()
	box, err := secretbox.New(bytes.Repeat([]byte{fill}, 32))
	if err != nil {
		t.Fatal(err)
	}
	return box
}

func envOf(values map[string]string) func(string) string {
	return func(name string) string { return values[name] }
}

const secretValue = "gw_live_key_1234567890"

func TestPrecedenceDatabaseOverEnvironmentOverDefault(t *testing.T) {
	ctx := context.Background()
	uc := New(newFakeRepo(), testBox(t, 1), envOf(map[string]string{"LOGIC_GENERATOR_MODEL": "from-env"}))

	if got := uc.Value(ctx, LogicGeneratorTimeout); got != "45" {
		t.Fatalf("default timeout = %q, want 45", got)
	}
	if got := uc.Value(ctx, LogicGeneratorModel); got != "from-env" {
		t.Fatalf("environment must apply when nothing is stored, got %q", got)
	}
	if _, err := uc.Set(ctx, "admin-1", LogicGeneratorModel, "from-db"); err != nil {
		t.Fatal(err)
	}
	if got := uc.Value(ctx, LogicGeneratorModel); got != "from-db" {
		t.Fatalf("a stored value must win over the environment, got %q", got)
	}
	if _, err := uc.Clear(ctx, "admin-1", LogicGeneratorModel); err != nil {
		t.Fatal(err)
	}
	if got := uc.Value(ctx, LogicGeneratorModel); got != "from-env" {
		t.Fatalf("clearing must restore the environment value, got %q", got)
	}
}

func TestSecretIsSealedAtRestAndNeverListed(t *testing.T) {
	ctx := context.Background()
	repo := newFakeRepo()
	uc := New(repo, testBox(t, 1), envOf(nil))

	view, err := uc.Set(ctx, "admin-1", LogicGeneratorAPIKey, secretValue)
	if err != nil {
		t.Fatal(err)
	}
	if !view.Configured || view.Source != "database" || view.Value != "" {
		t.Fatalf("view = %+v, want configured from the database with no value", view)
	}
	if bytes.Contains(repo.rows[LogicGeneratorAPIKey].Value, []byte(secretValue)) {
		t.Fatal("the secret is stored as readable text")
	}
	if got := uc.Value(ctx, LogicGeneratorAPIKey); got != secretValue {
		t.Fatalf("Value() = %q, want the stored secret back for the service to use", got)
	}
	list, err := uc.List(ctx)
	if err != nil {
		t.Fatal(err)
	}
	encoded, _ := json.Marshal(list)
	if strings.Contains(string(encoded), secretValue) {
		t.Fatal("the admin listing carries the secret")
	}
	for _, audit := range repo.audits {
		if audit.Before != nil || audit.After != nil {
			t.Fatalf("a secret's audit row must carry no values, got %+v", audit)
		}
	}
}

func TestSecretCannotBeSavedWithoutEncryptionKey(t *testing.T) {
	repo := newFakeRepo()
	uc := New(repo, nil, envOf(nil))
	_, err := uc.Set(context.Background(), "admin-1", LogicGeneratorAPIKey, secretValue)
	if !errors.Is(err, ErrSecretsDisabled) {
		t.Fatalf("err = %v, want ErrSecretsDisabled", err)
	}
	if len(repo.rows) != 0 || len(repo.audits) != 0 {
		t.Fatal("nothing may be stored when the secret cannot be sealed")
	}
}

// The invariant: a stored secret that can no longer be opened (the key was replaced) must not be
// trusted or exposed; the service falls back to the environment instead of failing or leaking.
func TestUnreadableSecretFallsBackToEnvironment(t *testing.T) {
	ctx := context.Background()
	repo := newFakeRepo()
	if _, err := New(repo, testBox(t, 1), envOf(nil)).Set(ctx, "admin-1", LogicGeneratorAPIKey, secretValue); err != nil {
		t.Fatal(err)
	}
	rotated := New(repo, testBox(t, 2), envOf(map[string]string{"LOGIC_GENERATOR_API_KEY": "env-key"}))
	if got := rotated.Value(ctx, LogicGeneratorAPIKey); got != "env-key" {
		t.Fatalf("Value() = %q, want the environment value", got)
	}
}

func TestDatabaseOutageFallsBackToEnvironment(t *testing.T) {
	repo := newFakeRepo()
	repo.listErr = errors.New("connection refused")
	uc := New(repo, testBox(t, 1), envOf(map[string]string{"LOGIC_GENERATOR_BASE_URL": "https://llm.example/v1"}))
	if got := uc.Value(context.Background(), LogicGeneratorBaseURL); got != "https://llm.example/v1" {
		t.Fatalf("Value() = %q, want the environment value while the database is down", got)
	}
}

func TestSetRejectsInvalidValuesAndStoresNothing(t *testing.T) {
	cases := []struct {
		name, key, value string
	}{
		{"url without scheme", LogicGeneratorBaseURL, "ant-queen.digitalx.srt/v1"},
		{"url with credentials", LogicGeneratorBaseURL, "https://user:pass@llm.example/v1"},
		{"url with query", LogicGeneratorBaseURL, "https://llm.example/v1?key=abc"},
		{"url that is a file", LogicGeneratorBaseURL, "file:///etc/passwd"},
		{"timeout not a number", LogicGeneratorTimeout, "soon"},
		{"timeout too long", LogicGeneratorTimeout, "601"},
		{"timeout zero", LogicGeneratorTimeout, "0"},
		{"key with a space", LogicGeneratorAPIKey, "gw key"},
		{"key with a newline", LogicGeneratorAPIKey, "gw\nkey"},
		{"empty model", LogicGeneratorModel, "   "},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			repo := newFakeRepo()
			_, err := New(repo, testBox(t, 1), envOf(nil)).Set(context.Background(), "admin-1", tc.key, tc.value)
			if !errors.Is(err, ErrInvalidValue) {
				t.Fatalf("err = %v, want ErrInvalidValue", err)
			}
			if len(repo.rows) != 0 {
				t.Fatal("an invalid value was stored")
			}
		})
	}
}

func TestUnknownSettingIsRejected(t *testing.T) {
	uc := New(newFakeRepo(), testBox(t, 1), envOf(nil))
	if _, err := uc.Set(context.Background(), "admin-1", "oidc.client_secret", "x"); !errors.Is(err, ErrUnknownSetting) {
		t.Fatalf("Set err = %v, want ErrUnknownSetting", err)
	}
	if _, err := uc.Clear(context.Background(), "admin-1", "jwt_secret"); !errors.Is(err, ErrUnknownSetting) {
		t.Fatalf("Clear err = %v, want ErrUnknownSetting", err)
	}
}

func TestAuditRecordsActorAndBeforeAfterForPlainSettings(t *testing.T) {
	ctx := context.Background()
	repo := newFakeRepo()
	uc := New(repo, testBox(t, 1), envOf(map[string]string{"LOGIC_GENERATOR_MODEL": "old-model"}))
	if _, err := uc.Set(ctx, "admin-7", LogicGeneratorModel, "new-model"); err != nil {
		t.Fatal(err)
	}
	if _, err := uc.Clear(ctx, "admin-8", LogicGeneratorModel); err != nil {
		t.Fatal(err)
	}
	if len(repo.audits) != 2 {
		t.Fatalf("audits = %d, want 2", len(repo.audits))
	}
	set, clear := repo.audits[0], repo.audits[1]
	if set.Actor != "admin-7" || set.Action != "set" || set.Before == nil || *set.Before != "old-model" || set.After == nil || *set.After != "new-model" {
		t.Fatalf("set audit = %+v", set)
	}
	if clear.Actor != "admin-8" || clear.Action != "clear" || clear.Before == nil || *clear.Before != "new-model" {
		t.Fatalf("clear audit = %+v", clear)
	}
}

func TestEnvironmentURLCredentialsAreNotShown(t *testing.T) {
	uc := New(newFakeRepo(), nil, envOf(map[string]string{"LOGIC_GENERATOR_BASE_URL": "https://user:hunter2@llm.example/v1"}))
	list, err := uc.List(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	encoded, _ := json.Marshal(list)
	if strings.Contains(string(encoded), "hunter2") {
		t.Fatal("credentials embedded in an environment URL reached the admin listing")
	}
}
