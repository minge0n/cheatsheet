FROM rust:1-bookworm AS builder
WORKDIR /build
COPY Cargo.toml Cargo.lock ./
COPY backend ./backend
RUN cargo build --release -p cheatsheet-backend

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
COPY --from=builder /build/target/release/cheatsheet-backend /app/cheatsheet-backend
COPY skills /app/skills

EXPOSE 8080
CMD ["/app/cheatsheet-backend"]
