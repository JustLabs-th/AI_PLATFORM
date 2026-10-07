package repository

import (
	"context"
	"errors"
	"testing"

	"ai-service/internal/domain"
	"ai-service/pkg/proxmox"
)

type fakeProxmox struct {
	resources []proxmox.Resource
	fs        map[int][]proxmox.Filesystem
	err       error
}

func (f *fakeProxmox) ClusterResources(context.Context) ([]proxmox.Resource, error) {
	return f.resources, f.err
}

func (f *fakeProxmox) GuestFilesystems(_ context.Context, _ string, vmid int) ([]proxmox.Filesystem, error) {
	fs, ok := f.fs[vmid]
	if !ok {
		return nil, errors.New("QEMU guest agent is not running")
	}
	return fs, nil
}

func (f *fakeProxmox) GuestIPv4s(context.Context, string, int) ([]string, error) {
	return []string{"127.0.0.1", "192.168.100.4"}, nil
}

func ptr(v float64) *float64 { return &v }

func TestListHostsMapsNodeAndVMsAndSkipsTemplatesAndContainers(t *testing.T) {
	// Values from the production cluster read on 2026-10-07.
	repo := NewProxmoxHostRepo(&fakeProxmox{resources: []proxmox.Resource{
		{Type: "qemu", VMID: 101, Name: "jm-db-01", Node: "jm-server", Status: "running", CPU: 0.004, MaxCPU: 12, Mem: 3395969024, MaxMem: 8589934592, MaxDisk: 536870912000, Uptime: 4053468},
		{Type: "node", Node: "jm-server", Status: "online", CPU: 0.006, MaxCPU: 64, Mem: 53450698752, MaxMem: 66935652352, Disk: 10656178176, MaxDisk: 100861726720, Uptime: 4127840},
		{Type: "qemu", VMID: 100, Name: "jm-core-01", Node: "jm-server", Status: "running", CPU: 0.0255, MaxCPU: 8},
		{Type: "qemu", VMID: 900, Name: "tpl", Template: 1},
		{Type: "lxc", VMID: 200, Name: "ct"},
		{Type: "storage", Node: "jm-server"},
	}})
	hosts, err := repo.ListHosts(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if len(hosts) != 3 {
		t.Fatalf("want node + 2 VMs, got %+v", hosts)
	}
	node, core, db := hosts[0], hosts[1], hosts[2]
	if node.Kind != domain.HostKindHypervisor || node.Name != "jm-server" || node.CPUCount != 64 ||
		node.DiskUsedBytes == nil || *node.DiskUsedBytes != 10656178176 || *node.DiskTotalBytes != 100861726720 {
		t.Fatalf("node = %+v", node)
	}
	if core.VMID != 100 || core.CPUPercent != 2.6 || db.VMID != 101 {
		t.Fatalf("VMs not sorted by vmid or cpu not a percent: %+v %+v", core, db)
	}
	if db.MemUsedBytes != 3395969024 || db.MemTotalBytes != 8589934592 || db.UptimeSec != 4053468 {
		t.Fatalf("db = %+v", db)
	}
	if db.DiskUsedBytes != nil || db.DiskTotalBytes != nil {
		t.Fatal("a VM's allocated image size must not be reported as disk usage")
	}
}

func TestGuestRootDiskPrefersRootThenLargest(t *testing.T) {
	repo := NewProxmoxHostRepo(&fakeProxmox{fs: map[int][]proxmox.Filesystem{
		100: {
			{Mountpoint: "/boot/efi", UsedBytes: ptr(6438912), TotalBytes: ptr(1124995072)},
			{Mountpoint: "/", UsedBytes: ptr(317523988480), TotalBytes: ptr(6200532082688)},
			{Mountpoint: "/data", UsedBytes: ptr(1), TotalBytes: ptr(9e12)},
		},
		101: {
			{Mountpoint: "/boot", UsedBytes: ptr(2), TotalBytes: ptr(10)},
			{Mountpoint: "/srv", UsedBytes: ptr(5), TotalBytes: ptr(100)},
			{Mountpoint: "/snap/x", TotalBytes: ptr(500)}, // no used-bytes: ignored
		},
		102: {{Mountpoint: "/", TotalBytes: ptr(0), UsedBytes: ptr(0)}},
	}})
	ctx := context.Background()
	if d, err := repo.GuestRootDisk(ctx, "jm-server", 100); err != nil || d.UsedBytes != 317523988480 || d.TotalBytes != 6200532082688 {
		t.Fatalf("root fs not preferred: %+v %v", d, err)
	}
	if d, err := repo.GuestRootDisk(ctx, "jm-server", 101); err != nil || d.TotalBytes != 100 {
		t.Fatalf("largest complete fs not chosen: %+v %v", d, err)
	}
	if _, err := repo.GuestRootDisk(ctx, "jm-server", 102); err == nil {
		t.Fatal("zero-size filesystem accepted")
	}
	if _, err := repo.GuestRootDisk(ctx, "jm-server", 999); err == nil {
		t.Fatal("missing guest agent did not error")
	}
}
