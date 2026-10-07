package hostmetrics

import (
	"context"
	"errors"
	"net"
	"sync"
	"testing"
	"time"

	"ai-service/internal/domain"
)

type fakeExporter struct {
	mu      sync.Mutex
	samples map[string][]*domain.ExporterSample // per addr, returned in order
	calls   []string
}

func (f *fakeExporter) Scrape(_ context.Context, addr string) (*domain.ExporterSample, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.calls = append(f.calls, addr)
	q := f.samples[addr]
	if len(q) == 0 {
		return nil, errors.New("node-exporter: unreachable")
	}
	s := q[0]
	if len(q) > 1 {
		f.samples[addr] = q[1:]
	}
	return s, nil
}

func lan() *net.IPNet {
	_, n, _ := net.ParseCIDR("192.168.100.0/24")
	return n
}

var G = float64(1 << 30)

func gb(v float64) uint64 { return uint64(v * G) }

func TestVMMemoryComesFromMemAvailableWhenTheExporterAnswers(t *testing.T) {
	// jm-core-01: Proxmox says 15.3/16 GB (page cache); the guest has 14 GB available.
	repo := &fakeRepo{
		hosts: []domain.HostMetrics{{Kind: domain.HostKindVM, VMID: 100, Name: "jm-core-01", Status: "running", MemUsedBytes: gb(15.3), MemTotalBytes: gb(16)}},
		ips:   map[int][]string{100: {"127.0.0.1", "172.17.0.1", "192.168.100.5"}},
	}
	exp := &fakeExporter{samples: map[string][]*domain.ExporterSample{
		"192.168.100.5:9100": {{MemTotalBytes: 15.6 * G, MemAvailableBytes: 14.5 * G, RootSizeBytes: 100 * G, RootAvailBytes: 60 * G}},
	}}
	got, err := New(repo, &ExporterConfig{Repo: exp, Allowed: lan(), Port: 9100}).List(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	h := got[0]
	if !h.MemExcludesCache || h.MemTotalBytes != gb(15.6) || h.MemUsedBytes != uint64(15.6*G-14.5*G) {
		t.Fatalf("memory not from MemAvailable: %+v", h)
	}
	if h.DiskUsedBytes == nil || *h.DiskUsedBytes != gb(40) {
		t.Fatalf("exporter disk not used when the guest agent gave none: %+v", h)
	}
	if len(exp.calls) != 1 || exp.calls[0] != "192.168.100.5:9100" {
		t.Fatalf("scraped %v, want only the LAN address", exp.calls)
	}
}

func TestGuestReportedAddressesOutsideTheAllowlistAreNeverScraped(t *testing.T) {
	repo := &fakeRepo{
		hosts: []domain.HostMetrics{{Kind: domain.HostKindVM, VMID: 100, Status: "running", MemUsedBytes: 7, MemTotalBytes: 8}},
		ips:   map[int][]string{100: {"127.0.0.1", "10.0.0.5", "169.254.169.254", "172.17.0.1", "::1"}},
	}
	exp := &fakeExporter{samples: map[string][]*domain.ExporterSample{}}
	got, _ := New(repo, &ExporterConfig{Repo: exp, Allowed: lan(), Port: 9100}).List(context.Background())
	if len(exp.calls) != 0 {
		t.Fatalf("scraped outside the allowlist: %v", exp.calls)
	}
	if got[0].MemExcludesCache || got[0].MemUsedBytes != 7 {
		t.Fatalf("Proxmox memory should stand: %+v", got[0])
	}
}

func TestExporterDownKeepsProxmoxMemory(t *testing.T) {
	repo := &fakeRepo{
		hosts: []domain.HostMetrics{{Kind: domain.HostKindVM, VMID: 101, Status: "running", MemUsedBytes: 3, MemTotalBytes: 8}},
		ips:   map[int][]string{101: {"192.168.100.4"}},
	}
	exp := &fakeExporter{samples: map[string][]*domain.ExporterSample{}}
	got, err := New(repo, &ExporterConfig{Repo: exp, Allowed: lan(), Port: 9100}).List(context.Background())
	if err != nil || got[0].MemExcludesCache || got[0].MemUsedBytes != 3 {
		t.Fatalf("got %+v, %v", got[0], err)
	}
}

func TestBareMetalCPUFromTwoSamplesAndOfflineWhenUnreachable(t *testing.T) {
	exp := &fakeExporter{samples: map[string][]*domain.ExporterSample{
		"192.168.100.25:9100": {
			{MemTotalBytes: 64 * G, MemAvailableBytes: 60 * G, CPUIdleSeconds: 1000, CPUTotalSeconds: 1200, CPUCount: 32, UptimeSec: 3600},
			{MemTotalBytes: 64 * G, MemAvailableBytes: 59 * G, CPUIdleSeconds: 1024, CPUTotalSeconds: 1232, CPUCount: 32, UptimeSec: 3601},
		},
	}}
	uc := New(nil, &ExporterConfig{Repo: exp, Allowed: lan(), Port: 9100, BareMetal: []BareMetalHost{
		{Name: "worker-01", IP: net.ParseIP("192.168.100.25")},
		{Name: "worker", IP: net.ParseIP("192.168.100.26")},
		{Name: "outside", IP: net.ParseIP("10.1.1.1")},
	}})
	uc.wait = func(context.Context, time.Duration) error { return nil }
	got, err := uc.List(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	w1, w2, out := got[0], got[1], got[2]
	if w1.Kind != domain.HostKindServer || w1.Status != "online" || w1.CPUPercent != 25 || w1.CPUCount != 32 ||
		w1.MemUsedBytes != gb(5) || !w1.MemExcludesCache || w1.UptimeSec != 3600 {
		t.Fatalf("worker-01 = %+v", w1) // (32-24)/32 busy = 25 %
	}
	if w2.Status != "offline" || out.Status != "offline" {
		t.Fatalf("unreachable/outside hosts should be offline: %+v %+v", w2, out)
	}
	for _, c := range exp.calls {
		if c == "10.1.1.1:9100" {
			t.Fatal("bare-metal address outside the allowlist was scraped")
		}
	}
}

func TestExporterAloneIsEnoughToBeConfigured(t *testing.T) {
	exp := &fakeExporter{samples: map[string][]*domain.ExporterSample{}}
	uc := New(nil, &ExporterConfig{Repo: exp, Allowed: lan(), Port: 9100})
	if _, err := uc.List(context.Background()); !errors.Is(err, ErrNotConfigured) {
		t.Fatalf("exporter without hosts and without Proxmox should be not configured: %v", err)
	}
}
