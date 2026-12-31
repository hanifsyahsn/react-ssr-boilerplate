// AD-04 for a Git server without GitHub Actions: the same scripts of package.json as .github/workflows/, one after
// another (the browser tests and Docker are heavy, and the machine may be shared). A red one doesn't hide the next: all
// of them run, and the build is red at the end.
//
// The agent, set up once:
// - Linux with bash, git, curl, Docker, and the Node major of package.json ("engines"). Not a server that runs the app.
// - one executor: check:image uses a fixed port
// - as root, again after a Playwright update that asks for it: `npx playwright install-deps chromium webkit`
// The job: a multibranch pipeline that fetches the whole history (check:secrets refuses a shallow clone), with the
// credentials telegram-bot-token and telegram-chat-id (Secret text).

def check(String script) {
    catchError(buildResult: 'FAILURE', stageResult: 'FAILURE') {
        sh "npm run ${script}"
    }
}

pipeline {
    agent any

    options {
        timeout(time: 60, unit: 'MINUTES')
        // A newer push ends the older run, but every commit on the branches others build on or deploy from keeps its result
        disableConcurrentBuilds(abortPrevious: !(env.BRANCH_NAME in ['master', 'development', 'production']))
        buildDiscarder(logRotator(numToKeepStr: '50'))
    }

    // Weekly as well: a hole in a package or in the image becomes known without a change here
    triggers {
        cron(env.BRANCH_NAME in ['master', 'production'] ? 'H 2 * * 1' : '')
    }

    environment {
        CI = 'true'
    }

    stages {
        // Not in check(): without these nothing below says anything
        stage('install') {
            steps {
                sh '''
                    wanted=$(node -p 'require("./package.json").engines.node.replace(/[^0-9]/g, "")')
                    node -e 'process.exit(process.versions.node.split(".")[0] === process.argv[1] ? 0 : 1)' "$wanted" ||
                        { echo "This agent has Node $(node -v), the app runs on $wanted"; exit 1; }
                    npm ci --no-audit --no-fund
                '''
            }
        }
        stage('check') {
            steps {
                check('lint')
                check('format:check')
                check('typecheck')
                check('test:coverage')
                check('build')
                check('check:size')
            }
        }
        stage('e2e') {
            steps {
                catchError(buildResult: 'FAILURE', stageResult: 'FAILURE') {
                    sh 'npx playwright install chromium webkit'
                }
                check('test:e2e')
            }
            post {
                always {
                    // Every step of a failed test, to open with `npx playwright show-trace`
                    archiveArtifacts artifacts: 'test-results/**/*.zip', allowEmptyArchive: true
                }
            }
        }
        stage('image') {
            steps {
                check('check:image')
            }
        }
        stage('secrets') {
            steps {
                check('check:secrets')
            }
        }
        stage('audit') {
            steps {
                check('audit:prod')
                check('audit:all')
                check('audit:node')
                check('audit:image')
            }
        }
    }

    post {
        failure {
            withCredentials([
                string(credentialsId: 'telegram-bot-token', variable: 'TG_TOKEN'),
                string(credentialsId: 'telegram-chat-id', variable: 'TG_CHAT')
            ]) {
                // In single quotes: the shell fills these in, so Jenkins never writes the token into its log
                sh '''
                    curl -fsS -m 10 -o /dev/null "https://api.telegram.org/bot${TG_TOKEN}/sendMessage" \
                        --data-urlencode "chat_id=${TG_CHAT}" \
                        --data-urlencode "text=CI failed: ${JOB_NAME} #${BUILD_NUMBER} ${BUILD_URL}" ||
                        echo "The Telegram message was not sent"
                '''
            }
        }
    }
}
