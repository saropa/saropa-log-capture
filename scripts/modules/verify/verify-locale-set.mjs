// @ts-check
/**
 * Ensures the expected set of locale files exists on disk.
 *
 * Both NLS (package.nls.<locale>.json) and l10n (l10n/bundle.l10n.<locale>.json)
 * locale sets must match the declared list exactly. A missing or unexpected
 * file is a failure — prevents silent locale drift when a file is deleted or
 * added without updating all gates.
 *
 * Run: node scripts/modules/verify/verify-locale-set.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..", "..", "..");

/**
 * Canonical locale list — the 10 translation locales this project supports.
 * Update this array when adding or removing a locale.
 */
const expectedLocales = [
	"de",
	"es",
	"fr",
	"it",
	"ja",
	"ko",
	"pt-br",
	"ru",
	"zh-cn",
	"zh-tw",
];

/** @type {string[]} */
const errors = [];

// --- NLS locale files ---
// Exclude the base English file (package.nls.json) — only locale variants
const nlsFiles = fs
	.readdirSync(root)
	.filter(
		(f) =>
			/^package\.nls\.[a-z]/.test(f) &&
			f.endsWith(".json") &&
			f !== "package.nls.json",
	);
const nlsLocales = nlsFiles.map((f) =>
	f.replace("package.nls.", "").replace(".json", ""),
);

for (const locale of expectedLocales) {
	if (!nlsLocales.includes(locale)) {
		errors.push(`  MISSING: package.nls.${locale}.json`);
	}
}
for (const locale of nlsLocales) {
	if (!expectedLocales.includes(locale)) {
		errors.push(`  UNEXPECTED: package.nls.${locale}.json`);
	}
}

// --- l10n bundle files ---
const l10nDir = path.join(root, "l10n");
const bundleFiles = fs
	.readdirSync(l10nDir)
	.filter(
		(f) =>
			f.startsWith("bundle.l10n.") &&
			f.endsWith(".json") &&
			f !== "bundle.l10n.json",
	);
const bundleLocales = bundleFiles.map((f) =>
	f.replace("bundle.l10n.", "").replace(".json", ""),
);

for (const locale of expectedLocales) {
	if (!bundleLocales.includes(locale)) {
		errors.push(`  MISSING: l10n/bundle.l10n.${locale}.json`);
	}
}
for (const locale of bundleLocales) {
	if (!expectedLocales.includes(locale)) {
		errors.push(`  UNEXPECTED: l10n/bundle.l10n.${locale}.json`);
	}
}

if (errors.length > 0) {
	console.error(
		`verify:locale-set — FAIL: ${errors.length} locale file(s) missing or unexpected\n`,
	);
	for (const e of errors) {
		console.error(e);
	}
	console.error(
		`\nExpected locales: ${expectedLocales.join(", ")}`,
	);
	console.error(
		"Update the expectedLocales array in verify-locale-set.mjs when adding or removing a locale.",
	);
	process.exit(1);
} else {
	console.log(
		`verify:locale-set — OK (${expectedLocales.length} locales, NLS + l10n bundles present)`,
	);
}
