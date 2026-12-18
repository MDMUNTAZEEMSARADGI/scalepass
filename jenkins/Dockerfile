FROM docker:cli AS docker
FROM jenkins/jenkins:lts-jdk21

USER root
COPY --from=docker /usr/local/bin/docker /usr/local/bin/docker
COPY --from=docker /usr/local/libexec/docker/cli-plugins/ /usr/local/libexec/docker/cli-plugins/
USER jenkins
RUN jenkins-plugin-cli --plugins workflow-aggregator git credentials-binding
