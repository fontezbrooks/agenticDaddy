---
paths:
  - "**/*.{tsx,jsx}"
  - "**/app.config.{ts,js}"
  - "**/{app,eas}.json"
---
# React Native and Expo security

> Extends [common/security.md](../common/security.md).

- The app bundle can be unpacked, so it is public. No private key, service-role key or signing secret in JavaScript, in `app.config` or in an `EXPO_PUBLIC_` variable. A public key (a Supabase anon key, Firebase config) is fine only where server rules such as row-level security guard the data.
- Tokens and secrets on the device go in `expo-secure-store`. Never in `AsyncStorage` or plain MMKV, and never in a store that is persisted to disk.
- Build secrets live in EAS environment variables, not in the repo.
- Validate deep-link params, push payloads and API replies before acting on them. Never open a protected screen or grant access on a link's say-so.
- HTTPS only.
- Ask for a device permission when the feature is used, say why, and handle a "no".
