pipeline {
    agent any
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
