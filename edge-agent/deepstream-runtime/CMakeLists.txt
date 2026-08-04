cmake_minimum_required(VERSION 3.16)
project(ai_deepstream_runtime LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

find_package(PkgConfig REQUIRED)
pkg_check_modules(GSTREAMER REQUIRED gstreamer-1.0 gstreamer-video-1.0)
pkg_check_modules(JSON_GLIB REQUIRED json-glib-1.0)

set(DEEPSTREAM_ROOT "/opt/nvidia/deepstream/deepstream" CACHE PATH "DeepStream installation root")

add_executable(ai-deepstream-runtime src/main.cpp)
target_include_directories(ai-deepstream-runtime PRIVATE
  ${GSTREAMER_INCLUDE_DIRS}
  ${JSON_GLIB_INCLUDE_DIRS}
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

add_library(ai_yolo_parser SHARED src/yolo_parser.cpp)
target_include_directories(ai_yolo_parser PRIVATE
  ${DEEPSTREAM_ROOT}/sources/includes
  /usr/local/cuda/include
)
target_compile_options(ai_yolo_parser PRIVATE -Wall -Wextra -Wpedantic)
set_target_properties(ai_yolo_parser PROPERTIES OUTPUT_NAME ai_yolo_parser)
install(TARGETS ai_yolo_parser LIBRARY DESTINATION lib)
