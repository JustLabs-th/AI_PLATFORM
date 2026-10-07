// Package hostmetrics serves platform host resource snapshots to admins: the
// Proxmox hypervisor and its VMs, plus bare-metal servers, cached briefly so
// page refreshes don't fan out to every host.
//
// Sources, in order of preference per number:
//   - memory: node-exporter MemAvailable (excludes page cache) → Proxmox `mem`
//   - disk:   QEMU guest agent root filesystem → node-exporter root filesystem
//   - CPU:    Proxmox (VMs, hypervisor) / two node-exporter samples (bare metal)
package hostmetrics

import (
	"context"
	"errors"
	"net"
	"strconv"
	"sync"
	"time"

	"ai-service/internal/domain"
	"ai-service/internal/repository"
)

// ErrNotConfigured means no host metrics source is configured.
var ErrNotConfigured = errors.New("host metrics source is not configured")

const (
	defaultTTL      = 15 * time.Second
	guestTimeout    = 1500 * time.Millisecond
	scrapeTimeout   = 2 * time.Second
	cpuSampleGap    = time.Second
	hostConcurrency = 4
)

// BareMetalHost is a server outside Proxmox, reached only via node-exporter.
type BareMetalHost struct {
	Name string
	IP   net.IP
}

// ExporterConfig enables node-exporter. Only addresses inside Allowed are ever
// scraped — for VMs the address comes from the guest agent, so the allowlist
// is what stops a guest from steering the server elsewhere.
type ExporterConfig struct {
	Repo      repository.HostExporterRepository
	Allowed   *net.IPNet
	Port      int
	BareMetal []BareMetalHost
}

type UseCase struct {
	repo repository.HostRepository
	exp  *ExporterConfig
	ttl  time.Duration
	now  func() time.Time
	wait func(ctx context.Context, d time.Duration) error

	mu     sync.Mutex
	cached []domain.HostMetrics
	at     time.Time
}

// New returns a use case. repo (Proxmox) and exp (node-exporter) are each
// optional; with neither, List returns ErrNotConfigured.
func New(repo repository.HostRepository, exp *ExporterConfig) *UseCase {
	if exp != nil && (exp.Repo == nil || exp.Allowed == nil) {
		exp = nil
	}
	return &UseCase{repo: repo, exp: exp, ttl: defaultTTL, now: time.Now, wait: sleepCtx}
}

func sleepCtx(ctx context.Context, d time.Duration) error {
	t := time.NewTimer(d)
	defer t.Stop()
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-t.C:
		return nil
	}
}

// List returns every host. A host whose guest agent or exporter does not
// answer keeps whatever the other sources gave; it never fails the list.
func (uc *UseCase) List(ctx context.Context) ([]domain.HostMetrics, error) {
	if uc.repo == nil && (uc.exp == nil || len(uc.exp.BareMetal) == 0) {
		return nil, ErrNotConfigured
	}
	uc.mu.Lock()
	defer uc.mu.Unlock()
	if uc.cached != nil && uc.now().Sub(uc.at) < uc.ttl {
		return uc.cached, nil
	}

	var hosts []domain.HostMetrics
	if uc.repo != nil {
		var err error
		if hosts, err = uc.repo.ListHosts(ctx); err != nil {
			return nil, err
		}
	}
	bareStart := len(hosts)
	if uc.exp != nil {
		for _, b := range uc.exp.BareMetal {
			hosts = append(hosts, domain.HostMetrics{Kind: domain.HostKindServer, Name: b.Name, Status: "offline"})
		}
	}

	var wg sync.WaitGroup
	sem := make(chan struct{}, hostConcurrency)
	run := func(f func()) {
		wg.Add(1)
		go func() {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			f()
		}()
	}
	for i := range hosts {
		h := &hosts[i]
		switch {
		case h.Kind == domain.HostKindVM && h.Status == "running":
			run(func() { uc.fillVM(ctx, h) })
		case h.Kind == domain.HostKindServer:
			ip := uc.exp.BareMetal[i-bareStart].IP
			run(func() { uc.fillBareMetal(ctx, h, ip) })
		}
	}
	wg.Wait()

	uc.cached, uc.at = hosts, uc.now()
	return hosts, nil
}

func (uc *UseCase) addr(ip net.IP) string {
	return net.JoinHostPort(ip.String(), strconv.Itoa(uc.exp.Port))
}

func (uc *UseCase) fillVM(ctx context.Context, h *domain.HostMetrics) {
	gctx, cancel := context.WithTimeout(ctx, guestTimeout)
	if disk, err := uc.repo.GuestRootDisk(gctx, h.Node, h.VMID); err == nil {
		used, total := disk.UsedBytes, disk.TotalBytes
		h.DiskUsedBytes, h.DiskTotalBytes = &used, &total
	}
	var ip net.IP
	if uc.exp != nil {
		if ips, err := uc.repo.GuestIPv4s(gctx, h.Node, h.VMID); err == nil {
			ip = uc.firstAllowed(ips)
		}
	}
	cancel()
	if ip == nil {
		return
	}
	sctx, cancel := context.WithTimeout(ctx, scrapeTimeout)
	defer cancel()
	if s, err := uc.exp.Repo.Scrape(sctx, uc.addr(ip)); err == nil {
		applySample(h, s)
	}
}

func (uc *UseCase) firstAllowed(ips []string) net.IP {
	for _, raw := range ips {
		if ip := net.ParseIP(raw).To4(); ip != nil && !ip.IsLoopback() && uc.exp.Allowed.Contains(ip) {
			return ip
		}
	}
	return nil
}

// fillBareMetal takes two samples cpuSampleGap apart: node-exporter only
// exposes CPU time counters, so a rate needs two readings.
func (uc *UseCase) fillBareMetal(ctx context.Context, h *domain.HostMetrics, ip net.IP) {
	if !uc.exp.Allowed.Contains(ip) {
		return
	}
	scrape := func() (*domain.ExporterSample, error) {
		sctx, cancel := context.WithTimeout(ctx, scrapeTimeout)
		defer cancel()
		return uc.exp.Repo.Scrape(sctx, uc.addr(ip))
	}
	first, err := scrape()
	if err != nil {
		return
	}
	h.Status = "online"
	applySample(h, first)
	h.CPUCount = first.CPUCount
	if first.UptimeSec > 0 {
		h.UptimeSec = int64(first.UptimeSec)
	}
	if uc.wait(ctx, cpuSampleGap) != nil {
		return
	}
	second, err := scrape()
	if err != nil {
		return
	}
	applySample(h, second)
	if dTotal := second.CPUTotalSeconds - first.CPUTotalSeconds; dTotal > 0 {
		busy := 1 - (second.CPUIdleSeconds-first.CPUIdleSeconds)/dTotal
		h.CPUPercent = float64(int(clamp01(busy)*1000+0.5)) / 10
	}
}

func clamp01(v float64) float64 {
	if v < 0 {
		return 0
	}
	if v > 1 {
		return 1
	}
	return v
}

// applySample overrides memory with MemAvailable-based usage and fills disk
// from the exporter only when the guest agent gave none.
func applySample(h *domain.HostMetrics, s *domain.ExporterSample) {
	if s.MemTotalBytes > 0 && s.MemAvailableBytes > 0 && s.MemAvailableBytes <= s.MemTotalBytes {
		h.MemTotalBytes = uint64(s.MemTotalBytes)
		h.MemUsedBytes = uint64(s.MemTotalBytes - s.MemAvailableBytes)
		h.MemExcludesCache = true
	}
	if h.DiskUsedBytes == nil && s.RootSizeBytes > 0 && s.RootAvailBytes <= s.RootSizeBytes {
		used, total := uint64(s.RootSizeBytes-s.RootAvailBytes), uint64(s.RootSizeBytes)
		h.DiskUsedBytes, h.DiskTotalBytes = &used, &total
	}
}
