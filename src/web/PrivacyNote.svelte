<script lang="ts">
	let { onclose }: { onclose: () => void } = $props();
</script>

<main class="flex-1 space-y-4 overflow-y-auto px-4 py-4 text-sm leading-relaxed text-gray-800">
	<h2 class="text-base font-semibold">Privacy note</h2>

	<section class="space-y-1 rounded-lg bg-amber-50 px-3 py-3 text-amber-900">
		<h3 class="font-semibold">The Operator can read data on the server</h3>
		<p>
			Whoever runs the Hamkey server can read what is stored on it: every thread, including private ones, every
			remembered fact, every Card and its answer, and every Bot's files. Nothing is encrypted against the Operator.
			This applies to both Members.
		</p>
	</section>

	<section class="space-y-1">
		<h3 class="font-semibold">Between the two of you</h3>
		<ul class="list-disc space-y-1 pl-5">
			<li>Your Personal Bots and your threads with them are yours. The other Member cannot open them, and their Bots do not read your personal memory.</li>
			<li>A Common Bot, such as the Research Bot, gives each of you a private thread. The Research Bot has no memory; other Common Bots remember facts for each of you separately.</li>
			<li>A Common Bot other than the Research Bot has one set of notes about how it works, which it uses in both of your threads.</li>
			<li>In a shared thread both of you see every message, and every answer given on a Card there. What a Household Bot remembers from it goes to household memory, which your Personal Bots read too.</li>
		</ul>
	</section>

	<section class="space-y-1">
		<h3 class="font-semibold">What leaves the server</h3>
		<ul class="list-disc space-y-1 pl-5">
			<li>To answer, a Bot sends the conversation and what it remembers to a model provider through OpenRouter.</li>
			<li>Research sends search queries to a search service and opens web pages. A Bot that uses Research writes its own request, and it could put something private in it.</li>
			<li>Notifications pass through your phone's push service. They only ever say that a Bot needs you.</li>
		</ul>
	</section>

	<button type="button" onclick={onclose} class="rounded-lg border border-gray-300 px-3 py-2">Back</button>
</main>
