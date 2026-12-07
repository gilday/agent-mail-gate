image := "agent-mail-gate"

verify:
    npm run verify

# Build for the local machine to smoke-test the Dockerfile. Releases are built by CI.
image:
    docker build -t {{image}}:dev .
