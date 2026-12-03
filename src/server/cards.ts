/**
 * The Card catalog: the only kinds of Card that exist, with the exact fields each may carry. A Bot asks for a Card
 * through a tool, but what is stored and shown is whatever passes `validateFields`, so a Bot cannot send markup,
 * scripts, extra fields or a type that is not listed. Everything is plain text; the app draws it as text, never as HTML.
 */

export type CardType = "choice";
export const CARD_TYPES: readonly CardType[] = ["choice"];

/** Choice: a question with 2 to 6 short options. The Member may also write their own answer on any Choice Card. */
export type ChoiceFields = { question: string; options: string[] };

export const LIMITS = {
	question: 200,
	option: 40,
	minOptions: 2,
	maxOptions: 6,
	/** A typed answer, written by a Member on the Card itself. */
	answer: 300,
} as const;

export class InvalidCard extends Error {}

/** Markup or control characters. A plain sentence has neither, so refusing them costs honest text nothing. */
const MARKUP = /[<>]|&(#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);|[\u0000-\u0008\u000b-\u001f\u007f]/i;

/**
 * Plain text, trimmed, within `max` characters. Line breaks are allowed only when `multiline`, so a typed answer stays
 * one line. Used for Bot-written fields and Member-typed answers alike.
 */
export function plainText(name: string, value: unknown, max: number, multiline = true): string {
	if (typeof value !== "string") throw new InvalidCard(`${name} must be text.`);
	const clean = value.trim();
	if (clean === "") throw new InvalidCard(`${name} cannot be empty.`);
	if (clean.length > max) throw new InvalidCard(`${name} is ${clean.length} characters; the limit is ${max}.`);
	if (MARKUP.test(clean) || (!multiline && /[\n\r]/.test(clean))) {
		throw new InvalidCard(`${name} must be plain text, with no HTML or markup${multiline ? "" : " or line breaks"}.`);
	}
	return clean;
}

/** Fails unless the fields are exactly the ones the type allows. */
function exactly(fields: unknown, allowed: readonly string[]): Record<string, unknown> {
	if (typeof fields !== "object" || fields === null || Array.isArray(fields)) throw new InvalidCard("A Card's fields must be an object.");
	const record = fields as Record<string, unknown>;
	for (const key of Object.keys(record)) if (!allowed.includes(key)) throw new InvalidCard(`A Card of this type has no field "${key.slice(0, 40)}".`);
	for (const key of allowed) if (!Object.hasOwn(record, key)) throw new InvalidCard(`The field ${key} is required.`);
	return record;
}

/** Returns clean, trimmed fields of a Card, or throws `InvalidCard` saying what is wrong, in words a Bot can act on. */
export function validateFields(type: unknown, fields: unknown): ChoiceFields {
	if (type === "choice") {
		const f = exactly(fields, ["question", "options"]);
		if (!Array.isArray(f.options) || f.options.length < LIMITS.minOptions || f.options.length > LIMITS.maxOptions) {
			throw new InvalidCard(`A choice needs ${LIMITS.minOptions} to ${LIMITS.maxOptions} options.`);
		}
		const options = f.options.map((o, i) => plainText(`Option ${i + 1}`, o, LIMITS.option, false));
		if (new Set(options.map((o) => o.toLowerCase())).size !== options.length) throw new InvalidCard("Options must differ from each other.");
		return { question: plainText("question", f.question, LIMITS.question, false), options };
	}
	throw new InvalidCard(`Unknown Card type. Known types: ${CARD_TYPES.join(", ")}.`);
}

/** A Member's typed answer on a Choice Card: plain text, one line, within the length limit. */
export function validateAnswer(text: unknown): string {
	return plainText("Your answer", text, LIMITS.answer, false);
}
