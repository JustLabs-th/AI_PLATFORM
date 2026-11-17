package main

import (
	"context"
	"log"

	modeluc "ai-service/internal/usecase/model"
	projectuc "ai-service/internal/usecase/project"
)

// seedExistingProjects gives every project the pretrained catalog at startup, so
// models published after a project was created still reach it. It is idempotent,
// and a failure never stops the service.
func seedExistingProjects(seeder *modeluc.CatalogSeeder, projects *projectuc.UseCase) {
	ctx := context.Background()
	admin := projectuc.Caller{IsAdmin: true}
	const page = 100
	var ids []string
	for offset := 0; ; offset += page {
		batch, total, err := projects.List(ctx, admin, "", "", page, offset)
		if err != nil {
			log.Printf("[pretrained] listing projects failed: %v", err)
			return
		}
		for _, project := range batch {
			ids = append(ids, project.ID)
		}
		if len(batch) == 0 || offset+page >= total {
			break
		}
	}
	seeder.SeedProjects(ctx, ids)
	log.Printf("[pretrained] catalog checked for %d projects", len(ids))
}
