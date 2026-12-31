FROM golang:1.26.10-bookworm AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY cmd ./cmd
COPY internal ./internal
COPY web ./web
COPY resources.go ./
COPY testdata/oncall_eval_scenarios.json ./testdata/
COPY docs/runbooks/relayim/*.md ./docs/runbooks/relayim/
COPY demo/knowledge/checkout_runbook*.md ./demo/knowledge/
RUN --mount=type=cache,id=watchops-go-build,target=/root/.cache/go-build \
    CGO_ENABLED=0 GOMAXPROCS=2 go build -p 2 -trimpath -ldflags="-s -w" -o /watchops ./cmd/server

FROM debian:bookworm-slim
WORKDIR /app
COPY --from=build /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
COPY --from=build /watchops /usr/local/bin/watchops
COPY configs/relayim-chat.json /app/configs/relayim-chat.json
COPY docs/runbooks/relayim /app/docs/runbooks/relayim
COPY docs/relayim-live-experiment.md /app/docs/relayim-live-experiment.md
RUN mkdir -p /app/var/investigations && chown -R 65532:65532 /app/var
USER 65532:65532
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/watchops"]
CMD ["-config", "/app/configs/relayim-chat.json"]
