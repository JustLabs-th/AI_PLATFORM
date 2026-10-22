cmake_minimum_required(VERSION 3.16)
project(ai_deepstream_runtime LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

find_package(PkgConfig REQUIRED)
pkg_check_modules(GSTREAMER REQUIRED gstreamer-1.0 gstreamer-video-1.0)
pkg_check_modules(JSON_GLIB REQUIRED json-glib-1.0)
# appsink, for pulling encoded evidence snapshots out of the pipeline (Phase 4).
pkg_check_modules(GST_APP REQUIRED gstreamer-app-1.0)
# webrtcbin + SDP, for the shared live preview (Phase 5). REQUIRED rather than
# optional on purpose: a silently preview-less binary is far worse to diagnose
# than a build that stops here. Note the runtime ALSO needs the gstreamer1.0-nice
# package — webrtcbin links libnice for ICE but refuses to hand out a media pad
# unless the nicesrc/nicesink *elements* are installed, and that is a separate
# package from libnice10.
pkg_check_modules(GST_WEBRTC REQUIRED gstreamer-webrtc-1.0 gstreamer-sdp-1.0)

set(DEEPSTREAM_ROOT "/opt/nvidia/deepstream/deepstream" CACHE PATH "DeepStream installation root")

# Hikrobot MVS SDK, for directly-attached GigE Vision cameras (config, preview,
# and shared raw-to-NVMM ingest). Soft-guarded: a
# machine without the SDK still compiles ai-edge-ingest-manager, and the mvs_*
# control ops answer "MVS SDK not built in". On a Jetson the SDK lives at
# /opt/MVS (installed manually today; bundle it in the installer before shipping
# GigE to a fresh Edge).
set(MVS_ROOT "/opt/MVS" CACHE PATH "Hikrobot MVS SDK root")
find_path(MVS_INCLUDE_DIR NAMES MvCameraControl.h
  HINTS "${MVS_ROOT}/include")
find_library(MVS_LIBRARY NAMES MvCameraControl
  HINTS "${MVS_ROOT}/lib/aarch64" "${MVS_ROOT}/lib/64" "${MVS_ROOT}/lib")
if(MVS_INCLUDE_DIR AND MVS_LIBRARY)
  message(STATUS "MVS SDK found: ${MVS_LIBRARY}")
  get_filename_component(MVS_LIBRARY_DIR "${MVS_LIBRARY}" DIRECTORY)
else()
  message(STATUS "MVS SDK not found under ${MVS_ROOT} - GigE/MVS ops disabled in ai-edge-ingest-manager")
endif()

add_executable(ai-deepstream-runtime src/legacy/main.cpp)
target_include_directories(ai-deepstream-runtime PRIVATE
  ${GSTREAMER_INCLUDE_DIRS}
  ${JSON_GLIB_INCLUDE_DIRS}
)
# DeepStream/CUDA headers are third-party and are not warning-clean under
# -Wall -Wextra -Wpedantic; SYSTEM keeps their diagnostics out of our build.
target_include_directories(ai-deepstream-runtime SYSTEM PRIVATE
  ${DEEPSTREAM_ROOT}/sources/includes
  /usr/local/cuda/include
)
target_link_directories(ai-deepstream-runtime PRIVATE
  ${GSTREAMER_LIBRARY_DIRS}
  ${JSON_GLIB_LIBRARY_DIRS}
  ${DEEPSTREAM_ROOT}/lib
)
target_link_libraries(ai-deepstream-runtime PRIVATE
  ${GSTREAMER_LIBRARIES}
  ${JSON_GLIB_LIBRARIES}
  nvdsgst_meta
  nvds_meta
)
target_compile_options(ai-deepstream-runtime PRIVATE -Wall -Wextra -Wpedantic)
target_link_options(ai-deepstream-runtime PRIVATE "-Wl,-rpath,${DEEPSTREAM_ROOT}/lib")

install(TARGETS ai-deepstream-runtime RUNTIME DESTINATION bin)

# Phase 1 single-ingest v2: Edge-owned camera pipeline manager. Pure
# GStreamer + json-glib — no DeepStream/CUDA dependency until Phase 2 adds
# the shared decode and inference branches.
add_executable(ai-edge-ingest-manager src/ingest_manager.cpp)
target_include_directories(ai-edge-ingest-manager PRIVATE
  ${GSTREAMER_INCLUDE_DIRS}
  ${JSON_GLIB_INCLUDE_DIRS}
  ${GST_APP_INCLUDE_DIRS}
  ${GST_WEBRTC_INCLUDE_DIRS}
)
# Zone evaluation reads NvDsBatchMeta off the buffers, so from Phase 3 the
# ingest manager needs the DeepStream metadata headers and libraries too.
target_include_directories(ai-edge-ingest-manager SYSTEM PRIVATE
  ${DEEPSTREAM_ROOT}/sources/includes
  /usr/local/cuda/include
)
target_link_directories(ai-edge-ingest-manager PRIVATE
  ${GSTREAMER_LIBRARY_DIRS}
  ${JSON_GLIB_LIBRARY_DIRS}
  ${GST_APP_LIBRARY_DIRS}
  ${GST_WEBRTC_LIBRARY_DIRS}
  ${DEEPSTREAM_ROOT}/lib
)
target_link_libraries(ai-edge-ingest-manager PRIVATE
  ${GSTREAMER_LIBRARIES}
  ${JSON_GLIB_LIBRARIES}
  ${GST_APP_LIBRARIES}
  ${GST_WEBRTC_LIBRARIES}
  nvdsgst_meta
  nvds_meta
)
target_link_options(ai-edge-ingest-manager PRIVATE "-Wl,-rpath,${DEEPSTREAM_ROOT}/lib")
target_compile_options(ai-edge-ingest-manager PRIVATE -Wall -Wextra -Wpedantic)

if(MVS_INCLUDE_DIR AND MVS_LIBRARY)
  target_compile_definitions(ai-edge-ingest-manager PRIVATE HAVE_MVS=1)
  # MVS headers are third-party and not -Wpedantic clean; keep them SYSTEM.
  target_include_directories(ai-edge-ingest-manager SYSTEM PRIVATE ${MVS_INCLUDE_DIR})
  target_link_directories(ai-edge-ingest-manager PRIVATE ${MVS_LIBRARY_DIR})
  target_link_libraries(ai-edge-ingest-manager PRIVATE ${MVS_LIBRARY} pthread)
  target_link_options(ai-edge-ingest-manager PRIVATE "-Wl,-rpath,${MVS_LIBRARY_DIR}")
endif()

install(TARGETS ai-edge-ingest-manager RUNTIME DESTINATION bin)

# Image Measure (ADR 009) self-test with no GStreamer/DeepStream dependency,
# so the line_distance operation can be verified on any C++17 machine. The
# same test is built into the manager as --self-test-measure. Never installed.
add_executable(ai-measure-self-test tools/measure_self_test.cpp)
target_include_directories(ai-measure-self-test PRIVATE ${CMAKE_CURRENT_SOURCE_DIR}/src)
target_compile_options(ai-measure-self-test PRIVATE -Wall -Wextra -Wpedantic)

# Test-only synthetic RTSP cameras, for proving the one-session-per-camera
# invariant on a bench device with no camera LAN. Built only when the
# rtsp-server dev package is present, and never installed.
pkg_check_modules(GST_RTSP_SERVER QUIET gstreamer-rtsp-server-1.0)
if(GST_RTSP_SERVER_FOUND)
  add_executable(ai-rtsp-test-server tools/rtsp_test_server.cpp)
  target_include_directories(ai-rtsp-test-server PRIVATE
    ${GSTREAMER_INCLUDE_DIRS}
    ${GST_RTSP_SERVER_INCLUDE_DIRS}
  )
  target_link_directories(ai-rtsp-test-server PRIVATE
    ${GSTREAMER_LIBRARY_DIRS}
    ${GST_RTSP_SERVER_LIBRARY_DIRS}
  )
  target_link_libraries(ai-rtsp-test-server PRIVATE
    ${GSTREAMER_LIBRARIES}
    ${GST_RTSP_SERVER_LIBRARIES}
  )
  target_compile_options(ai-rtsp-test-server PRIVATE -Wall -Wextra -Wpedantic)
else()
  message(STATUS "gstreamer-rtsp-server-1.0 not found - skipping ai-rtsp-test-server")
endif()

add_library(ai_yolo_parser SHARED src/infrastructure/deepstream/yolo_parser.cpp)
target_include_directories(ai_yolo_parser SYSTEM PRIVATE
  ${DEEPSTREAM_ROOT}/sources/includes
  /usr/local/cuda/include
)
target_compile_options(ai_yolo_parser PRIVATE -Wall -Wextra -Wpedantic)
set_target_properties(ai_yolo_parser PROPERTIES OUTPUT_NAME ai_yolo_parser)
install(TARGETS ai_yolo_parser LIBRARY DESTINATION lib)
