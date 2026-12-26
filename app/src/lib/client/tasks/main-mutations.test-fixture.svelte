<script lang="ts">
    import {
        setQueryClientContext,
        type QueryClient,
    } from "@tanstack/svelte-query";
    import { createMainMutations } from "./main-mutations.svelte.ts";
    import { createMainQueries } from "./main-queries.svelte.ts";
    import { createMainState } from "./main-state.svelte.ts";
    import { parseMainHash } from "./main-url.ts";

    interface Props {
        client: QueryClient;
        onready: (mutations: ReturnType<typeof createMainMutations>) => void;
    }
    const { client, onready }: Props = $props();
    // svelte-ignore state_referenced_locally
    setQueryClientContext(client);
    const state = createMainState(parseMainHash(""));
    // svelte-ignore state_referenced_locally
    const { tasksQuery, resetActiveTasks } = createMainQueries(client, state);
    // svelte-ignore state_referenced_locally
    onready(createMainMutations(client, state, resetActiveTasks));
</script>

<ul>
    {#each tasksQuery.data?.tasks ?? [] as task (task.id)}
        <li>{task.title}</li>
    {/each}
</ul>
