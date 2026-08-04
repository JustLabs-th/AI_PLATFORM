# AI DeepStream Runtime

Native Jetson data plane for Workflow definitions whose `runtime.backend` is
`deepstream`. It consumes the non-secret manifest produced by Edge Agent.
Camera RTSP URLs are supplied only as `AI_CAMERA_RTSP_<source_id>` environment
variables. Standard output is reserved for NDJSON detection events; diagnostics
go to standard error.

Target baseline: JetPack 5.1.2, DeepStream 6.3, TensorRT 8.5.x.

Build on the target Jetson after DeepStream development files are installed:

```sh
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build -j2
sudo cmake --install build
```

The build also installs its YOLOv8 output parser as
`/usr/local/lib/libai_yolo_parser.so`. Override that location with
`DEEPSTREAM_YOLO_PARSER_LIBRARY` when required.
