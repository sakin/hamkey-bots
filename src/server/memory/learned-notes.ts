import { access, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

/** Most characters a Bot's notes may hold, so they cannot grow until they crowd out the conversation. */
export const LEARNED_CAP = 4000;

/** Whose notes: a Bot's, or for a Common Bot, a Bot's for one Member. */
export type NotesScope = { bot: string; member?: string };

/**
 * Each Bot's `learned.md`: habits it has worked out and may rewrite freely. It lives next to the Bot's definition as
 * `<dataDir>/bots/<bot>.learned.md`, except that a Common Bot, which serves each Member privately, has one per Member as
 * `<dataDir>/bots/<bot>/<member>.learned.md`. This is the only part of a Bot that the Bot itself changes (everything else
 * changes only when a Member changes it), and a caller names a scope only from the server's own binding.
 */
export class LearnedNotes {
	readonly #dir: string;
	#writes: Promise<unknown> = Promise.resolve();

	constructor(dataDir: string) {
		this.#dir = join(dataDir, "bots");
	}

	#path({ bot, member }: NotesScope): string {
		const name = encodeURIComponent(bot);
		return member === undefined
			? join(this.#dir, `${name}.learned.md`)
			: join(this.#dir, name, `${encodeURIComponent(member)}.learned.md`);
	}

	async read(scope: NotesScope): Promise<string> {
		try {
			return await readFile(this.#path(scope), "utf8");
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
			throw error;
		}
	}

	/**
	 * Common Bots once kept one file for both Members, which may hold what either said in private, so neither is shown it.
	 * Renames any such file to `.learned.md.legacy` for the Operator, and says so. An earlier legacy file is kept.
	 */
	async setAsideShared(commonBotIds: readonly string[]): Promise<void> {
		for (const bot of commonBotIds) {
			const shared = this.#path({ bot });
			if (!(await exists(shared))) continue;
			let aside = `${shared}.legacy`;
			if (await exists(aside)) aside = `${aside}.${Date.now()}`;
			await rename(shared, aside);
			console.warn(`Common Bot ${bot} had one set of learned notes for both Members. Neither is shown it now; it is kept as ${aside}.`);
		}
	}

	/** Replaces the notes. Over the cap is refused, leaving the old notes in place. */
	write(scope: NotesScope, notes: string): Promise<void> {
		if (notes.length > LEARNED_CAP) {
			return Promise.reject(new Error(`Notes are ${notes.length} characters; the limit is ${LEARNED_CAP}. Shorten them.`));
		}
		const write = this.#writes.then(async () => {
			const path = this.#path(scope);
			await mkdir(dirname(path), { recursive: true });
			await writeFile(`${path}.tmp`, notes);
			await rename(`${path}.tmp`, path);
		});
		this.#writes = write.catch(() => {});
		return write;
	}
}

async function exists(path: string): Promise<boolean> {
	try {
		await access(path);
		return true;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
		throw error;
	}
}
