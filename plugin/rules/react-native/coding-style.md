---
paths:
  - "**/*.{tsx,jsx}"
  - "**/app.config.{ts,js}"
  - "**/{app,eas}.json"
---
# React Native and Expo

> Extends [react/coding-style.md](../react/coding-style.md), [typescript/coding-style.md](../typescript/coding-style.md) and [common/coding-style.md](../common/coding-style.md).

- First read the Expo SDK version (`expo` in `package.json`). Add a package that has native code with `expo install <package>`, run through the project's package runner, so its version matches the SDK. Never pick that version by hand.
- Expo SDK 55 and later run only on the New Architecture; SDK 54 is the last that can turn it off. Before adding a native library, check that it supports the New Architecture.
- There is no DOM: no `div`, `window`, `document`, `localStorage` or CSS file. Text is always inside `<Text>`.
- Expo Router: a file under `app/` is a route and stays thin. It reads params, calls hooks and renders a screen component that lives outside `app/`. Navigate with `Link` and `router`.
- One styling system per project, the one it has (StyleSheet or NativeWind). `StyleSheet.create` sits at module scope; no style object is built inline in a list row. Colors, spacing and font sizes come from the theme.
- A list that can outgrow the screen is a `FlatList`, `SectionList` or FlashList with a stable `keyExtractor`. Never `.map()` inside a `ScrollView`.
- Insets come from `react-native-safe-area-context`. No hard-coded status-bar or notch offset.
- A small platform difference uses `Platform.select`. A large one gets `.ios.tsx` and `.android.tsx` files.
- Images go through `expo-image`, sized for where they show. Animation runs on Reanimated, not the JS-driven `Animated`.
- A screen that loads data shows loading, error and empty states.
- Every touchable has an `accessibilityRole` and a label: visible text or `accessibilityLabel`, always for an icon-only button. Touch targets are at least 44 by 44 points (`hitSlop` on small ones). No fixed height that clips scaled text.
- A change to native config (`app.json`, `app.config.*`, a config plugin, a new native module) needs a new development build. Say so: a JavaScript reload does not show it.
