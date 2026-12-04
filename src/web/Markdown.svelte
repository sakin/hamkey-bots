<script lang="ts">
	import { type Block, type Inline, parseMarkdown } from "./markdown.ts";

	let { text }: { text: string } = $props();
	const parsed = $derived(parseMarkdown(text));
</script>

<!-- Every string here is interpolated as text. Never use {@html}: replies are hostile input (see markdown.ts). -->
{#snippet inline(nodes: Inline[])}{#each nodes as node}{#if node.type === "text"}{node.text}{:else if node.type === "code"}<code class="rounded bg-black/5 px-1 font-mono text-[0.9em]">{node.text}</code>{:else if node.type === "break"}<br />{:else if node.type === "strong"}<strong class="font-semibold">{@render inline(node.children)}</strong>{:else if node.type === "em"}<em>{@render inline(node.children)}</em>{:else if node.type === "del"}<del>{@render inline(node.children)}</del>{:else if node.type === "link"}<a href={node.href} target="_blank" rel="noopener noreferrer nofollow" referrerpolicy="no-referrer" class="underline">{@render inline(node.children)}</a>{#if node.note}<span class="text-gray-500"> ({node.note})</span>{/if}{/if}{/each}{/snippet}

{#snippet blocks(nodes: Block[])}
	{#each nodes as node}
		{#if node.type === "paragraph"}
			<p>{@render inline(node.children)}</p>
		{:else if node.type === "heading"}
			<svelte:element this={node.level <= 2 ? "h2" : "h3"} class={node.level <= 2 ? "text-base font-semibold" : "font-semibold"}>{@render inline(node.children)}</svelte:element>
		{:else if node.type === "code"}
			<pre class="overflow-x-auto rounded-lg bg-black/5 px-2 py-1.5 font-mono text-xs"><code>{node.text}</code></pre>
		{:else if node.type === "quote"}
			<blockquote class="space-y-2 border-l-2 border-gray-300 pl-2 text-gray-700">{@render blocks(node.children)}</blockquote>
		{:else if node.type === "list"}
			<svelte:element this={node.ordered ? "ol" : "ul"} start={node.ordered ? node.start : undefined} class="space-y-1 pl-5 {node.ordered ? 'list-decimal' : 'list-disc'}">
				{#each node.items as item}<li class="space-y-1">{@render blocks(item)}</li>{/each}
			</svelte:element>
		{:else if node.type === "table"}
			<div class="overflow-x-auto">
				<table class="border-collapse text-left text-xs">
					<thead>
						<tr>{#each node.header as cell}<th class="border border-gray-300 px-2 py-1 font-semibold">{@render inline(cell)}</th>{/each}</tr>
					</thead>
					<tbody>
						{#each node.rows as row}<tr>{#each row as cell}<td class="border border-gray-300 px-2 py-1 align-top">{@render inline(cell)}</td>{/each}</tr>{/each}
					</tbody>
				</table>
			</div>
		{:else}
			<hr class="border-gray-300" />
		{/if}
	{/each}
{/snippet}

<div class="min-w-0 space-y-2 [overflow-wrap:anywhere] [&_table]:[overflow-wrap:normal]">{@render blocks(parsed)}</div>
