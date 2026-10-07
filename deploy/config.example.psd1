@{
    Registry  = "registry.dxfa.srt"
    Namespace = "sumitomorubber_thailand"

    # Host running ai-service.
    Platform = @{
        Host      = "192.168.100.5"
        User      = "jmadmin"
        RemoteDir = "/home/jmadmin"
        ApiBaseUrl = "https://ai.dxfa.srt/api/ai"
        HealthUrl = "https://ai.dxfa.srt/api/ai/health"
    }

    Frontend = @{
        Host       = "192.168.100.6"
        User       = "jmadmin"
        RemoteDir  = "/home/jmadmin/ai-frontend-v2-cd"
        FrontendUrl = "https://ai.dxfa.srt/"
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
