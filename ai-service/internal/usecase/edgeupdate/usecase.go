package edgeupdate

import (
	"context"
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"strings"

	"ai-service/internal/domain"
	"ai-service/internal/repository"
	"ai-service/pkg/edgebundle"
	"github.com/google/uuid"
)

var (
	ErrForbidden = errors.New("system administrator required")
	ErrInvalid   = errors.New("invalid edge update request")
	ErrDisabled  = errors.New("release verification key is not configured")
	ErrNotFound  = errors.New("edge or release not found")
	ErrNotReady  = errors.New("device requires signed-updater bootstrap")
	ErrVersion   = errors.New("release is incompatible or downgrade is not permitted")
)

type Caller struct {
	UserID  string
	IsAdmin bool
}
type Store interface {
	Upload(context.Context, string, string, int64, io.Reader) error
	PresignedGetURL(context.Context, string, string, int) (string, error)
}
type UseCase struct {
	repo   repository.EdgeUpdateRepository
	edges  repository.EdgeRepository
	store  Store
	bucket string
	key    ed25519.PublicKey
}

func New(repo repository.EdgeUpdateRepository, edges repository.EdgeRepository, store Store, bucket, publicKey string) (*UseCase, error) {
	uc := &UseCase{repo: repo, edges: edges, store: store, bucket: bucket}
	if strings.TrimSpace(publicKey) != "" {
		key, err := edgebundle.PublicKey(publicKey)
		if err != nil {
			return nil, err
		}
		uc.key = key
	}
	return uc, nil
}

func authorize(caller Caller) error {
	if !caller.IsAdmin || caller.UserID == "" {
		return ErrForbidden
	}
	return nil
}

func (uc *UseCase) Releases(ctx context.Context, caller Caller) ([]domain.EdgeRelease, error) {
	if err := authorize(caller); err != nil {
		return nil, err
	}
	return uc.repo.ListEdgeReleases(ctx)
}

func (uc *UseCase) Publish(ctx context.Context, caller Caller, input io.ReadSeeker, signature string) (*domain.EdgeRelease, error) {
	if err := authorize(caller); err != nil {
		return nil, err
	}
	if len(uc.key) == 0 {
		return nil, ErrDisabled
	}
	hash := sha256.New()
	size, err := io.Copy(hash, io.LimitReader(input, edgebundle.MaxArchive+1))
	if err != nil {
		return nil, err
	}
	if size > edgebundle.MaxArchive || size == 0 {
		return nil, ErrInvalid
	}
	if err = edgebundle.Verify(uc.key, hash.Sum(nil), signature); err != nil {
		return nil, ErrInvalid
	}
	if _, err = input.Seek(0, io.SeekStart); err != nil {
		return nil, err
	}
	manifest, err := edgebundle.Inspect(input, nil)
	if err != nil {
		return nil, ErrInvalid
	}
	if _, err = input.Seek(0, io.SeekStart); err != nil {
		return nil, err
	}
	digest := hex.EncodeToString(hash.Sum(nil))
	release := &domain.EdgeRelease{ID: uuid.NewString(), Version: manifest.Version,
		Fingerprint: manifest.Fingerprint, Architecture: manifest.Architecture, SHA256: digest,
		Signature: strings.TrimSpace(signature), KeyID: edgebundle.KeyID(uc.key),
		ObjectKey: "edge-releases/" + digest + "/bundle.tar.gz", Size: size, CreatedBy: caller.UserID}
	if err = uc.store.Upload(ctx, release.ObjectKey, "application/gzip", size, input); err != nil {
		return nil, err
	}
	// A racing identical publish may reference the same digest-addressed object;
	// never delete that object when the database rejects a duplicate release.
	if err = uc.repo.CreateEdgeRelease(ctx, release); err != nil {
		return nil, err
	}
	return release, nil
}

type Overview struct {
	Enabled        bool                     `json:"enabled"`
	Ready          bool                     `json:"ready"`
	Policy         string                   `json:"policy"`
	RunningVersion string                   `json:"running_version"`
	Device         *domain.EdgeUpdateReport `json:"device,omitempty"`
	Jobs           []domain.EdgeUpdateJob   `json:"jobs"`
}

func deviceReport(edge *domain.Edge) *domain.EdgeUpdateReport {
	if edge.LastHeartbeatMeta == nil {
		return nil
	}
	var meta struct {
		Update *domain.EdgeUpdateReport `json:"update_status"`
	}
	if json.Unmarshal(*edge.LastHeartbeatMeta, &meta) != nil {
		return nil
	}
	return meta.Update
}

func (uc *UseCase) ready(report *domain.EdgeUpdateReport) bool {
	return len(uc.key) > 0 && report != nil && report.Supported && report.GuardReady &&
		report.KeyID == edgebundle.KeyID(uc.key) && report.Architecture == "arm64" &&
		len(report.Fingerprint) > 0 && len(report.Fingerprint) <= 181
}

func (uc *UseCase) Overview(ctx context.Context, caller Caller, edgeKey string) (*Overview, error) {
	if err := authorize(caller); err != nil {
		return nil, err
	}
	edge, err := uc.edges.GetEdgeByKey(ctx, edgeKey)
	if err != nil {
		return nil, err
	}
	if edge == nil {
		return nil, ErrNotFound
	}
	policy, err := uc.repo.GetEdgeUpdatePolicy(ctx, edge.ID)
	if err != nil {
		return nil, err
	}
	jobs, err := uc.repo.ListEdgeUpdateJobs(ctx, edge.ID)
	if err != nil {
		return nil, err
	}
	report := deviceReport(edge)
	version := ""
	if edge.AppVersion != nil {
		version = *edge.AppVersion
	}
	return &Overview{Enabled: len(uc.key) > 0, Ready: uc.ready(report), Policy: policy, RunningVersion: version, Device: report, Jobs: jobs}, nil
}

func (uc *UseCase) SetPolicy(ctx context.Context, caller Caller, edgeKey, mode string) error {
	if err := authorize(caller); err != nil {
		return err
	}
	if mode != "manual" && mode != "auto_idle" {
		return ErrInvalid
	}
	if mode != "manual" && len(uc.key) == 0 {
		return ErrDisabled
	}
	edge, err := uc.edges.GetEdgeByKey(ctx, edgeKey)
	if err != nil {
		return err
	}
	if edge == nil {
		return ErrNotFound
	}
	return uc.repo.SetEdgeUpdatePolicy(ctx, edge.ID, mode, caller.UserID)
}

func (uc *UseCase) Request(ctx context.Context, caller Caller, edgeKey, releaseID string, downgrade bool) (*domain.EdgeUpdateJob, error) {
	if err := authorize(caller); err != nil {
		return nil, err
	}
	if _, err := uuid.Parse(releaseID); err != nil {
		return nil, ErrInvalid
	}
	edge, err := uc.edges.GetEdgeByKey(ctx, edgeKey)
	if err != nil {
		return nil, err
	}
	if edge == nil {
		return nil, ErrNotFound
	}
	report := deviceReport(edge)
	if !uc.ready(report) {
		return nil, ErrNotReady
	}
	release, err := uc.repo.GetEdgeRelease(ctx, releaseID)
	if err != nil {
		return nil, err
	}
	if release == nil {
		return nil, ErrNotFound
	}
	if release.KeyID != report.KeyID || release.Fingerprint != report.Fingerprint || release.Architecture != report.Architecture || edge.AppVersion == nil {
		return nil, ErrVersion
	}
	compare, err := edgebundle.Compare(release.Version, *edge.AppVersion)
	if err != nil || compare == 0 || (compare < 0 && !downgrade) {
		return nil, ErrVersion
	}
	job := &domain.EdgeUpdateJob{ID: uuid.NewString(), EdgeID: edge.ID, ReleaseID: release.ID,
		Version: release.Version, Trigger: "manual", RequestedBy: caller.UserID, AllowDowngrade: downgrade}
	if err = uc.repo.CreateEdgeUpdateJob(ctx, job); err != nil {
		return nil, err
	}
	return job, nil
}

var reportErrors = map[string]bool{"": true, "preview_active": true, "workflow_active": true,
	"deployment_transition": true, "ingest_unhealthy": true, "download_failed": true,
	"verify_failed": true, "install_failed": true, "native_unhealthy": true, "crash_loop": true, "interrupted_install": true}

// Offer runs only after the existing Edge usecase authenticates an active device.
// Compatibility/guard/key readiness prevent old binary-only updaters seeing bundles.
func (uc *UseCase) Offer(ctx context.Context, edge *domain.Edge, payload domain.HeartbeatPayload) (*domain.EdgeUpdateOffer, error) {
	report := payload.Update.Sanitized()
	if edge == nil || edge.AccessStatus == domain.EdgeAccessDisabled || !uc.ready(report) {
		return nil, nil
	}
	var capabilities struct {
		Features []string `json:"features"`
	}
	if json.Unmarshal(payload.Capabilities, &capabilities) != nil {
		return nil, nil
	}
	supported := false
	for _, feature := range capabilities.Features {
		if feature == "edge_update_bundle_v1" {
			supported = true
		}
	}
	if !supported {
		return nil, nil
	}
	if _, err := uuid.Parse(report.RequestID); err == nil && domain.ValidEdgeUpdateState(report.State) && reportErrors[report.ErrorCode] {
		if report.State != "succeeded" || report.Version == payload.AppVersion {
			if err := uc.repo.ReportEdgeUpdate(ctx, edge.ID, *report); err != nil {
				return nil, err
			}
		}
	}
	jobs, err := uc.repo.ListEdgeUpdateJobs(ctx, edge.ID)
	if err != nil {
		return nil, err
	}
	var job *domain.EdgeUpdateJob
	for i := range jobs {
		if !domain.EdgeUpdateTerminal(jobs[i].State) {
			job = &jobs[i]
			break
		}
	}
	if job == nil {
		mode, err := uc.repo.GetEdgeUpdatePolicy(ctx, edge.ID)
		if err != nil || mode != "auto_idle" {
			return nil, err
		}
		releases, err := uc.repo.ListEdgeReleases(ctx)
		if err != nil {
			return nil, err
		}
		var target *domain.EdgeRelease
		for i := range releases {
			r := &releases[i]
			if r.Fingerprint != report.Fingerprint || r.Architecture != report.Architecture || r.KeyID != report.KeyID {
				continue
			}
			newer, err := edgebundle.Compare(r.Version, payload.AppVersion)
			if err != nil || newer <= 0 {
				continue
			}
			if target != nil {
				cmp, _ := edgebundle.Compare(r.Version, target.Version)
				if cmp <= 0 {
					continue
				}
			}
			target = r
		}
		if target == nil {
			return nil, nil
		}
		for _, previous := range jobs {
			if previous.ReleaseID == target.ID {
				return nil, nil
			}
		}
		job = &domain.EdgeUpdateJob{ID: uuid.NewString(), EdgeID: edge.ID, ReleaseID: target.ID,
			Version: target.Version, Trigger: "auto_idle", RequestedBy: "auto_idle"}
		if err := uc.repo.CreateEdgeUpdateJob(ctx, job); err != nil {
			if errors.Is(err, repository.ErrConflict) {
				return nil, nil
			}
			return nil, err
		}
	}
	release, err := uc.repo.GetEdgeRelease(ctx, job.ReleaseID)
	if err != nil {
		return nil, err
	}
	if release == nil || release.KeyID != report.KeyID || release.Fingerprint != report.Fingerprint || release.Architecture != report.Architecture {
		return nil, nil
	}
	url, err := uc.store.PresignedGetURL(ctx, uc.bucket, release.ObjectKey, 300)
	if err != nil {
		return nil, err
	}
	if !strings.HasPrefix(url, "https://") {
		return nil, errors.New("release storage must use https")
	}
	return &domain.EdgeUpdateOffer{Format: edgebundle.Format, RequestID: job.ID, Version: release.Version,
		URL: url, SHA256: release.SHA256, Signature: release.Signature, Fingerprint: release.Fingerprint,
		Trigger: job.Trigger, AllowDowngrade: job.AllowDowngrade}, nil
}
