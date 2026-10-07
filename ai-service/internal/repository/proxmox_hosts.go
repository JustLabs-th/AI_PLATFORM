package repository

import (
	"context"
	"errors"
	"math"
	"sort"

	"ai-service/internal/domain"
	"ai-service/pkg/proxmox"
)

// ProxmoxSource is the subset of *proxmox.Client this repository uses.
type ProxmoxSource interface {
	ClusterResources(ctx context.Context) ([]proxmox.Resource, error)
	GuestFilesystems(ctx context.Context, node string, vmid int) ([]proxmox.Filesystem, error)
	GuestIPv4s(ctx context.Context, node string, vmid int) ([]string, error)
}

func (r *proxmoxHostRepo) GuestIPv4s(ctx context.Context, node string, vmid int) ([]string, error) {
	return r.src.GuestIPv4s(ctx, node, vmid)
}

type proxmoxHostRepo struct{ src ProxmoxSource }

// NewProxmoxHostRepo reads host metrics from a Proxmox VE API client.
func NewProxmoxHostRepo(src ProxmoxSource) HostRepository { return &proxmoxHostRepo{src: src} }

func toUint(v float64) uint64 {
	if v <= 0 || math.IsNaN(v) || math.IsInf(v, 0) {
		return 0
	}
	return uint64(v)
}

func (r *proxmoxHostRepo) ListHosts(ctx context.Context) ([]domain.HostMetrics, error) {
	resources, err := r.src.ClusterResources(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]domain.HostMetrics, 0, len(resources))
	for _, res := range resources {
		h := domain.HostMetrics{
			Node:          res.Node,
			Status:        res.Status,
			CPUPercent:    math.Round(res.CPU*1000) / 10,
			CPUCount:      int(res.MaxCPU),
			MemUsedBytes:  toUint(res.Mem),
			MemTotalBytes: toUint(res.MaxMem),
			UptimeSec:     int64(res.Uptime),
		}
		switch {
		case res.Type == "node":
			h.Kind, h.Name = domain.HostKindHypervisor, res.Node
			// For a node, disk/maxdisk is its own root filesystem.
			if res.MaxDisk > 0 {
				used, total := toUint(res.Disk), toUint(res.MaxDisk)
				h.DiskUsedBytes, h.DiskTotalBytes = &used, &total
			}
		case res.Type == "qemu" && res.Template == 0:
			// A VM's disk/maxdisk is the allocated image size, not usage — disk
			// comes from GuestRootDisk instead.
			h.Kind, h.VMID, h.Name = domain.HostKindVM, res.VMID, res.Name
		default:
			continue
		}
		out = append(out, h)
	}
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].Kind != out[j].Kind {
			return out[i].Kind == domain.HostKindHypervisor
		}
		if out[i].VMID != out[j].VMID {
			return out[i].VMID < out[j].VMID
		}
		return out[i].Name < out[j].Name
	})
	return out, nil
}

var errNoRootFilesystem = errors.New("guest agent reported no usable filesystem")

// GuestRootDisk prefers the "/" filesystem, else the largest one reported.
func (r *proxmoxHostRepo) GuestRootDisk(ctx context.Context, node string, vmid int) (*domain.DiskUsage, error) {
	filesystems, err := r.src.GuestFilesystems(ctx, node, vmid)
	if err != nil {
		return nil, err
	}
	var best *domain.DiskUsage
	for _, fs := range filesystems {
		if fs.UsedBytes == nil || fs.TotalBytes == nil || *fs.TotalBytes <= 0 {
			continue
		}
		usage := &domain.DiskUsage{UsedBytes: toUint(*fs.UsedBytes), TotalBytes: toUint(*fs.TotalBytes)}
		if fs.Mountpoint == "/" {
			return usage, nil
		}
		if best == nil || usage.TotalBytes > best.TotalBytes {
			best = usage
		}
	}
	if best == nil {
		return nil, errNoRootFilesystem
	}
	return best, nil
}
