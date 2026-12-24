const escapeHtml = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/**
 * Mark where a Chinese heading may wrap, so large type does not split a word such as 資訊 across lines.
 * Use with `word-break: keep-all; overflow-wrap: anywhere`. Other languages already wrap at spaces.
 */
export function wrapWords(text: string, lang: string): string {
	if (lang === "en") return escapeHtml(text);
	const segments = [...new Intl.Segmenter("zh-Hant", { granularity: "word" }).segment(text)];
	return segments.map(({ segment, isWordLike }, index) => (index > 0 && isWordLike ? "<wbr>" : "") + escapeHtml(segment)).join("");
}
