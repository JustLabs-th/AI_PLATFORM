package main

import (
	httphandler "ai-service/internal/handler/http"
	"ai-service/internal/hub"
	"ai-service/internal/repository"
	authuc "ai-service/internal/usecase/auth"
	edgeuc "ai-service/internal/usecase/edge"
	eventuc "ai-service/internal/usecase/event"
	mediauc "ai-service/internal/usecase/media"
	modeluc "ai-service/internal/usecase/model"
	packageuc "ai-service/internal/usecase/packages"
	projectuc "ai-service/internal/usecase/project"
	workflowuc "ai-service/internal/usecase/workflow"
	"ai-service/pkg/jwt"
	apimiddleware "ai-service/pkg/middleware"
	"ai-service/pkg/storage"
	"fmt"
	"log"
	"net/http"
	"os"

	"github.com/danielgtaylor/huma/v2"
	"github.com/danielgtaylor/huma/v2/adapters/humachi"
	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/jmoiron/sqlx"
	"github.com/joho/godotenv"
	_ "github.com/lib/pq"
)

func main() {
	_ = godotenv.Load()
	db := initDB()
	defer db.Close()

	jwtManager := jwt.NewManager(getEnv("JWT_SECRET", "change-me-in-production"))

	// S3 / MinIO — endpoint must be host:port without scheme.
	// S3_PUBLIC_ENDPOINT overrides the host in presigned URLs so external
	// clients (GPU worker) can reach MinIO without Docker DNS.
	s3, err := storage.NewS3WithPublicEndpoint(
		stripScheme(getEnv("S3_ENDPOINT", "minio:9000")),
		getEnv("S3_ACCESS_KEY", "minioadmin"),
		getEnv("S3_SECRET_KEY", "minioadmin"),
		getEnv("S3_BUCKET_NAME", "media-bucket"),
		getEnv("S3_USE_SSL", "false") == "true",
		stripScheme(getEnv("S3_PUBLIC_ENDPOINT", "")),
	)
	if err != nil {
		log.Fatalf("connect to minio: %v", err)
	}

	// repositories
	authRepo := repository.NewPostgresAuthRepo(db)
	deptRepo := repository.NewPostgresDeptRepo(db)
	projectRepo := repository.NewPostgresProjectRepo(db)
	edgeRepo := repository.NewPostgresEdgeRepo(db)
	mediaRepo := repository.NewPostgresMediaRepo(db)
	modelRepo := repository.NewPostgresModelRepo(db)
	workflowRepo := repository.NewPostgresWorkflowRepo(db)
	packageRepo := repository.NewPostgresPackageRepo(db)
	eventRepo := repository.NewPostgresEventRepo(db)

	// usecases
	authUC := authuc.New(authRepo, deptRepo, jwtManager)
	projectUC := projectuc.New(projectRepo)
	edgeUC := edgeuc.New(edgeRepo)
	mediaUC := mediauc.New(mediaRepo, s3, getEnv("S3_BUCKET_NAME", "media-bucket"))
	modelUC := modeluc.New(modelRepo)
	workflowUC := workflowuc.New(workflowRepo)
	pkgUC := packageuc.New(packageRepo)
	eventUC := eventuc.New(eventRepo, workflowRepo)

	// router
	router := chi.NewMux()
	router.Use(middleware.Logger)
	router.Use(middleware.Recoverer)
	router.Use(middleware.RequestID)
	router.Use(func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			origin := r.Header.Get("Origin")
			if origin != "" {
				w.Header().Set("Access-Control-Allow-Origin", origin)
				w.Header().Set("Access-Control-Allow-Credentials", "false")
				w.Header().Set("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS")
				w.Header().Set("Access-Control-Allow-Headers", "Authorization,Content-Type")
			}
			if r.Method == http.MethodOptions {
				w.WriteHeader(http.StatusNoContent)
				return
			}
			next.ServeHTTP(w, r)
		})
	})
	router.Use(apimiddleware.Auth(jwtManager))

	// Huma's built-in /docs page hardcodes apiDescriptionUrl="/openapi.yaml"
	// (a root-absolute path). That's correct when the app is served at the
	// domain root, but this API sits behind the gateway's /srt-ai/ prefix
	// (nginx strips the prefix before proxying, so the app itself has no idea
	// it's mounted there) — a root-absolute URL from the browser's
	// perspective resolves to https://host/openapi.yaml, bypassing /srt-ai/
	// entirely and hitting the *gateway's* root (the unrelated SRT Portal
	// SPA), not this API. Stoplight Elements then fails with "Failed to
	// parse OpenAPI file" because it got the Portal's HTML instead of a spec.
	// Disable Huma's built-in docs route and serve an identical page of our
	// own with a *relative* apiDescriptionUrl instead — relative URLs
	// resolve correctly regardless of what path prefix (if any) sits in
	// front of this service.
	humaConfig := huma.DefaultConfig("AI Service API", "1.0.0")
	humaConfig.DocsPath = ""
	api := humachi.New(router, humaConfig)
	router.Get("/docs", serveAPIDocs)

	jobHub := hub.New()

	// handlers
	httphandler.NewAuthHandler(api, authUC)
	httphandler.NewDashboardHandler(api, projectUC, edgeUC)
	httphandler.NewMediaHandler(api, router, mediaUC, projectUC, s3)
	httphandler.NewModelHandler(api, modelUC, projectUC, mediaUC)
	workerH := httphandler.NewWorkerHandler(api, router, modelUC, mediaUC, projectUC, s3, getEnv("S3_BUCKET_NAME", "media-bucket"), jobHub, jwtManager)
	workerH.RegisterImportRoute(router)
	httphandler.NewEdgeHandler(router, edgeUC, modelUC, mediaUC, projectUC, s3, getEnv("S3_BUCKET_NAME", "media-bucket"))
	httphandler.NewWorkflowHandler(api, router, workflowUC, projectUC, edgeUC, pkgUC)
	httphandler.NewEventHandler(api, router, eventUC, projectUC, edgeUC)

	router.Get("/health", func(w http.ResponseWriter, r *http.Request) {
		if err := db.Ping(); err != nil {
			w.WriteHeader(http.StatusServiceUnavailable)
			w.Write([]byte(`{"status":"unhealthy"}`))
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Write([]byte(`{"status":"healthy"}`))
	})

	port := getEnv("PORT", "8084")
	log.Printf("ai-service running on :%s", port)
	log.Fatal(http.ListenAndServe(":"+port, router))
}

// serveAPIDocs renders the same Stoplight Elements docs page Huma's
// built-in DocsPath would, except with a relative apiDescriptionUrl so it
// works correctly whether this service is reached directly or through a
// reverse-proxy path prefix (see the comment where this is registered).
func serveAPIDocs(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/html")
	w.Write([]byte(`<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="referrer" content="same-origin" />
    <meta name="viewport" content="width=device-width, initial-scale=1, shrink-to-fit=no" />
    <title>AI Service API Reference</title>
    <link href="https://unpkg.com/@stoplight/elements@9.0.0/styles.min.css" rel="stylesheet" />
    <script src="https://unpkg.com/@stoplight/elements@9.0.0/web-components.min.js" integrity="sha256-Tqvw1qE2abI+G6dPQBc5zbeHqfVwGoamETU3/TSpUw4=" crossorigin="anonymous"></script>
  </head>
  <body style="height: 100vh;">
    <elements-api
      apiDescriptionUrl="openapi.yaml"
      router="hash"
      layout="sidebar"
      tryItCredentialsPolicy="same-origin"
    />
  </body>
</html>`))
}

func initDB() *sqlx.DB {
	dsn := fmt.Sprintf(
		"host=%s port=%s user=%s password=%s dbname=%s sslmode=%s",
		getEnv("AI_DB_HOST", "localhost"),
		getEnv("AI_DB_PORT", "5432"),
		getEnv("AI_DB_USER", "postgres"),
		getEnv("AI_DB_PASSWORD", ""),
		getEnv("AI_DB_NAME", "ai_db"),
		getEnv("AI_DB_SSLMODE", "disable"),
	)
	db, err := sqlx.Connect("postgres", dsn)
	if err != nil {
		log.Fatalf("connect to database: %v", err)
	}
	return db
}

func getEnv(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

func stripScheme(endpoint string) string {
	for _, prefix := range []string{"https://", "http://"} {
		if len(endpoint) > len(prefix) && endpoint[:len(prefix)] == prefix {
			return endpoint[len(prefix):]
		}
	}
	return endpoint
}
