# Full behavior-preserving decomposition

This package decomposes the uploaded `ingest_manager.cpp` by responsibility without changing the code inside each responsibility block.

## Why `.ipp` first?
The original manager is one anonymous-namespace translation unit with extensive shared internal types/functions. Moving every block directly into independent `.cpp` files would also change linkage and require interface redesign at the same time. This package deliberately separates physical responsibilities first while preserving one translation unit, so existing verification scripts can locate regressions before interface extraction.

## Modules
- camera_types.ipp — CameraSpec, CameraSource, source state and basic source helpers
- runtime_types.ipp — branch/inference/tracker type declarations
- geometry_zone.ipp — Point, Zone, TrackState, polygon geometry/hysteresis constants
- manager_types.ipp — WorkflowBranch, Manager and related shared state
- logging_stats.ipp — URI redaction, error classification, JSON/state/stats emission
- rtsp_ingest.ipp — RTSP source, tee/decode and probes
- evidence_snapshot.ipp — evidence segments and exact-frame snapshot ring
- webrtc_preview.ipp — preview sessions, WebRTC signalling/transcode
- inference_pose.ipp — nvinfer config, model probes, pose parsing/metadata/overlays
- zone_events.ipp — zone probe and entered/exited event state machine
- branch_pipeline.ipp — inference chain and branch attachment lifecycle
- reconnect_stats_bus.ipp — reconnect/stall/stats/bus failure routing
- control_handlers.ipp — add/remove branch/camera and control protocol handlers before MVS
- mvs_camera.ipp — Hikrobot MVS request model, worker, ingest/preview and MVS operations
- preview_control.ipp — remove camera, preview commands, stdin NDJSON dispatch
- self_tests.ipp — pose parser and fatal-error self tests; closes anonymous namespace
- infrastructure/deepstream/yolo_parser.cpp — DeepStream custom YOLO parser
- legacy/main.cpp — uploaded legacy runtime retained unchanged for comparison/regression

## Build integration
Keep your existing CMake target for the ingest manager pointed at `src/ingest_manager.cpp`. The `.ipp` files are textual implementation includes and MUST NOT be added as independent target sources. Update the YOLO parser source path to `src/infrastructure/deepstream/yolo_parser.cpp` if your CMake previously referenced `src/yolo_parser.cpp`.

The uploaded CMakeLists.txt was not provided, so it is intentionally not fabricated here.

## Recommended test order
1. Compile ingest-manager target.
2. Run existing ingest reconnect/silent-loss/single-ingest tests.
3. Run inference branch/isolation/secondary-failure tests.
4. Run pose parser test.
5. Run zones + zone-events tests.
6. Run exact-frame snapshots + evidence tests.
7. Run WebRTC preview test.
8. Run real-camera test last.

After this baseline passes, each `.ipp` boundary can be promoted to `.hpp/.cpp` one responsibility at a time with explicit interfaces.
