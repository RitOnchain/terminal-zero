# Terminal Zero in a container. The Rattle build makes one static x86-64 Linux executable
# with no libc, so the image holds that file and nothing else.
#
#   bazel build //crates/server:terminal_zero
#   mkdir -p build && cp -L bazel-bin/crates/server/terminal_zero build/terminal-zero
#   docker build -t terminal-zero .
#   docker run --rm -p 127.0.0.1:8080:8080 -v tz-data:/data terminal-zero   # then open http://localhost:8080
FROM scratch
COPY build/terminal-zero /terminal-zero
ENV TERMINAL_ZERO_HOST=0.0.0.0 TERMINAL_ZERO_PORT=8080 TERMINAL_ZERO_STATE=/data/state.json
EXPOSE 8080
ENTRYPOINT ["/terminal-zero"]
