package domain

// Host kinds reported by the host metrics source.
const (
	HostKindHypervisor = "hypervisor"
	HostKindVM         = "vm"
	HostKindServer     = "server" // bare metal, read from node-exporter only
)

// HostMetrics is a point-in-time resource snapshot of a platform host (a
// Proxmox hypervisor node or one of its VMs). Disk fields are nil when the
// source cannot see inside the guest (no running QEMU guest agent).
type HostMetrics struct {
	Kind           string  `json:"kind"`
	VMID           int     `json:"vmid,omitempty"`
	Name           string  `json:"name"`
	Node           string  `json:"node"`
	Status         string  `json:"status"`
	CPUPercent     float64 `json:"cpu_percent"`
	CPUCount       int     `json:"cpu_count"`
	MemUsedBytes   uint64  `json:"mem_used_bytes"`
	MemTotalBytes  uint64  `json:"mem_total_bytes"`
	// MemExcludesCache is true when MemUsedBytes is total minus MemAvailable
	// (node-exporter). False means the hypervisor's figure, which counts the
	// guest page cache as used.
	MemExcludesCache bool `json:"mem_excludes_cache"`
	DiskUsedBytes  *uint64 `json:"disk_used_bytes,omitempty"`
	DiskTotalBytes *uint64 `json:"disk_total_bytes,omitempty"`
	UptimeSec      int64   `json:"uptime_sec"`
}

// ExporterSample is what one node-exporter scrape yields (zero = absent).
type ExporterSample struct {
	MemTotalBytes     float64
	MemAvailableBytes float64
	RootSizeBytes     float64
	RootAvailBytes    float64
	CPUIdleSeconds    float64
	CPUTotalSeconds   float64
	CPUCount          int
	UptimeSec         float64
}

// DiskUsage is one filesystem's used/total bytes.
type DiskUsage struct {
	UsedBytes  uint64
	TotalBytes uint64
}
