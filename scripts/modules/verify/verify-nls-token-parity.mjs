// @ts-check
/**
 * Checks that locale NLS values preserve tokens from the English source:
 * - backtick code spans (`...`)
 * - brand names that must not be translated (GitHub Copilot Chat, VS Code, etc.)
 *
 * This catches stale translations where the English value changed but the
 * locale file was not updated to match the new inline tokens.
 *
 * Run: node scripts/modules/verify/verify-nls-token-parity.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..", "..", "..");

/** Brand strings that must appear in locale values when present in English. */
const brands = [
	"GitHub Copilot Chat",
	"VS Code",
	"Saropa",
	"Saropa Log Capture",
	"Flutter",
	"Dart",
	"Logcat",
	"Marketplace",
	"Drift Advisor",
];

/** Extract backtick code spans from a string. */
function codeSpans(text) {
	const spans = [];
	const re = /`([^`]+)`/g;
	let m;
	while ((m = re.exec(text)) !== null) {
		spans.push(m[1]);
	}
	return spans;
}

// Load the English source as the reference
const enPath = path.join(root, "package.nls.json");
const en = JSON.parse(fs.readFileSync(enPath, "utf8"));

// Discover locale NLS files
const nlsFiles = fs.readdirSync(root).filter(
	(f) => /^package\.nls\.[a-z]/.test(f) && f.endsWith(".json"),
);

if (nlsFiles.length === 0) {
	console.error("ERROR: No locale package.nls.*.json files found.");
	process.exit(1);
}

/** @type {string[]} */
const errors = [];

for (const nlsFile of nlsFiles) {
	const locale = JSON.parse(
		fs.readFileSync(path.join(root, nlsFile), "utf8"),
	);
	for (const [key, enValue] of Object.entries(en)) {
		const localeValue = locale[key];
		// Skip keys not present in this locale (verify-nls.js catches that)
		if (localeValue === undefined) {
			continue;
		}

		// Check backtick code spans: each span in English must appear in locale
		const enSpans = codeSpans(/** @type {string} */ (enValue));
		for (const span of enSpans) {
			if (!/** @type {string} */ (localeValue).includes(span)) {
				errors.push(
					`  ${nlsFile} → ${key}: missing code span \`${span}\``,
				);
			}
		}

		// Check brand names: if English contains a brand, the locale must too
		for (const brand of brands) {
			if (
				/** @type {string} */ (enValue).includes(brand) &&
				!/** @type {string} */ (localeValue).includes(brand)
			) {
				errors.push(
					`  ${nlsFile} → ${key}: missing brand name "${brand}"`,
				);
			}
		}
	}
}

if (errors.length > 0) {
	// Warn-only: pre-existing translation gaps should not block the build.
	// Promote to process.exit(1) once all locale NLS values are translation-current.
	console.warn(
		`verify:nls-token-parity — WARN: ${errors.length} token parity issue(s)\n`,
	);
	for (const e of errors) {
		console.warn(e);
	}
	console.warn(
		"\nLocale values should preserve code spans and brand names from the English source.",
	);
} else {
	console.log(
		`verify:nls-token-parity — OK (${nlsFiles.length} locale file(s), ${Object.keys(en).length} keys checked)`,
	);
}
