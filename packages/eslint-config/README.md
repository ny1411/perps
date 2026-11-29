# `@repo/eslint-config`

Internal shared ESLint 10 flat configurations (`package.json` exports):

- `./base` (`base.js`): `@eslint/js`, `eslint-config-prettier`, `eslint-plugin-turbo`, `eslint-plugin-only-warn`, `@babel/eslint-parser` + `@babel/preset-typescript`.
- `./next-js` (`next.js`): base config + `@next/eslint-plugin-next` and React/hooks rules.
- `./react-internal` (`react-internal.js`): base config + React/hooks rules for React packages.
