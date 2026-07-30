@{
    Registry  = "192.168.89.12:5000"
    Namespace = "sumitomorubber_thailand"

    # Host running ai-service + frontend docker-compose.prod.yml.
    Platform = @{
        Host      = "192.168.89.15"
        User      = "deploy"
        RemoteDir = "/opt/ai-platform"
        ApiBaseUrl = "https://192.168.89.15/api/ai"
        HealthUrl = "https://192.168.89.15/api/ai/health"
        FrontendUrl = "https://192.168.89.15/"
    }

    # GPU worker host.
    Worker = @{
        Host      = "192.168.89.14"
        User      = "worker"
        RemoteDir = "/opt/ai-worker"
    }

}
