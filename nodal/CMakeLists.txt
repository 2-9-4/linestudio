cmake_minimum_required(VERSION 3.20)
project(shade_nodal VERSION 2.0.0 LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
set(CMAKE_EXPORT_COMPILE_COMMANDS ON)

option(SHADE_BUILD_TESTS "Build Shade native tests" ON)
option(SHADE_BUILD_BENCHMARKS "Build Shade scheduler benchmark" ON)
option(SHADE_ENABLE_WERROR "Treat compiler warnings as errors" OFF)
option(SHADE_WASM_THREADS "Build the Emscripten target with pthreads" OFF)
option(SHADE_GEOMETRY_BACKENDS "Use pinned Clipper2, Earcut, and Manifold backends" ON)
option(SHADE_CGAL_ACCELERATION "Use CGAL for native Voronoi subdivision acceleration" ON)

# Thread feature flags must reach every object file that can be linked into the
# shared-memory WASM binary, including third-party static libraries.
if(EMSCRIPTEN AND SHADE_WASM_THREADS)
  add_compile_options("-pthread")
endif()

find_package(Threads REQUIRED)
find_package(nlohmann_json 3.11 QUIET)
if(SHADE_CGAL_ACCELERATION AND NOT EMSCRIPTEN)
  find_package(CGAL QUIET)
endif()
if(NOT nlohmann_json_FOUND)
  include(FetchContent)
  FetchContent_Declare(nlohmann_json
    GIT_REPOSITORY https://github.com/nlohmann/json.git
    GIT_TAG v3.11.3
    GIT_SHALLOW TRUE
  )
  FetchContent_MakeAvailable(nlohmann_json)
endif()

if(SHADE_GEOMETRY_BACKENDS)
  include(FetchContent)

  set(CLIPPER2_EXAMPLES OFF CACHE BOOL "" FORCE)
  set(CLIPPER2_TESTS OFF CACHE BOOL "" FORCE)
  set(CLIPPER2_UTILS OFF CACHE BOOL "" FORCE)
  set(CLIPPER2_USINGZ OFF CACHE STRING "" FORCE)
  FetchContent_Declare(clipper2
    GIT_REPOSITORY https://github.com/AngusJohnson/Clipper2.git
    GIT_TAG 21ebba05db8894f0c7217ad35ea518080f324946
    GIT_SHALLOW TRUE
    SOURCE_SUBDIR CPP
  )
  FetchContent_MakeAvailable(clipper2)

  # Earcut's upstream CMake project also fetches its benchmark fixtures even
  # when tests are disabled. Populate only the pinned header source instead.
  FetchContent_Declare(earcut_hpp_source
    GIT_REPOSITORY https://github.com/mapbox/earcut.hpp.git
    GIT_TAG c68c8835ccff2b7532d31d8fa8dfcf398f629498
    GIT_SHALLOW TRUE
  )
  FetchContent_GetProperties(earcut_hpp_source)
  if(NOT earcut_hpp_source_POPULATED)
    FetchContent_Populate(earcut_hpp_source)
  endif()
  add_library(shade_earcut INTERFACE)
  target_include_directories(shade_earcut INTERFACE ${earcut_hpp_source_SOURCE_DIR}/include)

  # Manifold's own task parallelism stays disabled. Shade owns the only work
  # pool, avoiding nested pools in both native and pthread-enabled WASM builds.
  set(MANIFOLD_PAR OFF CACHE BOOL "" FORCE)
  set(MANIFOLD_TEST OFF CACHE BOOL "" FORCE)
  set(MANIFOLD_PYBIND OFF CACHE BOOL "" FORCE)
  set(MANIFOLD_CBIND OFF CACHE BOOL "" FORCE)
  set(MANIFOLD_JSBIND OFF CACHE BOOL "" FORCE)
  set(MANIFOLD_CROSS_SECTION OFF CACHE BOOL "" FORCE)
  set(BUILD_SHARED_LIBS OFF CACHE BOOL "" FORCE)
  FetchContent_Declare(manifold
    GIT_REPOSITORY https://github.com/elalish/manifold.git
    GIT_TAG 11235e6b8ebea2dbed8aec4285685aafd3d95667
    GIT_SHALLOW TRUE
  )
  FetchContent_MakeAvailable(manifold)
endif()

add_library(shade_core
  core/src/catalog.cpp
  core/src/geometry.cpp
  core/src/graph.cpp
  core/src/nodes.cpp
  core/src/png.cpp
  core/src/runtime.cpp
  core/src/svg.cpp
)
target_include_directories(shade_core PUBLIC core/include)
target_link_libraries(shade_core PUBLIC Threads::Threads nlohmann_json::nlohmann_json)
if(CGAL_FOUND)
  add_library(shade_cgal core/src/delaunay.cpp)
  target_include_directories(shade_cgal PUBLIC core/include)
  target_link_libraries(shade_cgal PRIVATE CGAL::CGAL)
  target_link_libraries(shade_core PRIVATE shade_cgal)
  target_compile_definitions(shade_core PRIVATE SHADE_HAS_CGAL=1)
endif()
if(SHADE_GEOMETRY_BACKENDS)
  target_link_libraries(shade_core PUBLIC Clipper2 shade_earcut manifold::manifold)
  target_compile_definitions(shade_core PUBLIC
    SHADE_HAS_CLIPPER2=1 SHADE_HAS_EARCUT=1 SHADE_HAS_MANIFOLD=1)
endif()
target_compile_options(shade_core PRIVATE
  $<$<CXX_COMPILER_ID:GNU,Clang>:-Wall;-Wextra;-Wpedantic>
)
if(SHADE_ENABLE_WERROR)
  target_compile_options(shade_core PRIVATE
    $<$<CXX_COMPILER_ID:GNU,Clang>:-Werror>
  )
endif()

add_executable(shade cli/main.cpp)
target_link_libraries(shade PRIVATE shade_core)

if(EMSCRIPTEN)
  add_executable(shade_wasm core/src/wasm_api.cpp)
  target_link_libraries(shade_wasm PRIVATE shade_core)
  set_target_properties(shade_wasm PROPERTIES SUFFIX ".mjs")
  target_link_options(shade_wasm PRIVATE
    "-sMODULARIZE=1"
    "-sEXPORT_ES6=1"
    "-sENVIRONMENT=worker"
    "-sALLOW_MEMORY_GROWTH=1"
    "-sEXPORTED_FUNCTIONS=['_malloc','_free','_shade_create','_shade_destroy','_shade_command','_shade_read_event','_shade_event_data']"
    "-sEXPORTED_RUNTIME_METHODS=['UTF8ToString','stringToNewUTF8']"
  )
  if(SHADE_WASM_THREADS)
    target_compile_options(shade_core PUBLIC "-pthread")
    target_compile_options(shade_wasm PRIVATE "-pthread")
    target_link_options(shade_wasm PRIVATE
      "-pthread"
      "-sPTHREAD_POOL_SIZE=Math.min(8,Math.max(1,navigator.hardwareConcurrency-1))"
    )
  else()
    target_compile_definitions(shade_core PUBLIC SHADE_SINGLE_THREADED_WASM=1)
  endif()
endif()

if(SHADE_BUILD_TESTS)
  enable_testing()
  add_executable(shade_core_tests tests/core_tests.cpp)
  target_link_libraries(shade_core_tests PRIVATE shade_core)
  add_test(NAME shade_core_tests COMMAND shade_core_tests)
endif()

if(SHADE_BUILD_BENCHMARKS AND NOT EMSCRIPTEN)
  add_executable(shade_benchmark bench/benchmark.cpp)
  target_link_libraries(shade_benchmark PRIVATE shade_core)
endif()
