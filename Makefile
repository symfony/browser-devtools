.DEFAULT_GOAL := help
.PHONY: help install build test lint audit check clean

BROWSERS := chrome firefox safari

## Browser to target: chrome, firefox or safari (default: all)
BROWSER ?=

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

install: ## Install the development dependencies (Node.js >= 24.2)
	@node -e 'const [M, m] = process.versions.node.split(".").map(Number); if (M < 24 || (M === 24 && m < 2)) { console.error(`Node.js >= 24.2 required, found $${process.versions.node}`); process.exit(1) }'
	npm ci

build: ## Build dist/<browser>
	@node scripts/build.js $(BROWSER)

test: ## Run the unit tests
	@node --test tests/unit/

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

check: test lint audit ## Run every check

clean: ## Remove dist/
	@rm -rf dist
	@echo "Removed dist/"
