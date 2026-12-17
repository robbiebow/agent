# agent-models Extension Updates

## Rewrite: Neuralwatt-only, flex-first, Inkling for well-defined coding

`/agent-models` no longer considers Anthropic or OpenRouter. Selection is
filtered to `provider === "neuralwatt"` in `isEligibleForChat`, so a frontier
Claude in the catalogue can never win a preference or fallback. Non-Neuralwatt
agent pins are reported as unavailable and replaced; exact non-Neuralwatt
`enabledModels` entries are pruned.

Policy changes:

- Flex variants are preferred over their standard twins (`-flex` tie-break),
  and standard Neuralwatt entries are pruned from `enabledModels` while a flex
  twin exists.
- `builder` now leads with `neuralwatt/inkling-2-mini`. It is cheaper than the
  Qwen tier and better at small, well-defined coding tasks such as writing
  discrete code to pass pre-written tests. The quality table ranks Inkling above
  Qwen for fallback selection too.
- Gates, reviewer, and planner lead with `nw-large-flex` (the large-tier
  tracking alias) at medium thinking; tester and refiner stay on
  `nw-large-flex` at low; scout and worker stay on `nw-flash-flex`.
- Anthropic/OpenRouter provider ranking, frontier-quality rules, and the
  provider tie-breaks were removed.
- The command warns when Neuralwatt is not authenticated instead of silently
  falling back to another provider.

Also fixed `tsconfig.json`, whose `@earendil-works/*` path still pointed at the
1.5.2 install and broke `npm run typecheck`.

Tests: 81 passing (`npm test`), typecheck clean.

---

## Fix: detached `getProviderAuthStatus` crashed the command

`/agent-models` passed `ctx.modelRegistry.getProviderAuthStatus` around as a bare
function. `ModelRegistry` keeps its state on `this`, so the call threw
`Cannot read properties of undefined (reading 'runtime')` before any review ran.

Auth discovery now goes through `authProviderIdsFromRegistry(providers, registry)`,
which invokes the method on the registry. A regression test uses a receiver-bound
mock so a detached reference fails the suite.

## Summary of Changes

Updated the agent-models extension to be **auth-aware**, filtering model selections based on logged-in providers while maintaining intelligent fallbacks and flex variant preferences.

## Key Features

### 1. Auth-Aware Model Selection ✅
- **Added `authProviderIds()` function** to check which providers have configured authentication
- Models are now filtered to only include those from logged-in providers
- Extension checks auth status via `ctx.modelRegistry.getProviderAuthStatus()`
- Warns users when no providers are authenticated

### 2. Flex Variant Preference ✅
- Maintains preference for `-flex` variants from Neuralwatt (same model, lower cost, slightly slower)
- All delivery/recon agents default to flex variants: `nw-{small,flash,large}-flex`
- Standard twins are pruned from `enabledModels` when flex variant exists

### 3. Reasoning Model Selection ✅
Enhanced role policies with reasoning requirements:

| Role | Reasoning | Rationale |
|------|-----------|-----------|
| **milestone-gate** | Required | Final quality gate needs frontier reasoning |
| **reviewer** | Required | Code review requires deep understanding |
| **planner** | Required | Strategic planning needs reasoning + deep context (200K+) |
| **builder** | Optional | Implementation benefits from reasoning but adapts |
| **tester** | Optional | Test design benefits from reasoning coverage |
| **refiner** | Optional | Refactoring benefits from reasoning for abstractions |
| **scout** | Optional | Read-only recon, long context preferred |
| **worker** | Optional | General tasks, adapts to available models |

### 4. Enhanced Fallbacks
- Added Claude Sonnet fallbacks for builder, tester, and refiner roles
- Added nw-small-flex fallback for scout and worker roles
- Policies adapt gracefully when preferred providers aren't available

## Technical Changes

### New Functions
```typescript
export type GetProviderAuthStatusFn = (provider: string) => { configured: boolean };

export function authProviderIds(
  providers: readonly string[],
  getAuthStatus?: GetProviderAuthStatusFn,
): string[]
```

### Updated Signatures
```typescript
// selectModel now accepts auth options
export function selectModel(
  policy: RolePolicy,
  models: readonly ModelInfo[],
  options?: { authedProviders?: Set<string> },
): ModelInfo | undefined

// planAgentAssignments checks auth providers
export function planAgentAssignments(
  agents: readonly AgentFile[],
  models: readonly ModelInfo[],
  policies: Record<string, RolePolicy> = ROLE_POLICIES,
  availableProviders?: Set<string>,
): Assignment[]

// isPresent respects auth providers
function isPresent(
  agentModel: string | undefined,
  models: readonly ModelInfo[],
  availableProviders?: Set<string>,
): boolean
```

### Updated Policies
- Added `minContextWindow: 200_000` for planner (deep context requirement)
- Added `requiresReasoning: true` for milestone-gate, reviewer, planner
- Added `requiresReasoning: false` explicitly for delivery/recon roles
- Enhanced rationale text for all roles

## Behavior Examples

### Example 1: Only Neuralwatt Logged In
```
Provider status: neuralwatt ✓, anthropic ✗, openrouter ✗

Assignments:
- milestone-gate: neuralwatt/nw-large-flex (best quality available)
- reviewer: neuralwatt/nw-large-flex
- planner: neuralwatt/kimi-k3.1-pro-flex (reasoning + context)
- builder: neuralwatt/nw-small-flex
- tester: neuralwatt/nw-large-flex
- refiner: neuralwatt/nw-large-flex
- scout: neuralwatt/nw-flash-flex
- worker: neuralwatt/nw-flash-flex
```

### Example 2: Anthropic + OpenRouter Logged In
```
Provider status: neuralwatt ✗, anthropic ✓, openrouter ✓

Assignments:
- milestone-gate: anthropic/claude-opus-5.5 (frontier quality, direct)
- reviewer: anthropic/claude-sonnet-5.5 (direct before resale)
- planner: anthropic/claude-sonnet-5.5 (best reasoning available)
- builder: anthropic/claude-sonnet-5.5
- tester: anthropic/claude-sonnet-5.5
- refiner: anthropic/claude-sonnet-5.5
- scout: openrouter/... (best available long-context)
- worker: openrouter/... (best available)
```

### Example 3: All Providers Logged In
```
Provider status: neuralwatt ✓, anthropic ✓, openrouter ✓

Assignments (optimal):
- milestone-gate: anthropic/claude-opus-5.5
- reviewer: anthropic/claude-sonnet-5.5
- planner: neuralwatt/kimi-k3.1-pro-flex
- builder: neuralwatt/nw-small-flex
- tester: neuralwatt/nw-large-flex
- refiner: neuralwatt/nw-large-flex
- scout: neuralwatt/nw-flash-flex
- worker: neuralwatt/nw-flash-flex
```

## Testing

All 82 unit tests pass, including new tests for:
- `authProviderIds()` function
- Auth-aware model selection
- Empty auth set handling
- Provider filtering in `selectModel()`
- Provider availability checks in `planAgentAssignments()`
- Unavailable provider detection

## Migration

**No breaking changes** - existing installations continue to work. The extension now:
1. Automatically checks auth status
2. Filters models to logged-in providers
3. Warns when no providers are authenticated
4. Falls back gracefully within available providers

To see the new behavior:
```bash
/auth                    # Check which providers are logged in
/agent-models review     # See assignments based on available providers
/agent-models apply      # Apply assignments
```

## Files Modified
- `index.ts` - Core implementation with auth checking
- `index.test.ts` - Tests already existed for auth features
- `README.md` - Updated documentation and policy description
- `CHANGELOG.md` - This summary (new file)
