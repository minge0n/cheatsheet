# syntax=docker/dockerfile:1
FROM rust:1-bookworm AS builder
WORKDIR /build
COPY Cargo.toml Cargo.lock ./
COPY backend ./backend
RUN --mount=type=cache,id=cheatsheet-cargo-registry,target=/usr/local/cargo/registry \
    --mount=type=cache,id=cheatsheet-cargo-git,target=/usr/local/cargo/git \
    --mount=type=cache,id=cheatsheet-cargo-target,target=/build/target \
    cargo build --release -p cheatsheet-backend \
    && cp /build/target/release/cheatsheet-backend /usr/local/bin/cheatsheet-backend

FROM debian:bookworm-slim
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
       bash \
       ca-certificates \
       curl \
       poppler-utils \
    && rm -rf /var/lib/apt/lists/*
RUN curl -fsSL https://claude.ai/install.sh | bash
ENV PATH="/root/.local/bin:${PATH}"
RUN claude --version

WORKDIR /app
COPY --from=builder /usr/local/bin/cheatsheet-backend /app/cheatsheet-backend
COPY skills /app/skills

EXPOSE 8080
CMD ["/app/cheatsheet-backend"]
