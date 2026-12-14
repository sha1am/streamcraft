FROM node:22-bookworm-slim AS frontend-build
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM rust:1-bookworm AS backend-build
WORKDIR /app
COPY backend/Cargo.toml backend/Cargo.lock ./backend/
COPY backend/src/ ./backend/src/
RUN cargo build --locked --release --manifest-path backend/Cargo.toml

FROM debian:bookworm-slim AS runtime
RUN apt-get update \
    && apt-get install --yes --no-install-recommends ca-certificates poppler-utils \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app/backend
COPY --from=backend-build /app/backend/target/release/streamcraft-api /usr/local/bin/streamcraft-api
COPY --from=frontend-build /app/frontend/dist /app/frontend/dist
ENV STREAMCRAFT_API_PORT=10000
EXPOSE 10000
CMD ["/usr/local/bin/streamcraft-api"]
