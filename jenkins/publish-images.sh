#!/bin/sh
set +x
set -eu

registry=${1:?Pass a registry hostname}
namespace=${REGISTRY_NAMESPACE:-}
case "$namespace" in
    *[!a-z0-9_-]*) namespace='' ;;
esac
if ! printf '%s\n' "$namespace" | grep -Eq '^[a-z0-9]+([_-][a-z0-9]+)*$'; then
    echo 'Set DOCKER_HUB_NAMESPACE to your lowercase Docker Hub username or organization.' >&2
    exit 1
fi
: "${SCALEPASS_IMAGE_TAG:?Missing build image tag}"
: "${REGISTRY_USERNAME:?Missing registry username}"
: "${REGISTRY_TOKEN:?Missing registry token}"

# Keep this login separate from the agent's normal Docker configuration.
DOCKER_CONFIG=$(mktemp -d)
export DOCKER_CONFIG
trap 'rm -rf -- "$DOCKER_CONFIG"' 0

printf '%s\n' "$REGISTRY_TOKEN" | docker login "$registry" --username "$REGISTRY_USERNAME" --password-stdin

for image in scalepass-api scalepass-web; do
    source="$image:$SCALEPASS_IMAGE_TAG"
    target="$registry/$namespace/$source"
    docker tag "$source" "$target"
    docker push "$target"
    printf 'Published %s\n' "$target"
done
