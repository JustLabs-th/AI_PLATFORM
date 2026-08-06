// ai-rtsp-test-server — synthetic RTSP cameras for single-ingest verification.
//
// The single-ingest invariants ("one camera_key opens at most one upstream
// RTSP connection", "preview/evidence/extra branches add none") are proven by
// counting sockets against a known-good server. Real cameras are not always
// reachable from a bench device, so this serves N loopback H.264 streams that
// behave like a camera: one session per client, TCP interleaved supported.
//
//   ai-rtsp-test-server [--port 8554] [--mounts 2] [--fps 25]
//
// Mount points are /cam1 .. /camN. Test-only: it binds 127.0.0.1 and carries
// no authentication, so it must never ship in a device image.
#include <gst/gst.h>
#include <gst/rtsp-server/rtsp-server.h>

#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>

int main(int argc, char** argv) {
  gst_init(&argc, &argv);

  int port = 8554;
  int mounts = 2;
  int fps = 25;
  for (int i = 1; i < argc; ++i) {
    const bool has_value = i + 1 < argc;
    if (std::strcmp(argv[i], "--port") == 0 && has_value) port = std::atoi(argv[++i]);
    else if (std::strcmp(argv[i], "--mounts") == 0 && has_value) mounts = std::atoi(argv[++i]);
    else if (std::strcmp(argv[i], "--fps") == 0 && has_value) fps = std::atoi(argv[++i]);
    else {
      std::fprintf(stderr, "usage: ai-rtsp-test-server [--port N] [--mounts N] [--fps N]\n");
      return 2;
    }
  }
  if (port <= 0 || mounts <= 0 || fps <= 0) {
    std::fprintf(stderr, "fatal: --port/--mounts/--fps must be positive\n");
    return 2;
  }

  GstRTSPServer* server = gst_rtsp_server_new();
  gst_rtsp_server_set_address(server, "127.0.0.1");
  gst_rtsp_server_set_service(server, std::to_string(port).c_str());
  GstRTSPMountPoints* points = gst_rtsp_server_get_mount_points(server);

  for (int i = 1; i <= mounts; ++i) {
    // x264enc (CPU) rather than nvv4l2h264enc: the encoder under test is the
    // Jetson's, and a test server must not compete for the same HW encoder
    // session. zerolatency/short GOP keeps client join latency low.
    const std::string launch =
        "( videotestsrc is-live=true pattern=" + std::to_string(i % 20) +
        " ! video/x-raw,width=1280,height=720,framerate=" + std::to_string(fps) + "/1"
        " ! timeoverlay ! x264enc tune=zerolatency speed-preset=ultrafast key-int-max=" +
        std::to_string(fps) +
        " ! h264parse config-interval=-1 ! rtph264pay name=pay0 pt=96 )";
    GstRTSPMediaFactory* factory = gst_rtsp_media_factory_new();
    gst_rtsp_media_factory_set_launch(factory, launch.c_str());
    // shared=FALSE: each client gets its own session, exactly like a camera
    // that would open a second upstream connection. Sharing here would hide
    // the very duplication these tests exist to catch.
    gst_rtsp_media_factory_set_shared(factory, FALSE);
    gst_rtsp_mount_points_add_factory(points, ("/cam" + std::to_string(i)).c_str(), factory);
  }
  g_object_unref(points);

  if (gst_rtsp_server_attach(server, nullptr) == 0) {
    std::fprintf(stderr, "fatal: could not bind 127.0.0.1:%d\n", port);
    return 1;
  }
  for (int i = 1; i <= mounts; ++i) {
    std::printf("rtsp://127.0.0.1:%d/cam%d\n", port, i);
  }
  std::fflush(stdout);

  GMainLoop* loop = g_main_loop_new(nullptr, FALSE);
  g_main_loop_run(loop);
  g_main_loop_unref(loop);
  return 0;
}
