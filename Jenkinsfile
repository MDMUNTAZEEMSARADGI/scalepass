pipeline {
    agent any
    parameters {
        booleanParam(name: 'PUBLISH_IMAGES', defaultValue: false, description: 'Push both verified images to Docker Hub.')
        string(name: 'DOCKER_HUB_NAMESPACE', defaultValue: '', trim: true, description: 'Docker Hub username or organization that owns the image repositories.')
    }
    options {
        skipDefaultCheckout()
        disableConcurrentBuilds()
        timeout(time: 20, unit: 'MINUTES')
    }
    environment {
        COMPOSE_FILE = 'compose.yaml:jenkins/compose.ci.yaml'
    }
    stages {
        stage('Checkout') {
            steps {
                checkout scm
                script {
                    def buildId = env.BUILD_TAG.toLowerCase().replaceAll('[^a-z0-9_-]', '-')
                    env.COMPOSE_PROJECT_NAME = "scalepass-ci-${buildId}"
                    env.SCALEPASS_IMAGE_TAG = "ci-${buildId}"
                }
            }
        }
        stage('Test') {
            steps {
                sh 'docker compose run --build --rm -T test'
            }
        }
        stage('Build images') {
            steps {
                sh 'docker compose --profile app build api web'
            }
        }
        stage('Smoke test') {
            steps {
                sh 'docker compose --profile app up -d --wait --no-build web'
                sh 'docker compose run --rm -T --no-deps test node jenkins/smoke.mjs'
            }
        }
        stage('Publish images') {
            when {
                expression { params.PUBLISH_IMAGES }
            }
            steps {
                withEnv(["REGISTRY_NAMESPACE=${params.DOCKER_HUB_NAMESPACE}"]) {
                    withCredentials([usernamePassword(
                        credentialsId: 'scalepass-dockerhub',
                        usernameVariable: 'REGISTRY_USERNAME',
                        passwordVariable: 'REGISTRY_TOKEN'
                    )]) {
                        sh 'sh jenkins/publish-images.sh docker.io'
                    }
                }
            }
        }
    }
    post {
        always {
            script {
                if (env.COMPOSE_PROJECT_NAME?.startsWith('scalepass-ci-')) {
                    if (currentBuild.currentResult != 'SUCCESS') {
                        sh script: 'docker compose --profile app --profile ci logs --tail 50', returnStatus: true
                    }
                    sh 'docker compose --profile app --profile ci down --volumes'
                }
            }
        }
        success {
            echo "Images ready locally: scalepass-api:${env.SCALEPASS_IMAGE_TAG} and scalepass-web:${env.SCALEPASS_IMAGE_TAG}"
        }
    }
}
