<script lang="ts">
    import {
        QueryClientProvider,
        type QueryClient,
    } from "@tanstack/svelte-query";
    import TimerAlarmMonitor from "./TimerAlarmMonitor.svelte";
    interface Props {
        client: QueryClient;
    }
    let { client }: Props = $props();
</script>

<QueryClientProvider {client}><TimerAlarmMonitor /></QueryClientProvider>
