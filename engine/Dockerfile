# Moteur Bostream : compilation, puis une image légère avec rclone (copie vers une seedbox, facultative).
FROM rust:1-bookworm AS build
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY src ./src
RUN mkdir examples && cargo build --release

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates rclone && rm -rf /var/lib/apt/lists/* \
 && useradd -m -u 10001 bostream && mkdir -p /downloads /state && chown bostream /downloads /state
COPY --from=build /src/target/release/bostream-engine /usr/local/bin/bostream-engine
USER bostream
ENV HOST=0.0.0.0 PORT=4300 SAVE_DIR=/downloads STATE_DIR=/state
VOLUME ["/downloads", "/state"]
EXPOSE 4300
HEALTHCHECK --interval=60s --timeout=5s CMD ["bostream-engine", "--health"]
CMD ["bostream-engine"]
