// lint-staged: runs on the staged files only (see .husky/pre-commit).
// Arrays run in order on the same files: ESLint fixes first, then Prettier formats.
// The two globs don't overlap, so they can safely run concurrently.
const code = "*.{js,cjs,mjs,jsx,ts,cts,mts,tsx}";

export default {
  [code]: ["eslint --fix --max-warnings=0 --no-warn-ignored", "prettier --write"],
  [`!(${code})`]: "prettier --write --ignore-unknown",
};
