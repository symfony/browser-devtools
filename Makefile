.DEFAULT_GOAL := help
.PHONY: help install build safari-app test e2e lint audit check demo-php demo-cli demo-franken clean

BROWSERS := chrome firefox safari

## Browser to target: chrome, firefox or safari (default: all)
BROWSER ?=

## Port of the demo server
PORT ?= 8000

## make demo-franken: 1 for HTTPS, with a certificate browsers do not trust
TLS ?=

ifneq ($(filter-out 1,$(TLS)),)
$(error TLS must be 1 or empty)
endif

ifneq ($(BROWSER),)
ifeq ($(filter $(BROWSER),$(BROWSERS)),)
$(error BROWSER must be one of: $(BROWSERS))
endif
endif

BOLD  := \033[1m
GREEN := \033[32m
DIM   := \033[2m
RESET := \033[0m

help: ## Show this help
	@printf "$(BOLD)Symfony Dev Tools$(RESET)\n\n"
	@printf "$(BOLD)Usage:$(RESET)\n  make $(GREEN)<target>$(RESET) [BROWSER=$(subst $() ,|,$(BROWSERS))]\n\n"
	@printf "$(BOLD)Targets:$(RESET)\n"
	@awk 'BEGIN {FS = ":.*## "} /^[a-z0-9-]+:.*## / {printf "  $(GREEN)%-13s$(RESET) %s\n", $$1, $$2}' $(MAKEFILE_LIST)
	@printf "\n$(BOLD)Examples:$(RESET)\n"
	@printf "  make build                 $(DIM)# all browsers$(RESET)\n"
	@printf "  make build BROWSER=firefox $(DIM)# Firefox only$(RESET)\n"
	@printf "  make demo-php PORT=8001    $(DIM)# demo on another port$(RESET)\n"
	@printf "  make demo-franken TLS=1    $(DIM)# FrankenPHP demo over HTTPS$(RESET)\n"

install: ## Install the development dependencies (Node.js >= 24.2)
	@node -e 'const [M, m] = process.versions.node.split(".").map(Number); if (M < 24 || (M === 24 && m < 2)) { console.error(`Node.js >= 24.2 required, found $${process.versions.node}`); process.exit(1) }'
	npm ci

build: ## Build dist/<browser>
	@node scripts/build.js $(BROWSER)

# Signed for this Mac only (ad hoc): enough to run it locally, not to ship it.
safari-app: ## Build the Safari app into dist/xcode (macOS, Xcode 27)
	@node scripts/build.js safari > /dev/null
	@xcodebuild -quiet -project "platforms/safari-app/Symfony Dev Tools.xcodeproj" -scheme "Symfony Dev Tools" \
		-configuration Release -destination 'generic/platform=macOS' -derivedDataPath dist/xcode \
		CODE_SIGN_IDENTITY=- CODE_SIGN_STYLE=Manual DEVELOPMENT_TEAM= \
		MARKETING_VERSION=$$(node -p 'require("./package.json").version') > dist/xcode.log 2>&1 \
		|| { cat dist/xcode.log; exit 1; }
	@printf "Built $(GREEN)dist/xcode/Build/Products/Release/Symfony Dev Tools.app$(RESET)\n"

test: ## Run the unit tests
	@node --test tests/unit/

e2e: ## Run the end-to-end tests in Chromium against the demo
	@node scripts/build.js chrome > /dev/null
	@npx --no-install playwright test

# No web-ext lint: addons-linter parses HTML with cheerio, which still depends
# on a vulnerable domutils (GHSA-42h4-gpjh-8xhf), and forcing domutils 4 breaks
# it. Firefox validates the package on install and AMO runs the same linter on
# submission. Bring web-ext back once cheerio moves to domutils 4.
lint: ## Check code style, type-check the sources, build every package
	@npx --no-install biome check --error-on-warnings .
	@npx --no-install tsc -p jsconfig.json
	@node scripts/build.js > /dev/null

audit: ## Check the dependencies for known vulnerabilities
	@npm audit --audit-level=low
	@composer audit --working-dir=demo --locked --abandoned=fail

check: test lint audit ## Run every check

demo-php: ## Serve the demo with the PHP built-in server (PHP >= 8.4, Composer)
	@composer install --working-dir=demo --no-interaction --quiet
	@printf "Demo on $(GREEN)http://127.0.0.1:$(PORT)/$(RESET)\n"
	@php -S 127.0.0.1:$(PORT) -t demo/public

# HTTPS once the local CA is installed (symfony server:ca:install), HTTP otherwise.
demo-cli: ## Serve the demo with the Symfony CLI (PHP-FPM)
	@composer install --working-dir=demo --no-interaction --quiet
	@symfony server:start --dir=demo --port=$(PORT)

# Symfony Docker (https://github.com/dunglas/symfony-docker): FrankenPHP in
# worker mode, with hot reload, over plain HTTP. With TLS=1, over HTTPS with a
# certificate from Caddy's own local authority (its HTTP port then redirects to
# port 443: use HTTPS). Compose publishes both ports: the spare one is PORT + 1.
FRANKEN_SPARE_PORT = $(shell expr $(PORT) + 1)
ifeq ($(TLS),1)
FRANKEN_URL = https://localhost:$(PORT)/
FRANKEN_ENV = HTTPS_PORT=$(PORT) HTTP3_PORT=$(PORT) HTTP_PORT=$(FRANKEN_SPARE_PORT)
else
FRANKEN_URL = http://localhost:$(PORT)/
FRANKEN_ENV = SERVER_NAME=http://localhost DEFAULT_URI=$(FRANKEN_URL) HTTP_PORT=$(PORT) \
	HTTPS_PORT=$(FRANKEN_SPARE_PORT) HTTP3_PORT=$(FRANKEN_SPARE_PORT)
endif

demo-franken: ## Serve the demo with FrankenPHP in Docker (Symfony Docker)
	@printf "Demo on $(GREEN)$(FRANKEN_URL)$(RESET)\n"
	@cd demo && COMPOSE_PROJECT_NAME=browser-devtools-demo IMAGES_PREFIX=browser-devtools-demo- \
		$(FRANKEN_ENV) docker compose up --build

clean: ## Remove dist/ and the demo cache
	@rm -rf dist demo/var
	@echo "Removed dist/ and demo/var/"
