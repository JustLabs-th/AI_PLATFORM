package edgeupdate

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"testing"

	"ai-service/internal/domain"
	"ai-service/internal/repository"
	"ai-service/pkg/edgebundle"
	"github.com/google/uuid"
)

type memoryUpdates struct {
	repository.EdgeUpdateRepository
	releases []domain.EdgeRelease
	jobs     []domain.EdgeUpdateJob
	policy   string
	reports  int
}

func (r *memoryUpdates) CreateEdgeRelease(_ context.Context, release *domain.EdgeRelease) error {
	r.releases = append(r.releases, *release)
	return nil
}

func TestPublishVerifiesBeforePrivateStorage(t *testing.T) {
	uc, repo, _, _, storage := fixture(t)
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	uc.key = pub
	a, n := sha256.Sum256([]byte("agent")), sha256.Sum256([]byte("native"))
	manifest := edgebundle.Manifest{SchemaVersion: 1, Version: "1.9.42", Architecture: "arm64", Fingerprint: "jetpack-6.2_test", Files: map[string]string{"edge-agent": hex.EncodeToString(a[:]), "ai-edge-ingest-manager": hex.EncodeToString(n[:])}}
	data, err := json.Marshal(manifest)
	if err != nil {
		t.Fatal(err)
	}
	var buffer bytes.Buffer
	gz := gzip.NewWriter(&buffer)
	tw := tar.NewWriter(gz)
	for _, entry := range []struct {
		name string
		data []byte
	}{{"manifest.json", data}, {"edge-agent", []byte("agent")}, {"ai-edge-ingest-manager", []byte("native")}} {
		if err = tw.WriteHeader(&tar.Header{Name: entry.name, Size: int64(len(entry.data)), Typeflag: tar.TypeReg, Mode: 0o755}); err != nil {
			t.Fatal(err)
		}
		if _, err = tw.Write(entry.data); err != nil {
			t.Fatal(err)
		}
	}
	if err = tw.Close(); err != nil {
		t.Fatal(err)
	}
	if err = gz.Close(); err != nil {
		t.Fatal(err)
	}
	caller := Caller{UserID: "admin", IsAdmin: true}
	ctx := context.Background()
	if _, err = uc.Publish(ctx, caller, bytes.NewReader(buffer.Bytes()), "bad"); !errors.Is(err, ErrInvalid) || storage.uploads != 0 {
		t.Fatal("unverified archive reached storage")
	}
	digest := sha256.Sum256(buffer.Bytes())
	sig := base64.StdEncoding.EncodeToString(ed25519.Sign(priv, digest[:]))
	release, err := uc.Publish(ctx, caller, bytes.NewReader(buffer.Bytes()), sig)
	if err != nil || release == nil || storage.uploads != 1 || len(repo.releases) != 2 {
		t.Fatalf("publish: %v", err)
	}
	if release.ObjectKey != "edge-releases/"+hex.EncodeToString(digest[:])+"/bundle.tar.gz" || release.KeyID != edgebundle.KeyID(pub) {
		t.Fatal("release is not digest addressed and trust scoped")
	}
}

func (r *memoryUpdates) ListEdgeReleases(context.Context) ([]domain.EdgeRelease, error) {
	return r.releases, nil
}
func (r *memoryUpdates) GetEdgeRelease(_ context.Context, id string) (*domain.EdgeRelease, error) {
	for i := range r.releases {
		if r.releases[i].ID == id {
			return &r.releases[i], nil
		}
	}
	return nil, nil
}
func (r *memoryUpdates) GetEdgeUpdatePolicy(context.Context, string) (string, error) {
	return r.policy, nil
}
func (r *memoryUpdates) SetEdgeUpdatePolicy(_ context.Context, _, mode, _ string) error {
	r.policy = mode
	return nil
}
func (r *memoryUpdates) ListEdgeUpdateJobs(context.Context, string) ([]domain.EdgeUpdateJob, error) {
	return r.jobs, nil
}
func (r *memoryUpdates) CreateEdgeUpdateJob(_ context.Context, j *domain.EdgeUpdateJob) error {
	j.State = "queued"
	r.jobs = append(r.jobs, *j)
	return nil
}
func (r *memoryUpdates) ReportEdgeUpdate(context.Context, string, domain.EdgeUpdateReport) error {
	r.reports++
	return nil
}

type memoryEdges struct {
	repository.EdgeRepository
	edge *domain.Edge
}

func (r *memoryEdges) GetEdgeByKey(context.Context, string) (*domain.Edge, error) { return r.edge, nil }

type memoryStore struct {
	uploads int
	urls    int
}

func (s *memoryStore) Upload(context.Context, string, string, int64, io.Reader) error {
	s.uploads++
	return nil
}
func (s *memoryStore) PresignedGetURL(context.Context, string, string, int) (string, error) {
	s.urls++
	return "https://storage.invalid/private-bundle", nil
}

func fixture(t *testing.T) (*UseCase, *memoryUpdates, *domain.Edge, domain.HeartbeatPayload, *memoryStore) {
	t.Helper()
	key, _, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	r := &memoryUpdates{policy: "manual"}
	storage := &memoryStore{}
	running := "1.9.41"
	report := &domain.EdgeUpdateReport{Supported: true, GuardReady: true, KeyID: edgebundle.KeyID(key), Architecture: "arm64", Fingerprint: "jetpack-6.2_test"}
	meta, err := json.Marshal(map[string]any{"update_status": report})
	if err != nil {
		t.Fatal(err)
	}
	edge := &domain.Edge{ID: uuid.NewString(), EdgeKey: "test", AccessStatus: domain.EdgeAccessActive, AppVersion: &running, LastHeartbeatMeta: &meta}
	uc, err := New(r, &memoryEdges{edge: edge}, storage, "private", base64.StdEncoding.EncodeToString(key))
	if err != nil {
		t.Fatal(err)
	}
	r.releases = []domain.EdgeRelease{{ID: uuid.NewString(), Version: "1.9.42", Fingerprint: report.Fingerprint, Architecture: "arm64", KeyID: report.KeyID, ObjectKey: "edge-releases/test"}}
	payload := domain.HeartbeatPayload{AppVersion: running, Update: report, Capabilities: json.RawMessage(`{"features":["edge_update_bundle_v1"]}`)}
	return uc, r, edge, payload, storage
}

func TestAdminRequiredBeforeAnyOperation(t *testing.T) {
	uc, _, _, _, store := fixture(t)
	ctx := context.Background()
	for _, caller := range []Caller{{}, {UserID: "project-admin"}} {
		if _, err := uc.Releases(ctx, caller); !errors.Is(err, ErrForbidden) {
			t.Fatal(err)
		}
		if _, err := uc.Publish(ctx, caller, nil, ""); !errors.Is(err, ErrForbidden) {
			t.Fatal(err)
		}
		if _, err := uc.Request(ctx, caller, "test", uuid.NewString(), false); !errors.Is(err, ErrForbidden) {
			t.Fatal(err)
		}
		if err := uc.SetPolicy(ctx, caller, "test", "auto_idle"); !errors.Is(err, ErrForbidden) {
			t.Fatal(err)
		}
	}
	if store.uploads != 0 || store.urls != 0 {
		t.Fatal("unauthorized storage access")
	}
}

func TestOldUpdaterAndUntrustedDeviceNeverReceiveBundle(t *testing.T) {
	for _, test := range []string{"no-capability", "no-guard", "wrong-key", "wrong-fingerprint", "disabled"} {
		t.Run(test, func(t *testing.T) {
			uc, r, edge, p, store := fixture(t)
			r.policy = "auto_idle"
			switch test {
			case "no-capability":
				p.Capabilities = json.RawMessage(`{"features":[]}`)
			case "no-guard":
				p.Update.GuardReady = false
			case "wrong-key":
				p.Update.KeyID = "invalid"
			case "wrong-fingerprint":
				p.Update.Fingerprint = "other"
			case "disabled":
				edge.AccessStatus = domain.EdgeAccessDisabled
			}
			offer, err := uc.Offer(context.Background(), edge, p)
			if err != nil || offer != nil || store.urls != 0 || len(r.jobs) != 0 {
				t.Fatalf("unsafe offer: %v", err)
			}
		})
	}
}

func TestAutoPolicyLatestNumericVersionAndNoRepeatedFailure(t *testing.T) {
	uc, r, edge, p, _ := fixture(t)
	ctx := context.Background()
	if offer, err := uc.Offer(ctx, edge, p); err != nil || offer != nil || len(r.jobs) != 0 {
		t.Fatal("manual policy created auto update")
	}
	r.policy = "auto_idle"
	newer := r.releases[0]
	newer.ID = uuid.NewString()
	newer.Version = "1.10.0"
	r.releases = append(r.releases, newer)
	offer, err := uc.Offer(ctx, edge, p)
	if err != nil || offer == nil || offer.Version != "1.10.0" || offer.Trigger != "auto_idle" {
		t.Fatalf("wrong auto selection: %v", err)
	}
	r.jobs[0].State = "failed"
	if offer, err = uc.Offer(ctx, edge, p); err != nil || offer != nil || len(r.jobs) != 1 {
		t.Fatal("failed release auto-retried")
	}
}

func TestManualDowngradeRequiresExplicitPermission(t *testing.T) {
	uc, r, _, _, _ := fixture(t)
	r.releases[0].Version = "1.9.40"
	caller := Caller{UserID: "system-admin", IsAdmin: true}
	if _, err := uc.Request(context.Background(), caller, "test", r.releases[0].ID, false); !errors.Is(err, ErrVersion) {
		t.Fatal(err)
	}
	job, err := uc.Request(context.Background(), caller, "test", r.releases[0].ID, true)
	if err != nil || job == nil || !job.AllowDowngrade || job.Trigger != "manual" {
		t.Fatalf("explicit downgrade: %v", err)
	}
}
