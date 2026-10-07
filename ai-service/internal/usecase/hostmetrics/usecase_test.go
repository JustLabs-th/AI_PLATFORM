package hostmetrics

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"ai-service/internal/domain"
)

type fakeRepo struct {
	mu         sync.Mutex
	hosts      []domain.HostMetrics
	listErr    error
	disks      map[int]domain.DiskUsage
	ips        map[int][]string
	listCalls  int
	guestCalls []int
}

func (f *fakeRepo) ListHosts(context.Context) ([]domain.HostMetrics, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.listCalls++
	out := make([]domain.HostMetrics, len(f.hosts))
	copy(out, f.hosts)
	return out, f.listErr
}

func (f *fakeRepo) GuestRootDisk(_ context.Context, _ string, vmid int) (*domain.DiskUsage, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.guestCalls = append(f.guestCalls, vmid)
	d, ok := f.disks[vmid]
	if !ok {
		return nil, errors.New("guest agent not running")
	}
	return &d, nil
}

func (f *fakeRepo) GuestIPv4s(_ context.Context, _ string, vmid int) ([]string, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	ips, ok := f.ips[vmid]
	if !ok {
		return nil, errors.New("guest agent not running")
	}
	return ips, nil
}

func hosts() []domain.HostMetrics {
	return []domain.HostMetrics{
		{Kind: domain.HostKindHypervisor, Name: "jm-server", Status: "online"},
		{Kind: domain.HostKindVM, VMID: 100, Name: "jm-core-01", Status: "running"},
		{Kind: domain.HostKindVM, VMID: 101, Name: "jm-db-01", Status: "running"},
		{Kind: domain.HostKindVM, VMID: 102, Name: "off", Status: "stopped"},
	}
}

func TestNotConfigured(t *testing.T) {
	if _, err := New(nil, nil).List(context.Background()); !errors.Is(err, ErrNotConfigured) {
		t.Fatalf("err = %v", err)
	}
}

func TestDiskFilledWhereAgentAnswersAndOneFailureDoesNotFailTheList(t *testing.T) {
	repo := &fakeRepo{hosts: hosts(), disks: map[int]domain.DiskUsage{100: {UsedBytes: 5, TotalBytes: 10}}}
	got, err := New(repo, nil).List(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if got[1].DiskUsedBytes == nil || *got[1].DiskUsedBytes != 5 || *got[1].DiskTotalBytes != 10 {
		t.Fatalf("vm 100 disk = %+v", got[1])
	}
	if got[2].DiskUsedBytes != nil {
		t.Fatal("vm 101 (agent failed) should have no disk")
	}
	for _, id := range repo.guestCalls {
		if id == 102 || id == 0 {
			t.Fatalf("guest agent queried for a stopped VM or the hypervisor: %v", repo.guestCalls)
		}
	}
	if len(repo.guestCalls) != 2 {
		t.Fatalf("guest calls = %v", repo.guestCalls)
	}
}

func TestCachedWithinTTLAndRefreshedAfter(t *testing.T) {
	repo := &fakeRepo{hosts: hosts()}
	uc := New(repo, nil)
	now := time.Unix(0, 0)
	uc.now = func() time.Time { return now }
	ctx := context.Background()
	_, _ = uc.List(ctx)
	now = now.Add(defaultTTL - time.Second)
	_, _ = uc.List(ctx)
	if repo.listCalls != 1 {
		t.Fatalf("hypervisor called %d times within TTL", repo.listCalls)
	}
	now = now.Add(2 * time.Second)
	_, _ = uc.List(ctx)
	if repo.listCalls != 2 {
		t.Fatalf("not refreshed after TTL: %d", repo.listCalls)
	}
}

func TestSourceErrorIsReturnedAndNotCached(t *testing.T) {
	repo := &fakeRepo{listErr: errors.New("proxmox /cluster/resources: HTTP 401")}
	uc := New(repo, nil)
	if _, err := uc.List(context.Background()); err == nil {
		t.Fatal("error swallowed")
	}
	repo.listErr = nil
	repo.hosts = hosts()
	if got, err := uc.List(context.Background()); err != nil || len(got) != 4 {
		t.Fatalf("a failure was cached: %v %d", err, len(got))
	}
}
