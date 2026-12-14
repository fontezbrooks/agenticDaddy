---
paths:
  - "**/*.vue"
---
# Vue

> Extends [typescript/coding-style.md](../typescript/coding-style.md) and [common/coding-style.md](../common/coding-style.md). Written for Vue 3: read the `vue` version in `package.json` first.

- `<script setup lang="ts">` with the Composition API. No Options API in new code. Block order: script, template, `<style scoped>`. One component per file, named in PascalCase.
- `ref` is the default for state. `reactive` only for an object that changes as a group, and never reassigned whole.
- Never destructure a `reactive` object or a Pinia store plainly: use `toRefs` or `storeToRefs`, or reactivity is lost without an error.
- A `computed` getter is pure: no side effect, nothing asynchronous, no DOM access.
- `watch` takes a getter for one property (`watch(() => props.id, ...)`), not the whole reactive object. `watchEffect` stops tracking after its first `await`.
- Lifecycle hooks are registered synchronously in setup. Whatever `onMounted` starts (a timer, a listener, a subscription), `onUnmounted` stops.
- Read or measure the DOM only after `await nextTick()`.
- Props and emits are typed: `defineProps<Props>()`, `defineEmits<{ change: [id: number] }>()`. Two-way binding uses `defineModel` (Vue 3.4 and later).
- Every `v-for` has a `:key` that is a stable id from the data, never the index. Never `v-if` and `v-for` on the same element.
- A composable (`useThing`) accepts `MaybeRefOrGetter` inputs and reads them with `toValue`. One that uses lifecycle hooks or `inject` is called in setup, never conditionally.
- Pinia holds client state, and a server-cache library holds server data: never copy one into the other. In a query key, pass the ref itself, not `.value`.
- Routes load their components with a dynamic `import()`.
- Tests use Vitest and `@vue/test-utils`, through props, emitted events, slots and rendered output. `await` `trigger` and `setValue`. A new Pinia per test.
