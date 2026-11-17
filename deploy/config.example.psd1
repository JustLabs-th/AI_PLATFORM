@{
    Registry  = "registry.digitaltransformation-fa.srt"
    Namespace = "sumitomorubber_thailand"

    # Host running ai-service.
    Platform = @{
        Host      = "192.168.100.5"
        User      = "jmadmin"
        RemoteDir = "/home/jmadmin"
        ApiBaseUrl = "https://tianyan.ai/api/ai"
        HealthUrl = "https://tianyan.ai/api/ai/health"
    }

    Frontend = @{
        Host       = "192.168.100.6"
        User       = "jmadmin"
        RemoteDir  = "/home/jmadmin/ai-frontend-v2-cd"
        FrontendUrl = "https://tianyan.ai/"
    }

    # GPU worker hosts. Worker-2 (192.168.100.26) is reserved for LLM workloads
    # and must not be added here unless its role changes explicitly.
    Workers = @(
        @{
            Name      = "worker-1"
            Host      = "192.168.100.25"
            User      = "worker"
            RemoteDir = "/opt/ai-worker"
        }
    )

}
