package repository

import (
	"context"

	"ai-service/internal/domain"
	"ai-service/pkg/nodeexporter"
)

type nodeExporterRepo struct{ client *nodeexporter.Client }

// NewNodeExporterRepo scrapes node-exporters with the given client.
func NewNodeExporterRepo(client *nodeexporter.Client) HostExporterRepository {
	return &nodeExporterRepo{client: client}
}

func (r *nodeExporterRepo) Scrape(ctx context.Context, addr string) (*domain.ExporterSample, error) {
	s, err := r.client.Scrape(ctx, addr)
	if err != nil {
		return nil, err
	}
	out := &domain.ExporterSample{
		MemTotalBytes:     s.MemTotalBytes,
		MemAvailableBytes: s.MemAvailableBytes,
		RootSizeBytes:     s.RootSizeBytes,
		RootAvailBytes:    s.RootAvailBytes,
		CPUIdleSeconds:    s.CPUIdleSeconds,
		CPUTotalSeconds:   s.CPUTotalSeconds,
		CPUCount:          s.CPUCount,
	}
	if s.TimeSeconds > s.BootTimeSeconds && s.BootTimeSeconds > 0 {
		out.UptimeSec = s.TimeSeconds - s.BootTimeSeconds
	}
	return out, nil
}
