# The « Dictée de séance » speech worker: whisper.cpp's own HTTP server, built from a pinned tag.
#
# ⚠️ Built ON THE SERVER by build-local-images.sh (never pushed to the registry), and only when this folder changed.
# Compiling C++ on the box that serves the cabinets is why the compile runs at the lowest priority on two cores, and
# why the deploy gives it a time limit and only warns when it fails: dictation is optional, the cabinets are not.
#
# ⚠️ ffmpeg is not optional: browsers record webm/opus (Chrome, Edge, WebView2, Android) or mp4/aac (Safari, iOS),
# and whisper.cpp reads 16 kHz WAV. `--convert` hands every upload to ffmpeg first.
#
# ⚠️ GGML_NATIVE=OFF + an explicit AVX2 baseline: a native build targets the CI runner's CPU and can die with
# « illegal instruction » on the VPS. Every x86 server CPU of the last decade has AVX2/FMA/F16C.

ARG WHISPER_CPP_VERSION=v1.9.5

FROM debian:bookworm-slim AS build
RUN apt-get update \
 && apt-get install -y --no-install-recommends build-essential cmake git ca-certificates \
 && rm -rf /var/lib/apt/lists/*
ARG WHISPER_CPP_VERSION
RUN git clone --depth 1 --branch "${WHISPER_CPP_VERSION}" https://github.com/ggml-org/whisper.cpp /src
WORKDIR /src
RUN cmake -B build -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=OFF \
      -DWHISPER_BUILD_TESTS=OFF -DWHISPER_BUILD_EXAMPLES=ON \
      -DGGML_NATIVE=OFF -DGGML_AVX=ON -DGGML_AVX2=ON -DGGML_FMA=ON -DGGML_F16C=ON \
 && nice -n 19 cmake --build build --config Release -j2 --target whisper-server

FROM debian:bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg libgomp1 curl ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --system --uid 1654 --home-dir /nonexistent --shell /usr/sbin/nologin speech
COPY --from=build /src/build/bin/whisper-server /usr/local/bin/whisper-server
# --convert writes its temporary WAV next to the working directory; give the unprivileged user one it owns.
WORKDIR /tmp/speech
RUN chown speech /tmp/speech
USER speech
EXPOSE 8080
ENTRYPOINT ["whisper-server"]
