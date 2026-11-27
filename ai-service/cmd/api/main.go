package main

import (
	httphandler "ai-service/internal/handler/http"
	"ai-service/internal/hub"
	"ai-service/internal/repository"
	"ai-service/internal/rtspsafe"
	authuc "ai-service/internal/usecase/auth"
	captureuc "ai-service/internal/usecase/capture"
	edgeuc "ai-service/internal/usecase/edge"
	updateuc "ai-service/internal/usecase/edgeupdate"
	eventuc "ai-service/internal/usecase/event"
	eventimportuc "ai-service/internal/usecase/eventimport"
	livepreviewuc "ai-service/internal/usecase/livepreview"
	mediauc "ai-service/internal/usecase/media"
	modeluc "ai-service/internal/usecase/model"
	packageuc "ai-service/internal/usecase/packages"
	projectuc "ai-service/internal/usecase/project"
	quicksetupuc "ai-service/internal/usecase/quicksetup"
	settingsuc "ai-service/internal/usecase/settings"
	workflowuc "ai-service/internal/usecase/workflow"
	"ai-service/pkg/jwt"
	apimiddleware "ai-service/pkg/middleware"
	"ai-service/pkg/oidcclient"
	"ai-service/pkg/secretbox"
	"ai-service/pkg/storage"
	"context"
	"fmt"
	"log"
	"net/http"
	"os"
	"strconv"
	"time"

	"github.com/danielgtaylor/huma/v2"
	"github.com/danielgtaylor/huma/v2/adapters/humachi"
	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/jmoiron/sqlx"
	"github.com/joho/godotenv"
	_ "github.com/lib/pq"
)

// appVersion is injected from platform-version.yaml by deploy/deploy.ps1.
var appVersion = "dev"

func main() {
	_ = godotenv.Load()
	if err := validateRequiredSecrets(); err != nil {
		log.Fatal(err)
	}
	// SSO settings are validated at startup (fail closed); see ADR 011.
	ssoConfig, err := loadSSOConfig(os.Getenv)
	if err != nil {
		log.Fatal(err)
	}
	passwordMode, err := authuc.ParsePasswordLoginMode(os.Getenv("AUTH_PASSWORD_LOGIN"), ssoConfig.Enabled)
	if err != nil {
		log.Fatal(err)
	}
	db := initDB()
	defer db.Close()

	jwtManager := jwt.NewManager(os.Getenv("JWT_SECRET"))

	// S3 / MinIO — endpoint must be host:port without scheme.
	// S3_PUBLIC_ENDPOINT overrides the host in presigned URLs so external
	// clients (GPU worker) can reach MinIO without Docker DNS.
	s3, err := storage.NewS3WithPublicEndpoint(
		stripScheme(getEnv("S3_ENDPOINT", "minio:9000")),
		os.Getenv("S3_ACCESS_KEY"),
		os.Getenv("S3_SECRET_KEY"),
		getEnv("S3_BUCKET_NAME", "media-bucket"),
		getEnv("S3_USE_SSL", "false") == "true",
		getEnv("S3_PUBLIC_URL", getEnv("S3_PUBLIC_ENDPOINT", "")),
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
	dashboardRepo := repository.NewPostgresDashboardRepo(db)
	captureRepo := repository.NewPostgresCaptureRequestRepo(db)

	// usecases
	authUC := authuc.New(authRepo, deptRepo, jwtManager)
	projectUC := projectuc.New(projectRepo)
	edgeUC := edgeuc.New(edgeRepo)
	edgeUpdateUC, err := updateuc.New(repository.NewPostgresEdgeUpdateRepo(db), edgeRepo, s3,
		getEnv("S3_BUCKET_NAME", "media-bucket"), os.Getenv("EDGE_UPDATE_PUBLIC_KEY"))
	if err != nil {
		log.Fatal("invalid Edge update public key configuration")
	}
	mediaUC := mediauc.New(mediaRepo, s3, getEnv("S3_BUCKET_NAME", "media-bucket"))
	modelUC := modeluc.New(modelRepo)
	workflowUC := workflowuc.New(workflowRepo)
	workflowUC.SetDeploymentHub(hub.NewDeploymentHub())
	secretBox, err := secretbox.FromEnv("WORKFLOW_SECRET_KEY")
	if err != nil {
		log.Fatal(err)
	}
	if secretBox != nil {
		workflowUC.SetSecretSealer(secretBox)
	} else {
		log.Printf("WORKFLOW_SECRET_KEY is not set: deployments that use ${KEY} secret bindings will be rejected")
	}
	pkgUC := packageuc.New(packageRepo, s3, getEnv("S3_BUCKET_NAME", "media-bucket"))
	// Settings an administrator edits on the Settings page. A stored value wins over the environment
	// variable the service used before, so existing deployments keep working until someone saves one.
	// Secret settings are sealed with SETTINGS_ENCRYPTION_KEY (base64, 32 bytes); without it they cannot be saved.
	settingsBox, err := secretbox.FromEnv("SETTINGS_ENCRYPTION_KEY")
	if err != nil {
		log.Fatal(err)
	}
	var settingsSealer settingsuc.Sealer
	if settingsBox != nil {
		settingsSealer = settingsBox
	} else {
		log.Printf("SETTINGS_ENCRYPTION_KEY is not set: secret settings cannot be saved from the admin Settings page")
	}
	settingsUC := settingsuc.New(repository.NewPostgresSettingsRepo(db), settingsSealer, os.Getenv)
	quicksetupUC := quicksetupuc.New(
		getEnv("LOGIC_GENERATOR_BASE_URL", getEnv("OLLAMA_BASE_URL", "")),
		getEnv("LOGIC_GENERATOR_MODEL", getEnv("OLLAMA_MODEL", "qwen3.8-27b")),
		getEnvDuration("LOGIC_GENERATOR_TIMEOUT_SECONDS", 45*time.Second),
		quicksetupuc.WithConfigSource(func(ctx context.Context) quicksetupuc.RuntimeConfig {
			seconds, _ := strconv.Atoi(settingsUC.Value(ctx, settingsuc.LogicGeneratorTimeout))
			return quicksetupuc.RuntimeConfig{
				BaseURL: settingsUC.Value(ctx, settingsuc.LogicGeneratorBaseURL),
				Model:   settingsUC.Value(ctx, settingsuc.LogicGeneratorModel),
				APIKey:  settingsUC.Value(ctx, settingsuc.LogicGeneratorAPIKey),
				Timeout: time.Duration(seconds) * time.Second,
			}
		}),
		quicksetupuc.WithModelResolver(modelUC),
		// The gateway certificate is signed by the company root CA, the same file the SSO client trusts.
		quicksetupuc.WithRootCAFile(getEnv("LOGIC_GENERATOR_CA_FILE", getEnv("OIDC_CA_FILE", ""))),
		// Empty disables the sandboxed dry-run of generated logic.
		quicksetupuc.WithDryRunPython(getEnv("LOGIC_DRYRUN_PYTHON", "python3")),
	)
	if err := quicksetupUC.ConfigError(); err != nil {
		log.Printf("logic generator: %v; using system roots only", err)
	}
	eventUC := eventuc.New(eventRepo, workflowRepo)
	eventUC.SetEvidenceStorage(s3)
	go eventUC.RunRetentionSweeper(context.Background(), getEnvDuration("EVENT_RETENTION_SWEEP_SECONDS", 1*time.Hour))
	captureHub := hub.NewCaptureHub()
	captureUC := captureuc.New(
		captureRepo, mediaUC, s3, getEnv("S3_BUCKET_NAME", "media-bucket"), captureHub,
		getEnvDuration("RTSP_CAPTURE_TIMEOUT_SECONDS", 25*time.Second),
		getEnvDuration("RTSP_LONGPOLL_SECONDS", 18*time.Second),
		getEnvInt64("RTSP_SNAPSHOT_MAX_BYTES", 8<<20),
	)
	// Backend-direct RTSP capture: disabled by default (RTSP_ALLOWED_CIDRS
	// empty) — an operator must explicitly opt in per the deployment's real
	// network. See internal/rtspsafe for the SSRF defense this feeds.
	if allowedCIDRs, err := rtspsafe.ParseCIDRs(getEnv("RTSP_ALLOWED_CIDRS", "")); err != nil {
		log.Fatalf("invalid RTSP_ALLOWED_CIDRS: %v", err)
	} else if allowedPorts, err := rtspsafe.ParsePorts(getEnv("RTSP_ALLOWED_PORTS", "554,8554")); err != nil {
		log.Fatalf("invalid RTSP_ALLOWED_PORTS: %v", err)
	} else {
		captureUC.EnableDirectCapture(
			allowedCIDRs, allowedPorts,
			getEnvDuration("RTSP_FFMPEG_TIMEOUT_SECONDS", 10*time.Second),
			getEnvInt("RTSP_CAPTURE_MAX_CONCURRENT", 4),
		)
		if len(allowedCIDRs) == 0 {
			log.Printf("[capture] backend-direct RTSP capture disabled (RTSP_ALLOWED_CIDRS not set)")
		} else {
			log.Printf("[capture] backend-direct RTSP capture enabled: %d allowed CIDR(s)", len(allowedCIDRs))
		}
	}

	// Edge-camera live preview (plan.md §7.1): entirely in-memory, no
	// Postgres table — a backend restart ends every session and the
	// frontend simply reconnects.
	livePreviewHub := hub.NewLivePreviewHub(getEnvInt("LIVE_PREVIEW_MAX_SESSIONS_PER_EDGE", 4))
	go livePreviewHub.RunSweeper(context.Background(), 10*time.Second)
	modelUC.SetJobLease(getEnvDuration("JOB_LEASE_SECONDS", modeluc.DefaultJobLease))
	go modelUC.RunLeaseSweeper(context.Background(), 30*time.Second)
	// Official pretrained checkpoints (YOLO26 pose) every project starts with: the
	// weights are read from PRETRAINED_DIR, uploaded once, and added to each project.
	catalogSeeder := modelUC.NewCatalogSeeder(s3, getEnv("S3_BUCKET_NAME", "media-bucket"), getEnv("PRETRAINED_DIR", "/app/pretrained"), modeluc.DefaultCatalog)
	projectUC.SetOnCreate(func(ctx context.Context, projectID string) {
		go func() {
			if err := catalogSeeder.SeedProject(context.WithoutCancel(ctx), projectID); err != nil {
				log.Printf("[pretrained] seeding new project %s failed: %v", projectID, err)
			}
		}()
	})
	go seedExistingProjects(catalogSeeder, projectUC)
	livePreviewUC := livepreviewuc.New(livePreviewHub, livepreviewuc.Config{
		IdleTimeout:    getEnvDuration("LIVE_PREVIEW_IDLE_SECONDS", 120*time.Second),
		MaxSessionTime: getEnvDuration("LIVE_PREVIEW_MAX_SESSION_SECONDS", 900*time.Second),
		LongPollWait:   getEnvDuration("LIVE_PREVIEW_LONGPOLL_SECONDS", 18*time.Second),
		MaxFrameBytes:  getEnvInt64("LIVE_PREVIEW_MAX_FRAME_BYTES", 2<<20),
		FPS:            getEnvInt("LIVE_PREVIEW_FPS", 5),
		MaxWidth:       getEnvInt("LIVE_PREVIEW_MAX_WIDTH", 1280),
		JPEGQuality:    getEnvInt("LIVE_PREVIEW_JPEG_QUALITY", 5),
	})

	streamTickets := apimiddleware.NewStreamTicketManager(30 * time.Second)
	originPolicy, err := apimiddleware.NewOriginPolicy(getEnv("BROWSER_ALLOWED_ORIGINS", "http://localhost:3000,http://localhost:3001"))
	if err != nil {
		log.Fatalf("invalid BROWSER_ALLOWED_ORIGINS: %v", err)
	}

	// router
	router := chi.NewMux()
	router.Use(apimiddleware.RedactSensitiveQuery) // before Logger: keeps codes, tickets and tokens out of the access log
	router.Use(middleware.Logger)
	router.Use(middleware.Recoverer)
	router.Use(middleware.RequestID)
	router.Use(apimiddleware.NewAuthRateLimiter(
		getEnvInt("AUTH_RATE_LIMIT_PER_IP", 300),
		getEnvInt("AUTH_RATE_LIMIT_PER_EMPLOYEE", 10),
		time.Minute,
	).Handler)
	router.Use(originPolicy.Handler)
	router.Use(apimiddleware.Auth(jwtManager, streamTickets))

	// Huma's built-in /docs page hardcodes apiDescriptionUrl="/openapi.yaml"
	// (a root-absolute path). That's correct when the app is served at the
	// domain root, but this API sits behind the gateway's /api/ai/ prefix
	// (nginx strips the prefix before proxying, so the app itself has no idea
	// it's mounted there) — a root-absolute URL from the browser's
	// perspective resolves to https://host/openapi.yaml, bypassing /api/ai/
	// entirely and hitting the *gateway's* root (the unrelated SRT Portal
	// SPA), not this API. Stoplight Elements then fails with "Failed to
	// parse OpenAPI file" because it got the Portal's HTML instead of a spec.
	// Disable Huma's built-in docs route and serve an identical page of our
	// own with a *relative* apiDescriptionUrl instead — relative URLs
	// resolve correctly regardless of what path prefix (if any) sits in
	// front of this service.
	humaConfig := huma.DefaultConfig("AI Service API", appVersion)
	humaConfig.DocsPath = ""
	api := humachi.New(router, humaConfig)
	router.Get("/docs", serveAPIDocs)

	jobHub := hub.New()
	deployStatusHub := hub.NewRetained(500)

	// handlers
	httphandler.NewAuthHandler(api, authUC, streamTickets)
	authUC.SetPasswordLoginMode(passwordMode)
	httphandler.RegisterAuthConfigRoute(router, authUC, ssoConfig.Enabled)
	if ssoConfig.Enabled {
		idp, err := oidcclient.New(oidcclient.Config{
			IssuerURL: ssoConfig.IssuerURL, ClientID: ssoConfig.ClientID, ClientSecret: ssoConfig.ClientSecret,
			RedirectURL: ssoConfig.RedirectURL, CAFile: ssoConfig.CAFile,
		})
		if err != nil {
			log.Fatalf("SSO: %v", err)
		}
		sso, err := authuc.NewSSO(authUC, ssoConfig, idp)
		if err != nil {
			log.Fatalf("SSO: %v", err)
		}
		httphandler.RegisterSSORoutes(router, sso)
		log.Printf("SSO enabled for issuer %s (required role %q)", ssoConfig.IssuerURL, ssoConfig.RequiredRole)
	}
	httphandler.NewDashboardHandler(api, projectUC, edgeUC)
	httphandler.NewMediaHandler(api, router, mediaUC, projectUC, s3)
	httphandler.NewEventImportHandler(api, eventimportuc.New(eventRepo, mediaRepo, s3, getEnv("S3_BUCKET_NAME", "media-bucket")), projectUC)
	httphandler.NewModelHandler(api, modelUC, projectUC, mediaUC, s3, getEnv("S3_BUCKET_NAME", "media-bucket"))
	workerH := httphandler.NewWorkerHandler(api, router, modelUC, mediaUC, projectUC, s3, getEnv("S3_BUCKET_NAME", "media-bucket"), jobHub, jwtManager, originPolicy.AllowsRequest)
	workerH.RegisterImportRoute(router)
	httphandler.NewEdgeHandler(router, edgeUC, modelUC, mediaUC, projectUC, s3, getEnv("S3_BUCKET_NAME", "media-bucket"), edgeUpdateUC)
	httphandler.NewEdgeUpdateHandler(api, router, edgeUpdateUC)
	httphandler.NewWorkflowHandler(api, router, workflowUC, projectUC, edgeUC, pkgUC, modelUC, quicksetupUC, s3, getEnv("S3_BUCKET_NAME", "media-bucket"), deployStatusHub, originPolicy.AllowsRequest)
	httphandler.NewEventHandler(api, router, eventUC, projectUC, edgeUC, s3, getEnv("S3_BUCKET_NAME", "media-bucket"))
	httphandler.NewProjectDashboardHandler(api, dashboardRepo, eventRepo, projectUC)
	httphandler.NewEdgeDashboardHandler(router, dashboardRepo, edgeUC)
	httphandler.NewCaptureHandler(api, router, captureUC, edgeUC, mediaUC, projectUC)
	httphandler.NewLivePreviewHandler(api, router, livePreviewUC, edgeUC, mediaUC, projectUC)
	httphandler.NewHostHandler(api, newHostMetrics())
	httphandler.NewSettingsHandler(api, settingsUC, quicksetupUC)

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
		os.Getenv("AI_DB_PASSWORD"),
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

func getEnvDuration(key string, fallback time.Duration) time.Duration {
	v := os.Getenv(key)
	if v == "" {
		return fallback
	}
	secs, err := strconv.Atoi(v)
	if err != nil || secs <= 0 {
		return fallback
	}
	return time.Duration(secs) * time.Second
}

func getEnvInt(key string, fallback int) int {
	v := os.Getenv(key)
	if v == "" {
		return fallback
	}
	n, err := strconv.Atoi(v)
	if err != nil || n <= 0 {
		return fallback
	}
	return n
}

func getEnvInt64(key string, fallback int64) int64 {
	v := os.Getenv(key)
	if v == "" {
		return fallback
	}
	n, err := strconv.ParseInt(v, 10, 64)
	if err != nil || n <= 0 {
		return fallback
	}
	return n
}

func stripScheme(endpoint string) string {
	for _, prefix := range []string{"https://", "http://"} {
		if len(endpoint) > len(prefix) && endpoint[:len(prefix)] == prefix {
			return endpoint[len(prefix):]
		}
	}
	return endpoint
}
